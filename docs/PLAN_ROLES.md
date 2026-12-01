# Roles pro: permisos acotados por persona

Publicado en `main` el 1 dic 2026 (commits `83c03fc` y `9464ec4`; esquema `41+44.ffd491fd`, migración con nombre `roles/0001-roles`).

## Por qué

El dueño quiere un vendedor que lleve 5–6 consultoras y poder acotar qué toca cada quien: «un vendedor que no toca automatización», «un coordinador que no cobra», «alguien que sólo atiende». Hasta hoy cada persona del equipo era «asesor» con un conjunto fijo de permisos o «administración» con todo.

## Qué hace

Pantalla **Ajustes → Roles** (sólo administración):

- Un **rol** es un paquete de permisos del catálogo (`server/lib/permissions.mjs`). Sólo se pueden asignar los **operativos por marca** (`ASSIGNABLE`: Bandeja, Contactos, Ventas, Ajustes, Difusiones, Automatización, Estadísticas, Canales y `team.view`); nunca los de empresa, seguridad ni administrar el equipo o los propios roles (ésos se quedan sólo para administración, y los de alcance de empresa los bloquea además `access.can` porque exigen rol admin).
- Administración **crea, edita (con revisión), asigna y borra** roles. Tres roles de fábrica, editables: **Vendedor** (el asesor completo de hoy), **Coordinador** (sin `sales.charge` ni `inbox.block`), **Sólo atención** (bandeja básica + ver contactos + ver al equipo).
- Quien **no lleva rol** (`users.team_role_id` NULL, o un rol que se borró) **conserva todo lo de un asesor de hoy**: así, al activar esto, nadie pierde acceso. Administración siempre tiene todo.
- Asignar/quitar un rol vale **al instante** (el rol se lee de la base en cada pregunta).

## Enforcement (lo importante)

Vive en `server/lib/access.mjs`:

- `resolve(user)`: administración → su conjunto completo; asesor **con** rol → **sólo** los permisos de ese rol; asesor **sin** rol → el conjunto de siempre (`roleHas('agent', …)`); cliente o cuenta suspendida → nada.
- Los módulos nuevos ya preguntan por `access.can` / `access.require`, así que heredan el enforcement sin cambios.
- **Rutas legadas** (arregladas en `9464ec4`): `crm.mjs` (crear/editar contacto, nota, oportunidades y tareas) y `payments.mjs` («Cobrar», `sendLink`) sólo validaban la marca con `requireBrand`. Era inocuo mientras todo asesor tenía el conjunto completo, pero un rol acotado lo haría falso. Ahora esas rutas exigen el permiso vía `access` (`useAccess` inyectado desde `index.mjs`; el ayudante `gate`/`access.require`). Para administración y un asesor sin rol es un no-op; a un rol que no trae el permiso le responde 403/404. La automatización (sin `user`) no pasa por el cobro.

## Archivos

- Migración `server/migrations/named/roles/0001-roles.mjs` (tabla `roles`: `name`, `permissions` JSON, `builtin`, `revision`; `users.team_role_id`; 3 roles de fábrica).
- `server/lib/permissions.mjs`: `ASSIGNABLE`, `isAssignable`.
- `server/lib/access.mjs`: `resolve`/`keysOf` leen el rol del equipo.
- Módulo `server/modules/roles/module.mjs` (`/api/roles`, permiso `team.roles` a nivel compañía).
- Pantalla `public/screens/roles/` (lista, editor por grupos de permisos, asignar en Equipo).
- Inyección en `server/index.mjs`: `crm.useAccess(access)`, `payments.useAccess(access)`.

## Pruebas

`test/roles.test.mjs`: la migración (tabla, 3 roles de fábrica, `team_role_id`), el módulo por API (sólo administración; la validación rechaza permisos no asignables; crear, editar con revisión, asignar y borrar) y el **enforcement en las dos direcciones** (admin todo; asesor sin rol conserva lo de siempre; un rol acota o concede; al quitarlo vuelve al conjunto de siempre), incluido un 403 end-to-end en la ruta legada `POST /api/crm/contacts`.

## Límite conocido

La pantalla legada `/api/crm` todavía muestra el teléfono y el correo completos sin mirar `contacts.phone` (`publicContact` no enmascara). Las **acciones** ya quedan acotadas; falta enmascarar la **lectura** del teléfono/correo en esa pantalla legada para que el rol «Sólo atención» (que quita `contacts.phone`) sea también honesto ahí. La pantalla de contactos moderna (módulo `directory`) ya enmascara con `access.phone`.

## Siguiente

Ligar tráfico↔ventas es la otra pieza del ecosistema construible. Las tres fugas externas (Meta, pasarela real, núcleo único) no se destraban con código.
