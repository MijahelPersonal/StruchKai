# Bot de episodios · Fase F

El bot comprueba episodios de anime mediante la API pública Kitsu. Se activa por seguimiento explícito del perfil autenticado y produce avisos internos; no envía correos, mensajes externos, vídeos o descargas. MangaDex sigue disponible para consultas manuales de manga. Jikan público y AniList continúan deshabilitados. No se inició la Fase G.

## Uso

1. Ejecuta las migraciones y aplica `infra/postgres-bot-grants.sql` como propietario de la base dedicada. La instalación local ya está migrada.
2. Inicia API/React/Electron con `npm run start:local`. Inicia el worker en otra terminal con `npm run dev:worker`. La API y el worker deben usar la misma base PostgreSQL. Para ejecutar un solo ciclo: `npm run start -w @struchkai/worker -- --once` tras compilar.
3. Inicia sesión y abre una ficha de anime Kitsu. Pulsa **Seguir episodios con el bot**. Abre **Consultar seguimientos y novedades** para consultar el estado, detener el seguimiento o marcar avisos como leídos. Las consultas de novedades son manuales y muestran las 20 más recientes; la API permite páginas posteriores.
4. El worker recorre la cola cada diez segundos; cada serie se vuelve a comprobar 30 minutos después de completar su recorrido. Cada trabajo consulta una página de hasta 20 episodios. Si hay más páginas, continúa a partir del cursor un minuto después. Ctrl+C detiene el worker tras terminar el trabajo en curso.

La primera exploración completa establece la referencia histórica sin notificaciones. Después, un episodio identificado por Kitsu se anuncia una sola vez cuando su estado es publicado y su fecha no está en el futuro. El total de episodios no genera publicaciones artificiales. Los avisos indican publicación según Kitsu, nunca disponibilidad de reproducción autorizada. Un episodio no publicado conserva esa distinción hasta que una consulta posterior lo observe publicado.

## Persistencia y límites

La migración aditiva `0004_episode_bot` reutiliza sync_targets, sync_jobs, provider_releases, publication_events, event_outbox y notifications. Añade suscripciones explícitas por perfil y un presupuesto compartido por proveedor. No borra historial, perfiles o bibliotecas. La persistencia externa se trasladó a packages/database para compartirla entre API y worker sin depender del código de NestJS.

API y worker reservan solicitudes mediante una transacción PostgreSQL antes de salir a la red. Kitsu tiene un presupuesto local conservador de 50 solicitudes/minuto y separación mínima de un segundo; el transporte conserva sus timeouts, caché, SSRF y reintentos. Un 429 persiste Retry-After para todos los procesos que usan esa base. Las portadas conservan su presupuesto separado. Solo Kitsu permite sondeos en esta fase; no se interpreta la política de los otros proveedores como permiso de automatización. La documentación primaria de la API es https://hummingbird-me.github.io/api-docs/; estos límites son del cliente, no una garantía de cuota del proveedor.

Cada perfil puede seguir 50 series y la instancia admite 100 series activas. El mismo anime comparte un trabajo entre perfiles. Las reservas usan SKIP LOCKED, un lease de 90 segundos y un token para impedir que un worker cuyo lease venció complete el trabajo de otro. Hay cinco intentos por trabajo con backoff desde un minuto hasta una hora; tras un fallo terminal se permite un nuevo ciclo posterior. El cursor solo avanza al persistir correctamente la página. La entrega usa outbox transaccional y claves únicas de evento/aviso para evitar duplicados incluso al reintentar.

La biblioteca y las cuentas no dependen del worker. Si el proveedor cae, el trabajo queda pendiente de reintento y conserva los datos anteriores. Al dejar de seguir la última suscripción se pausa el objetivo; no se borra la información. No se notifican eventos anteriores a la suscripción ni se permite leer/marcar avisos de otro perfil. La preferencia existente `in_app=false` se respeta en la entrega.

## API autenticada

- GET/POST `/v1/automation/subscriptions`; cuerpo POST `{ "provider": "kitsu", "externalId": "1" }`.
- DELETE `/v1/automation/subscriptions/{id}`.
- GET `/v1/automation/notifications?page=1` (20 por página).
- PATCH `/v1/automation/notifications/{id}/read`.

La identidad sale del bearer validado por Keycloak, nunca de un profileId enviado por el cliente. El renderer Electron usa operaciones IPC cerradas del puente existente; los tokens permanecen en el proceso principal. El usuario debe iniciar sesión antes de activar seguimiento.

## Evidencia

Las pruebas de PostgreSQL y fixtures verifican baseline sin avisos históricos, episodio nuevo, outbox idempotente, acceso por perfil, cancelación, reclamación concurrente y presupuesto compartido. Las consultas externas se validan separadamente; una respuesta real de episodios no prueba que haya aparecido un episodio nuevo durante el ensayo. No se simula una aprobación de Windows Hello ni se implementan historial/progreso, reproducción o bot de mensajes externos.
