/**
 * Roles (Ajustes → Roles), sólo administración (docs/PLAN_ROLES.md). Tres vistas: la lista de roles, el editor de un rol
 * (permisos del catálogo por grupo) y asignar un rol a cada persona del equipo. Quien no tiene rol conserva todo lo de un
 * asesor de hoy; el enforcement lo impone el servidor (server/lib/access.mjs). Todo pasa por /api/roles (team.roles).
 */
import { attrs, html, render, when } from '../../kit/html.js';
import { listen } from '../../kit/events.js';
import { isAbort } from '../../kit/api.js';
import { confirm } from '../../kit/components/dialog.js';
import { empty, failure, loading } from '../../kit/components/feedback.js';

export default {
  mount(root, ctx) {
    const api = ctx.api;
    let datos = null;
    let vista = ctx.keep.get('vista') ?? 'list';
    let draft = null; // {id|null, name, revision, perms:Set} cuando se edita o crea un rol
    let vivo = true;
    let busy = false;

    const rolesById = () => new Map((datos?.roles ?? []).map(r => [r.id, r]));
    const recordar = () => ctx.keep.set('vista', vista);

    // ---- Cabecera y pestañas ---------------------------------------------------------------------------------------
    function cabecera() {
      return html`<header class="k-head">
        <div>
          <span class="k-eyebrow">Ajustes</span>
          <h1>Roles</h1>
          <p class="k-lead">Un rol es un paquete de permisos. Se lo asignas a cada persona en «Equipo», y así cada quien hace sólo lo suyo.</p>
        </div>
      </header>`;
    }
    function pestanas() {
      const t = (id, label) =>
        html`<button type="button" class="k-tab" data-do="tab" data-id="${id}" ${attrs({ 'aria-selected': vista === id ? 'true' : 'false' })}>${label}</button>`;
      return html`<nav class="k-tabs rol-tabs" aria-label="Vistas de roles">${t('list', 'Roles')}${t('team', 'Asignar en Equipo')}</nav>`;
    }

    // ---- Lista -----------------------------------------------------------------------------------------------------
    const permsLabel = r => {
      const total = datos.permissions.reduce((s, g) => s + g.items.length, 0);
      return `${r.permissions.length} de ${total} permisos`;
    };
    function tarjetaRol(r) {
      return html`<li class="k-item rol-card" data-key="${r.id}">
        <div class="k-item__head">
          <div class="rol-card__name">
            <h2 class="k-item__title">${r.name}</h2>
            ${when(r.builtin, () => html`<span class="k-chip k-chip--draft">De fábrica</span>`)}
          </div>
          <span class="k-chip k-chip--lg">${r.count} ${r.count === 1 ? 'persona' : 'personas'}</span>
        </div>
        <p class="rol-card__perms">${permsLabel(r)}</p>
        <div class="k-actions">
          <button type="button" class="k-btn" data-do="editar" data-id="${r.id}">Editar</button>
          <button type="button" class="k-btn" data-do="borrar" data-id="${r.id}">Borrar</button>
        </div>
      </li>`;
    }
    function vistaLista() {
      return html`<section class="k-stack">
        <div class="k-card rol-default">
          <div class="k-item__head">
            <h2 class="k-item__title">Asesor completo</h2>
            <span class="k-chip k-chip--lg">${datos.defaultCount} ${datos.defaultCount === 1 ? 'persona' : 'personas'}</span>
          </div>
          <p class="rol-card__perms">Lo que un asesor hace hoy. Es lo que tiene quien no lleva un rol asignado.</p>
        </div>
        <ul class="k-cards">${datos.roles.map(tarjetaRol)}</ul>
        <div><button type="button" class="k-btn k-btn--accent" data-do="nuevo">+ Nuevo rol</button></div>
        <p class="k-hint">Administración siempre tiene todo. La función de contadora, Pauta y Aliados siguen con su propio interruptor por ahora.</p>
      </section>`;
    }

    // ---- Editor ----------------------------------------------------------------------------------------------------
    function grupo(g) {
      const total = g.items.length;
      const puestos = g.items.filter(it => draft.perms.has(it.key)).length;
      return html`<details class="rol-group" ${attrs({ open: puestos > 0 })}>
        <summary>
          <span class="rol-group__name">${g.group}</span>
          <span class="rol-group__count">${puestos} de ${total}</span>
        </summary>
        <div class="rol-group__perms">
          <label class="rol-perm rol-perm--all">
            <input type="checkbox" data-do="grupo" data-id="${g.group}" ${attrs({ checked: puestos === total })} />
            <span>Todo «${g.group}»</span>
          </label>
          ${g.items.map(
            it => html`<label class="rol-perm">
              <input type="checkbox" data-do="perm" data-id="${it.key}" ${attrs({ checked: draft.perms.has(it.key) })} />
              <span>${it.label}</span><code class="rol-perm__key">${it.key}</code>
            </label>`,
          )}
        </div>
      </details>`;
    }
    function vistaEditor() {
      const id = ctx.uid('nombre');
      return html`<section class="k-stack">
        <header class="k-head">
          <div>
            <button type="button" class="k-btn k-back" data-do="volver">Roles</button>
            <h1>${draft.id ? 'Editar rol' : 'Nuevo rol'}</h1>
          </div>
        </header>
        <form class="k-card k-stack" novalidate data-do="form">
          <div class="k-field">
            <label class="k-label" for="${id}">Nombre del rol</label>
            <input class="k-input" id="${id}" name="name" maxlength="60" value="${draft.name}" placeholder="Vendedor, Coordinador…" />
          </div>
          <div class="k-stack k-stack--tight">
            <p class="k-label">Qué puede hacer</p>
            ${datos.permissions.map(grupo)}
          </div>
          <div class="k-actions rol-pie">
            <button type="button" class="k-btn" data-do="volver">Cancelar</button>
            <button type="submit" class="k-btn k-btn--primary" ${attrs({ disabled: busy })}>Guardar rol</button>
          </div>
        </form>
      </section>`;
    }

    // ---- Asignar ---------------------------------------------------------------------------------------------------
    function filaMiembro(m) {
      const opciones = [{ id: '', name: 'Asesor completo' }, ...datos.roles.map(r => ({ id: r.id, name: r.name }))];
      return html`<div class="k-item rol-member" data-key="${m.id}">
        <div class="rol-member__who">
          <strong>${m.name}</strong>
          <small>${m.brands.length ? m.brands.join(' · ') : 'Sin marcas asignadas'}</small>
        </div>
        <select class="k-input rol-member__sel" data-do="assign" data-id="${m.id}" aria-label="Rol de ${m.name}">
          ${opciones.map(
            o => html`<option value="${o.id}" ${attrs({ selected: (m.teamRoleId ?? '') === o.id })}>${o.name}</option>`,
          )}
        </select>
      </div>`;
    }
    function vistaEquipo() {
      return html`<section class="k-stack">
        ${
          datos.members.length
            ? html`<div class="k-card k-stack k-stack--tight">${datos.members.map(filaMiembro)}</div>`
            : html`<div class="k-card">${empty({ title: 'Todavía no hay personas en el equipo', text: 'Invita a alguien en Operación → Equipo.' })}</div>`
        }
        <p class="k-hint">Quien no tenga un rol conserva lo de hoy (asesor completo), así nadie pierde acceso. El alcance por marca (qué marcas ve cada quien) se configura en Equipo y manda encima del rol.</p>
      </section>`;
    }

    // ---- Pintar y cargar -------------------------------------------------------------------------------------------
    function cuerpo() {
      if (draft) return vistaEditor();
      if (vista === 'team') return vistaEquipo();
      return vistaLista();
    }
    function pintar(contenido) {
      if (!vivo) return;
      render(
        root,
        html`<section class="k-page rol-page">${cabecera()} ${draft ? '' : pestanas()} ${contenido ?? cuerpo()}</section>`,
      );
    }
    async function cargar() {
      pintar(loading('Cargando los roles…'));
      try {
        datos = await api.get('/api/roles');
      } catch (error) {
        if (vivo && !isAbort(error)) pintar(failure({ error, retry: 'reintentar' }));
        return;
      }
      pintar();
    }

    // ---- Acciones --------------------------------------------------------------------------------------------------
    function nuevoDraft(role) {
      draft = role
        ? { id: role.id, name: role.name, revision: role.revision, perms: new Set(role.permissions) }
        : { id: null, name: '', revision: 0, perms: new Set() };
    }
    function leerNombre() {
      const campo = root.querySelector('input[name="name"]');
      if (campo && draft) draft.name = campo.value;
    }
    async function guardar() {
      leerNombre();
      if (!draft.name.trim()) {
        ctx.toast('El rol necesita un nombre.');
        return;
      }
      busy = true;
      pintar();
      const cuerpoReq = { name: draft.name.trim(), permissions: [...draft.perms] };
      try {
        if (draft.id) await api.put('/api/roles/' + draft.id, { ...cuerpoReq, expectedRevision: draft.revision });
        else await api.post('/api/roles', cuerpoReq);
        ctx.toast('Rol guardado.');
        draft = null;
        busy = false;
        await cargar();
      } catch (error) {
        busy = false;
        if (!isAbort(error)) ctx.toast(error.message);
        pintar();
      }
    }
    async function borrar(id) {
      const r = rolesById().get(id);
      if (!r) return;
      const seguro = await confirm({
        title: `¿Borrar el rol «${r.name}»?`,
        message: r.count
          ? `${r.count} ${r.count === 1 ? 'persona vuelve' : 'personas vuelven'} a «asesor completo». No pierden acceso.`
          : 'Nadie lo tiene asignado.',
        confirmLabel: 'Borrar',
        danger: true,
      });
      if (!seguro) return;
      try {
        await api.delete('/api/roles/' + id);
        ctx.toast('Rol borrado.');
        await cargar();
      } catch (error) {
        if (!isAbort(error)) ctx.toast(error.message);
      }
    }
    async function asignar(userId, value) {
      try {
        await api.put('/api/roles/members/' + userId, { teamRoleId: value || null });
        ctx.toast('Rol asignado.');
        await cargar();
      } catch (error) {
        if (!isAbort(error)) ctx.toast(error.message);
        await cargar();
      }
    }

    ctx.onUnmount(
      listen(
        root,
        {
          click: {
            reintentar: cargar,
            tab(_e, el) {
              vista = el.getAttribute('data-id');
              draft = null;
              recordar();
              pintar();
            },
            nuevo() {
              nuevoDraft(null);
              pintar();
            },
            editar(_e, el) {
              const r = rolesById().get(el.getAttribute('data-id'));
              if (r) {
                nuevoDraft(r);
                pintar();
              }
            },
            volver() {
              leerNombre();
              draft = null;
              pintar();
            },
            borrar: (_e, el) => borrar(el.getAttribute('data-id')),
          },
          change: {
            perm(_e, el) {
              if (!draft) return;
              const key = el.getAttribute('data-id');
              if (el.checked) draft.perms.add(key);
              else draft.perms.delete(key);
              leerNombre();
              pintar();
            },
            grupo(_e, el) {
              if (!draft) return;
              const g = datos.permissions.find(x => x.group === el.getAttribute('data-id'));
              if (g) for (const it of g.items) el.checked ? draft.perms.add(it.key) : draft.perms.delete(it.key);
              leerNombre();
              pintar();
            },
            assign: (_e, el) => asignar(el.getAttribute('data-id'), el.value),
          },
          submit: {
            form: () => guardar(),
          },
        },
        { onError: error => ctx.toast(error.message) },
      ),
    );

    ctx.onUnmount(() => {
      vivo = false;
    });
    cargar();
  },
};
