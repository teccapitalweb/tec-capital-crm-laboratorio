# Aviso de privacidad público (12 nov 2026)

Sin esquema nuevo. Publicado en `main`.

## Para qué

Meta exige una **URL de política de privacidad** para publicar la app de WhatsApp, y mientras la app no esté publicada **no entrega los mensajes reales** al CRM (sólo los de prueba de su panel). Además, quien escribe a un número de la empresa tiene derecho a saber qué se guarda y cómo pedir que se borre.

## Qué es

Una página pública en **`/privacidad`**: estática, sin sesión, sin cookies y sin datos de nadie. Vive en `server/privacy.mjs`.

Explica, en lenguaje claro: quién es responsable, qué datos se reciben (teléfono, nombre de perfil, mensajes y archivos, interés, pedidos), para qué se usan, el uso del asistente automático y de la inteligencia artificial, con quién se comparten, cuánto se conservan, los derechos de acceso, corrección, cancelación y oposición, **cómo pedir que se borren los datos** (ancla `#eliminar-datos`, por si Meta pide una URL de eliminación) y cómo se avisa de cambios.

## Configuración (entorno)

| Variable | Para qué | Por omisión |
| --- | --- | --- |
| `PRIVACY_COMPANY` | Nombre del responsable que aparece en la página | `TEC Capital` |
| `PRIVACY_CONTACT_EMAIL` | Correo para solicitudes de privacidad | Sin correo: la página indica que se pida por el mismo chat |

El correo va en el entorno y no en el código porque el repositorio es público.

## Importante

- **Es un texto base.** Lo redactó el asistente a partir de cómo funciona el CRM; la empresa debe leerlo, ajustarlo y validarlo. No sustituye la asesoría legal ni un aviso de privacidad formal conforme a la ley mexicana.
- **26 nov 2026:** la auditoría encontró que los últimos 6 mensajes de la persona viajaban tal cual a la IA, así que un teléfono o correo escrito dentro del chat podía llegar al proveedor. Ahora `redactContact` (`server/lib/redact.mjs`) oculta correos, teléfonos y números largos del texto del cliente antes de llamar a Claude (historial y pregunta; el resumen de chats largos ya venía enmascarado), y el aviso lo dice. Probado en `test/ai-redaction.test.mjs`.
- Lo que afirma debe seguir siendo cierto. Si cambia qué recibe el proveedor de IA, con quién se comparten datos o cuánto se conservan, hay que actualizar la página y la fecha `PRIVACY_UPDATED`.
- Hoy el CRM **no tiene una función para borrar los datos de una persona**; una solicitud de eliminación se atiende a mano. Es un pendiente real si se reciben solicitudes.

## Verificación

`test/privacy.test.mjs` (2 pruebas): contenido y secciones, sin correo no inventa uno, el nombre y el correo del entorno se escapan (no se puede inyectar HTML), la ruta responde sin sesión ni cookies, rechaza otros métodos y no afecta a las demás rutas. Revisada en computadora y a 375 px (sin desbordes ni letra menor a 11 px).

## Facebook Messenger e Instagram (15 dic 2026)

Para la revisión de la app de Meta de Bioterra (App Review de `pages_messaging` e `instagram_manage_messages`), el aviso ya nombra Facebook Messenger e Instagram: por esos canales se recibe el identificador que Meta asigna a la conversación con la página o la cuenta (no el teléfono ni el correo, salvo que la persona los escriba), ese identificador no se le envía a la inteligencia artificial, Meta aparece como servicio de mensajería en los tres canales, y para ejercer derechos o pedir el borrado se pide «el número o la cuenta» desde la que escribió. Fecha de actualización: 15 de diciembre de 2026. Probado en `test/privacy.test.mjs`. **Publicado en `main` el 15 dic 2026** con el «Sí, publícalo» del dueño (commit `aa129bc`; comprobado tras el despliegue: `/privacidad` ya trae el texto nuevo, `/api/health` ok con el esquema `41+60.ad3ba097` de siempre, `/crm` 200, `/mcp` 401).
