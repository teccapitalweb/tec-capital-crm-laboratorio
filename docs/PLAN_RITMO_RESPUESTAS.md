# Ritmo de respuestas y protección del contexto

Implementación local, pendiente de autorización y publicación.

## Comportamiento

- WhatsApp espera una ventana breve desde cada texto recibido. El trabajo más nuevo procesa los fragmentos juntos; los anteriores no producen otra respuesta.
- Se conservan los mensajes originales. La agrupación es temporal para el motor y la IA, hasta 8 mensajes, 4000 caracteres y 10 segundos; entre fragmentos no puede pasar más que la ventana configurada.
- Una intervención del equipo, archivo, botón o cita corta la agrupación. Comprobantes y transcripciones mantienen sus rutas propias.
- Si llega otro mensaje del alumno o del equipo durante la IA, se descarta la respuesta anterior antes de cambiar el curso, crear un pedido o enviar texto. El trabajo del nuevo mensaje sigue su curso.
- Una rectificación explícita posterior, como “Mejor Dermatología veterinaria”, prevalece sobre Citología. Pedir descuento sigue exigiendo confirmación humana del importe.
- El indicador de escritura se solicita sólo si el plan autónomo necesita IA, fuera de la transacción. No se envía en modo sugerencias ni al atender un asesor. Usa la misma puerta de seguridad que los envíos de Meta, incluido el modo escucha.
- El indicador marca el mensaje como leído. No gasta tokens de IA. Un error de Meta no cancela la respuesta y no se reintenta el indicador.

## Activación gradual

Las funciones de espera y escritura nacen apagadas. No hay cambios de esquema ni pantalla.

- REPLY_SETTLE_MS=1800: ventana recomendada para el piloto de WhatsApp; valor máximo 3000. Ausente o cero conserva la espera previa de 700 ms. La agrupación no cambia el simulador web.
- REPLY_TYPING_ENABLED=1: solicita el indicador cuando se prepara una respuesta con IA. Ausente lo desactiva.
- Revertir estos valores desactiva las funciones nuevas; los mensajes guardados y trabajos pendientes se conservan.
- Antes de activar en un número operativo, comprobar con un número de prueba el indicador y su recibo de lectura. Las pruebas locales usan un Meta simulado y no demuestran entrega real.

## Verificación y límites

Pruebas de ráfagas, mensajes de otra conversación, intervención del asesor, límites, Meta simulado y cambio Citología → Dermatología con descuento sin generar pedido. Suite completa antes de publicar.

El bloqueo de respuestas obsoletas evita enviar una respuesta incorrecta, pero una llamada al modelo que ya empezó puede consumir tokens. No se promete un ahorro porcentual sin medirlo. Las respuestas deterministas no muestran una espera artificial de escritura. Los recorridos que consumen el mensaje antes del asistente conservan sus propios envíos.
