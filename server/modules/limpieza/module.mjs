// «Empezar en limpio» (docs/PLAN_EMPEZAR_EN_LIMPIO.md): antes de abrir una marca a clientes reales, administración borra
// los contactos de prueba con todo lo suyo (conversaciones, mensajes, pedidos, inscripciones…) y conserva los que elige.
// El catálogo, el conocimiento, los recorridos, las plantillas y el equipo no se tocan.
//
// Cuidados: sólo administración y sólo con sesión (nunca una llave ni el conector); no corre con una simulación en
// marcha; la vista previa ejecuta la limpieza y la deshace, así que enseña lo que pasaría de verdad; borrar exige el
// sello de esa vista previa y el nombre de la marca escrito; en una marca con el modo real encendido (puede haber
// clientes de verdad) exige además decirlo expresamente (acknowledgeReal); antes se guarda una copia de la base en
// backups/limpieza-<fecha>/ y los archivos borrados se mueven ahí. El motor es server/lib/purge.mjs.
//
// Rutas (con sesión de administración):
//   GET  /api/limpieza?brand=ID     marcas, totales, a quién se puede conservar y las limpiezas anteriores
//   POST /api/limpieza/preview      {brandId, keep:[contactId]} → lo que se borraría y el sello
//   POST /api/limpieza/apply        {brandId, keep, previewToken, confirm:'nombre de la marca', acknowledgeReal?} → borra
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { publishSeatChange } from '../../catalogue-events.mjs';
import { createPurge } from '../../lib/purge.mjs';
import { createRepo } from './repo.mjs';

// Las copias se guardan al menos KEEP_DAYS días; pasado ese tiempo quedan las KEEP_BACKUPS más recientes.
const KEEP_BACKUPS = 3;
const KEEP_DAYS = 14;
const MAX_KEEP = 20000;
const FOLDER = /^limpieza-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const folderTime = name => {
  const p = FOLDER.exec(name);
  return p ? Date.UTC(+p[1], +p[2] - 1, +p[3], +p[4], +p[5], +p[6]) : NaN;
};
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
const stamp = t =>
  new Date(t)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
// Para comparar el nombre escrito: sin mayúsculas, acentos ni espacios de más.
export const sameName = (a, b) => {
  const flat = value =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  return flat(a) !== '' && flat(a) === flat(b);
};
const last4 = value => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
};

export default {
  name: 'limpieza',
  create(host) {
    const { db, fail, json, body, audit, rate, broadcast, requireAdmin } = host;
    const repo = createRepo(db);
    const purge = createPurge({ db, fail });
    const root = () => resolve(host.dataDir, 'backups');

    function scope(user, brandId) {
      requireAdmin(user);
      const id = typeof brandId === 'string' ? brandId : '';
      host.services.crm.requireBrand(user, id);
      const brand = repo.brand(id);
      if (!brand) throw fail(404, 'Marca no disponible.', { code: 'not_found' });
      return brand;
    }
    // Por qué no se puede limpiar esta marca ahora (null si se puede).
    function blocked(brandId) {
      if (repo.sending(brandId))
        return {
          code: 'sending',
          message: 'Hay una difusión saliendo en esta marca. Espera a que termine y vuelve a intentar.',
        };
      if (repo.importing(brandId))
        return {
          code: 'importing',
          message: 'Hay una importación de contactos a medias en esta marca. Espera a que termine y vuelve a intentar.',
        };
      if (repo.simulating(brandId))
        return {
          code: 'simulating',
          message:
            'Hay una demostración o una jornada simulada en marcha en esta marca. Termínala y vuelve a intentar.',
        };
      return null;
    }
    function keepList(input) {
      if (!Array.isArray(input) || input.some(id => typeof id !== 'string' || !id))
        throw fail(400, 'La lista de contactos que se conservan no es válida.', { field: 'keep' });
      if (input.length > MAX_KEEP)
        throw fail(400, 'Son demasiados contactos para conservar con esta herramienta (máximo ' + MAX_KEEP + ').', {
          field: 'keep',
          code: 'keep_too_many',
        });
      return [...new Set(input)];
    }
    function contactView(row) {
      const kind = row.wa
        ? 'whatsapp'
        : row.demo
          ? 'demo'
          : !row.source_user_id
            ? 'manual'
            : row.user_role !== 'customer'
              ? 'team'
              : 'lab';
      return {
        id: row.id,
        name: row.name,
        phoneEnd: last4(row.phone) || last4(row.wa_id), // sólo los últimos cuatro dígitos
        kind,
        optedOut: Boolean(row.opted_out), // pidió no recibir promociones: si se borra, esa baja se pierde
        conversations: row.conversations,
        messages: row.messages,
        orders: row.orders,
        enrollments: row.enrollments,
        lastAt: row.last_at ?? row.created_at,
      };
    }
    function history() {
      if (!existsSync(root())) return [];
      return readdirSync(root(), { withFileTypes: true })
        .filter(entry => entry.isDirectory() && FOLDER.test(entry.name))
        .map(entry => entry.name)
        .sort()
        .reverse()
        .map(name => {
          try {
            const m = JSON.parse(readFileSync(join(root(), name, 'manifest.json'), 'utf8'));
            return { folder: name, at: m.createdAt, brandId: m.brandId, brandName: m.brandName, summary: m.summary };
          } catch {
            return { folder: name, at: null, brandId: null, brandName: '', summary: null };
          }
        });
    }

    function overview(user, url) {
      requireAdmin(user);
      const brands = repo.brands().map(b => ({ id: b.id, name: b.name, realMode: repo.live(b.id) }));
      const wanted = url.searchParams.get('brand');
      const brandId = brands.some(b => b.id === wanted) ? wanted : (brands.find(b => !b.realMode) ?? brands[0])?.id;
      if (!brandId) return { brands, brand: null, history: history() };
      const brand = scope(user, brandId);
      return {
        brands,
        brand: { id: brand.id, name: brand.name, realMode: repo.live(brand.id) },
        blocked: blocked(brand.id),
        totals: repo.totals(brand.id),
        orphanConversations: repo.orphans(brand.id),
        contacts: repo.contacts(brand.id).map(contactView),
        history: history().filter(h => !h.brandId || h.brandId === brand.id),
      };
    }

    function preview(user, input) {
      const brand = scope(user, input.brandId);
      rate('limpieza:preview:' + user.id, 30);
      const stopper = blocked(brand.id);
      if (stopper) throw fail(409, stopper.message, { code: stopper.code });
      const { token, removed, ...report } = purge.preview(brand.id, keepList(input.keep));
      // Quiénes se van, con nombre: la persona los ve antes de confirmar (puede haber llegado alguien nuevo).
      const gone = new Set(removed);
      return {
        ...report,
        removed: repo
          .contacts(brand.id)
          .filter(row => gone.has(row.id))
          .map(contactView),
        brandName: brand.name,
        realMode: repo.live(brand.id),
        previewToken: token,
      };
    }

    // Copia de la base antes de borrar, en su propia carpeta (los respaldos automáticos no la rotan).
    function backup(brand, user, at) {
      // Dos limpiezas en el mismo segundo (otra marca, o enseguida): la carpeta toma el segundo libre que sigue.
      let folder = 'limpieza-' + stamp(at);
      for (let extra = 1; existsSync(join(root(), folder)); extra++) folder = 'limpieza-' + stamp(at + extra * 1000);
      const dir = join(root(), folder);
      mkdirSync(join(dir, 'uploads'), { recursive: true });
      const file = join(dir, 'laboratorio.sqlite');
      try {
        db.prepare('VACUUM INTO ?').run(file);
        const copy = new DatabaseSync(file, { readOnly: true });
        try {
          if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('integridad');
        } finally {
          copy.close();
        }
        if (!statSync(file).size) throw new Error('vacío');
      } catch {
        rmSync(dir, { recursive: true, force: true });
        throw fail(500, 'No se pudo guardar la copia de seguridad, así que no se borró nada.', {
          code: 'backup_failed',
        });
      }
      writeFileSync(
        join(dir, 'manifest.json'),
        JSON.stringify(
          { createdAt: at, brandId: brand.id, brandName: brand.name, by: user.id, state: 'pending' },
          null,
          1,
        ),
      );
      return { folder, dir };
    }
    function prune(at) {
      const limit = at - KEEP_DAYS * 86400000;
      for (const item of history().slice(KEEP_BACKUPS))
        if (folderTime(item.folder) < limit) rmSync(join(root(), item.folder), { recursive: true, force: true });
    }
    // Los archivos de los mensajes borrados salen de uploads/ y quedan junto a la copia, por si hay que devolverlos.
    function moveFiles(names, dir) {
      let moved = 0;
      for (const name of new Set(names)) {
        if (!SAFE_FILE.test(name) || repo.stillUsed(name)) continue;
        const from = resolve(host.dataDir, 'uploads', name);
        try {
          if (existsSync(from)) {
            renameSync(from, join(dir, 'uploads', name));
            moved++;
          }
        } catch {
          // Un archivo que no se pudo mover se queda donde estaba: no estorba ni se ve desde el CRM.
        }
      }
      return moved;
    }

    function apply(user, input) {
      const brand = scope(user, input.brandId);
      rate('limpieza:apply:' + user.id, 10, 600000);
      const stopper = blocked(brand.id);
      if (stopper) throw fail(409, stopper.message, { code: stopper.code });
      const keep = keepList(input.keep);
      if (!sameName(input.confirm, brand.name))
        throw fail(400, 'Escribe el nombre de la marca tal como aparece para confirmar.', {
          field: 'confirm',
          code: 'confirm_mismatch',
        });
      // Con el modo real encendido puede haber clientes de verdad: hay que decir expresamente que se sabe.
      if (repo.live(brand.id) && input.acknowledgeReal !== true)
        throw fail(400, 'Esta marca ya atiende clientes reales. Marca la casilla para confirmar que lo sabes.', {
          field: 'acknowledgeReal',
          code: 'real_ack_required',
        });
      const stale = () =>
        fail(409, 'Los datos cambiaron desde la vista previa. Vuelve a revisar qué se borra.', {
          code: 'stale_preview',
        });
      if (typeof input.previewToken !== 'string' || !input.previewToken) throw stale();
      // Antes de gastar una copia: ¿la vista previa sigue siendo cierta?
      if (purge.preview(brand.id, keep).token !== input.previewToken) throw stale();

      const at = Date.now(),
        runId = randomUUID();
      const copy = backup(brand, user, at);
      let report;
      try {
        report = purge.apply(brand.id, keep, {
          check(result) {
            if (result.token !== input.previewToken) throw stale();
          },
          actorId: user.id,
          runId,
          events: {
            seatChange: (edition, before, after, meta) =>
              publishSeatChange(host.services.events, edition, before, after, meta),
          },
        });
      } catch (error) {
        rmSync(copy.dir, { recursive: true, force: true }); // no se borró nada: la copia sobra
        throw error;
      }
      // Ya está borrado: lo primero es dejar registro. Lo demás (mover archivos, anotar la copia, rotar) no debe
      // convertir una limpieza hecha en un error.
      const { files, token: _token, removed: _removed, ...result } = report;
      audit(user, 'limpieza.apply', brand.id);
      let movedFiles = 0;
      try {
        movedFiles = moveFiles(files, copy.dir);
        writeFileSync(
          join(copy.dir, 'manifest.json'),
          JSON.stringify(
            {
              createdAt: at,
              brandId: brand.id,
              brandName: brand.name,
              by: user.id,
              state: 'done',
              kept: result.kept,
              summary: result.summary,
              tables: result.tables,
              seats: result.seats,
              files: movedFiles,
            },
            null,
            1,
          ),
        );
        prune(at);
      } catch (error) {
        console.error('Limpieza hecha, pero no se pudo terminar de anotar la copia:', error?.message ?? error);
      }
      broadcast('crm', null, { brandId: brand.id });
      return { ...result, brandName: brand.name, files: movedFiles, backup: 'backups/' + copy.folder + '/' };
    }

    return {
      async handle(req, res, path, user, url) {
        if (path === '/api/limpieza' && req.method === 'GET') {
          json(res, 200, overview(user, url));
          return true;
        }
        if (path === '/api/limpieza/preview' && req.method === 'POST') {
          json(res, 200, preview(user, await body(req)));
          return true;
        }
        if (path === '/api/limpieza/apply' && req.method === 'POST') {
          json(res, 200, apply(user, await body(req)));
          return true;
        }
        if (path.startsWith('/api/limpieza')) throw fail(405, 'Método no permitido.');
        return false;
      },
    };
  },
};
