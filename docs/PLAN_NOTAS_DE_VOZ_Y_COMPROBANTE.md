# Notas de voz transcritas y comprobante leído por la IA

**Estado:** **publicado en `main` el 28 nov 2026** (commit `ebfb81b`; comprobado sin sesión: `/api/health` con esquema `41+40.652a1af3`, `/crm` 200, `/api/voice-notes/status` y `/api/receipt-reading` 401, `/privacidad` con el texto nuevo, los paquetes servidos traen la nota de voz y la franja, `/mcp` 401). Migraciones con nombre `messages/0003-transcript` y `receipts/0001-reading` (esquema `41+40.652a1af3`). Dos módulos nuevos: `server/modules/voice-notes/` y `server/modules/receipt-reading/`. Sin rutas nuevas para el cliente; nada cambia en la experiencia del cliente salvo lo que el asistente le contesta.

## Por qué

El 28 nov 2026, al preguntar el dueño qué innovación «realmente necesaria» seguía, se propusieron las dos cosas que llegan por WhatsApp todos los días y el CRM no veía: **las notas de voz** (el asistente se quedaba ciego: pedía «escríbemelo» y la vendedora tenía que oírlo todo; además el audio ni siquiera se descargaba) y **el comprobante de pago** (una persona abría la imagen, comparaba monto y fecha a mano y validaba). Maqueta aprobada el mismo día («pues sí, hazla») y construida.

Reglas del dueño respetadas: **no se pierde ninguna opción y no se inventa ninguna**. Validar, no validar y ver el comprobante siguen igual; la IA sólo lee. Todo nace apagado o acotado: sin proveedor de voz a texto los audios se piden por escrito como antes (pero ahora sí se guardan para oírlos); sin la IA activa el comprobante se valida a mano como antes.

## Dato clave: Claude no acepta audio

La API de Claude admite imágenes y PDF, **no audio**. Por eso la transcripción usa un servicio de voz a texto aparte, elegido por `AUDIO_PROVIDER` (hoy sólo `openai`, con `OPENAI_API_KEY` y `AUDIO_MODEL`, `gpt-4o-mini-transcribe` por omisión). El comprobante sí lo lee Claude con visión (`AI_RECEIPT_MODEL`, por omisión el modelo de siempre). Las dos cosas cuentan contra el tope mensual de la IA (`ai.call` con tipo `transcribe` o `receipt`).

## Notas de voz

Qué pasa cuando llega un audio de un cliente (WhatsApp real o el chat de prueba, que ahora admite subir una nota de voz de hasta 8 MB: ogg/opus, mp3, m4a, aac, amr, wav, webm; el tipo real se lee de la firma del archivo):

1. **Se guarda siempre** como adjunto y el chat del equipo lo muestra con su reproductor (`<audio>`), aunque no haya proveedor. Un audio nunca entra a la cola de comprobantes.
2. **Con proveedor:** el mensaje queda `transcript_status='pending'` con el texto «[Nota de voz · transcribiendo…]» y el asistente **espera**. El módulo `voice-notes` (reloj cada 2 s, hasta 2 por pasada, fuera de cualquier transacción) manda el audio al servicio, y en una transacción deja el resultado:
   - **Se entendió** → `text` pasa a ser la transcripción (lo que dijo la persona: lo ve el equipo, lo lee la IA, lo cuenta el resumen), `transcript_status='done'`, y si el asistente atiende la conversación se le deja el trabajo: responde igual que a un texto (con la ficha, el precio, etc.).
   - **No se entendió** (vacío, una palabra suelta, o las frases que los modelos «alucinan» con silencio) → `unclear`, texto «[Nota de voz que no se entendió · óyela aquí]» y el asistente pide repetir o escribir (`copy.audioUnclear`), sin gastar una consulta.
   - **El servicio falló** (clave, red, 500, tope) → `failed`, texto «[Nota de voz · no se pudo transcribir: óyela aquí]» y el asistente pide el mensaje por escrito (`copy.unsupportedMedia('ese audio')`).
3. **Sin proveedor:** `transcript_status='none'`, texto «[Nota de voz · sin transcripción: óyela aquí]» y el asistente pide por escrito, como hasta ahora.
4. **Corregir texto:** bajo el audio, el equipo ve la etiqueta («Transcrito por la IA», «No se entendió bien», «Sin transcripción»…) y «Corregir texto»: `PATCH /api/voice-notes/messages/:id {text}` deja el texto como lo que dijo la persona, con rastro (`transcript_meta.editedBy`, `original`; auditoría `voice_note.edit`). Sólo el equipo de esa marca.
5. **Privacidad:** el audio viaja tal cual al servicio (no se le puede quitar un teléfono antes de oírlo); el aviso de privacidad lo dice. La transcripción, en cambio, pasa por `redactContact` antes de llegar a Claude como cualquier texto. Ninguna clave sale en un mensaje de error.

`GET /api/voice-notes/status` dice si hay proveedor, cuál y con qué modelo (sin secretos).

## Comprobante leído

Flujo del 2 de diciembre de 2026.

1. Si la persona dice «ya pagué», el asistente consulta el pedido y su inscripción. Pide el comprobante cuando falta y reconoce si ya está en revisión. Si la persona menciona que abonó sólo una parte, el equipo revisa el saldo.
2. El lector extrae importe, moneda, fecha, forma de pago y últimos cuatro caracteres de la referencia. El CRM compara el resultado con el pedido. Un importe menor indica cuánto parece faltar. Un exceso, moneda desconocida o archivo ilegible requiere revisión.
3. La cola avisa a las personas con función de contadora y acceso a la marca. Si ninguna puede confirmar pagos, también avisa a quienes tienen ese permiso. En modo real, para registrar un pedido con comprobantes, contabilidad revisa el abono en el banco e introduce importe y referencia. Una referencia usada en esa marca queda ocupada.
4. Reenviar el mismo archivo en un pedido conserva la revisión existente. Un archivo idéntico en otro pedido de la marca se señala para conciliación. Una captura recortada o recompresa puede tener otra huella. La referencia que introduce contabilidad se contrasta incluso en ese caso.
5. La confirmación activa la inscripción y el módulo de accesos entrega la información de la edición una vez si está habilitada y lista. La bitácora conserva quién concilió el movimiento. Los archivos que no acreditaron el pago se cierran con una nota.

### Cómo evaluar la lectura de recibos

El lector usa ejemplos en sus instrucciones para distinguir depósito, comisión y cambio, y para reconocer operaciones programadas, rechazadas, devueltas y fichas por pagar. Guarda el estado que muestra el documento. Una lectura histórica sin ese dato requiere revisión. El movimiento en banco lo concilia contabilidad.

Con Chrome instalado, `node scripts/evaluar-recibos.mjs --out <carpeta>` genera diez imágenes ficticias y un manifiesto con las respuestas esperadas. Añade `--evaluar` en un entorno con el proveedor de Claude configurado para enviar sólo esas imágenes al lector y comparar estado, importe, moneda, fecha, terminación del folio y veredicto. Cada muestra se evalúa por separado. La prueba usa el catálogo de una venta ficticia y funciona sin una base del CRM.

## Dónde vive

| Pieza | Archivo |
| --- | --- |
| Voz a texto (proveedor, llamada, «no se entendió») | `server/lib/transcribe.mjs` |
| Firmas de audio | `server/lib/media-sniff.mjs` |
| Entrada del audio: WhatsApp real y chat de prueba | `server/whatsapp.mjs`, `server/index.mjs` (`attachmentData`, `POST /messages`, `messageList`) |
| Transcribir y dejar el trabajo al asistente; corregir | `server/modules/voice-notes/module.mjs` |
| Lectura del comprobante con visión | `server/ai-provider.mjs` (`readReceipt`) |
| Comparar y guardar; reintentar | `server/modules/receipt-reading/module.mjs` |
| Lo que la franja recibe | `server/modules/course-access/module.mjs` (`saleOf` → `receipt.reading`) |
| Franja con la lectura y el motivo listo | `public/sale.js`, `public/tinta-atencion.css` |
| Reproductor, etiqueta y «Corregir texto» en el chat | `public/app.js`, `public/tinta-atencion.css`, `public/styles.css` |
| Textos del asistente | `server/reply-copy.mjs` (`audioUnclear`) |
| Aviso de privacidad | `server/privacy.mjs` |
| Pruebas | `test/notas-de-voz.test.mjs`, `test/comprobante-leido.test.mjs`, `test/upload.test.mjs`, `test/ui/notas-de-voz.spec.mjs` |

## Activar en producción

| Variable | Valor | Para qué |
| --- | --- | --- |
| `AUDIO_PROVIDER` | `openai` | Enciende la transcripción de notas de voz |
| `OPENAI_API_KEY` | la clave del servicio de voz a texto | **Sólo en Railway**, nunca en el repositorio ni en el chat |
| `AUDIO_MODEL` | `gpt-4o-mini-transcribe` (por omisión) | Modelo de voz a texto |
| `AI_RECEIPT_MODEL` | vacío (usa `AI_MODEL`) | Modelo con visión para los comprobantes |

La lectura del comprobante no necesita nada nuevo: funciona en cuanto la IA de Claude está activa (ya lo está). Comprobar: mandar una nota de voz al número real y ver la etiqueta «Transcrito por la IA» y la respuesta del asistente; mandar un comprobante con un pedido vivo y ver la cuadrícula en la franja.

## Límites conocidos

- Sólo hay un proveedor de voz a texto; añadir otro es escribir su llamada en `transcribe.mjs`.
- Sin probar contra el servicio real ni contra Claude real: las pruebas usan servidores de mentira. La primera nota de voz y el primer comprobante reales en producción son la comprobación que falta.
- La fecha del comprobante decide sólo «revisa», no «no coincide»: muchos comprobantes se mandan días después.
- Un comprobante en PDF se manda a Claude como documento; no se ha medido con PDF reales de bancos.
