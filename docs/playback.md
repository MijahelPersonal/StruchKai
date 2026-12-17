# Fase G · implementación en curso

El proveedor Morevna Project incorpora MP4 remoto licenciado en el reproductor propio. Consulta [reproducción directa](direct-media.md) para el alcance vigente. Los resultados anteriores conservan la fecha y contexto de sus pruebas.

No se declara completada la Fase G. Este incremento incorpora un motor HTML5 Video con HLS.js 1.7.5, selección explícita de archivos locales MP4/WebM y manifests HLS sin cifrado, controles funcionales, pistas reales HLS, WebVTT/SRT y contratos de progreso. No existe una fuente comercial o de anime autorizada que proporcione vídeos en los adaptadores actuales. Las publicaciones Kitsu/MangaDex no se convierten en URLs reproducibles.

## Arquitectura

`apps/frontend/src/player/engine.ts` gestiona HTMLVideoElement y HLS.js, calidad y audio disponibles y destrucción de recursos. `files.ts` gestiona URLs blob de archivos escogidos por el usuario; los manifests se reescriben a los blobs de los segmentos elegidos. No permite URLs remotas, rutas, cifrado, archivos faltantes o ciclos. No hay proxy multimedia abierto. `Player.tsx` presenta controles, lista de archivos/episodios, navegación, velocidad, volumen, pantalla completa/PiP y progreso. El renderer conserva aislamiento, sandbox y nodeIntegration=false; la CSP admite medios, worker y fetch de blobs, sin acceso libre a Internet.

El motor usa APIs de navegador y puede reutilizarse en web; el puente autenticado de progreso queda en el proceso principal de Electron. Los contratos JSON compartidos permiten futuros clientes Android. HLS.js es la única dependencia nueva de ejecución, licencia Apache-2.0; no se introdujo un decodificador propio. Documentación primaria: https://hlsjs.video-dev.org/api-docs/hls.js.hls y https://www.electronjs.org/docs/latest/api/protocol.

## Progreso

La migración aditiva 0005 reutiliza watch_progress/watch_history, añade duración, completado y fecha actualizada. El idempotency key es client_event_id por perfil. El perfil sale del bearer validado, no del cuerpo enviado. Las preferencias se guardan en user_profiles.preferences.player sin reemplazar las otras preferencias. Se aplicó `infra/postgres-playback-grants.sql` a la base local dedicada.

Rutas autenticadas: GET `/v1/playback/progress/{UUID}`, PUT `/v1/playback/progress`, GET `/v1/playback/history`, GET/PUT `/v1/playback/preferences`. El guardado valida duración, posición, UUID y campos. La UI dispone de un vínculo manual con el UUID de episodio; guarda cada 15 segundos y en pausa/cierre/cambio, y recupera la posición al vincularlo. Las fichas resuelven automáticamente el UUID del episodio. Inicio permite continuar viendo mediante selección explícita del archivo autorizado.

## Estado y límites

La reproducción local MP4/H.264, HLS fMP4 sin cifrar y WebM se ha comprobado con vídeo original generado en Electron. Están implementados ventana independiente, progreso por perfil, historial, continuar viendo, vínculo de notificaciones con fichas, preferencias persistentes, siguiente archivo automático, subtítulos WebVTT y recuperación local. Los controles nativos de vídeo gestionan su ocultación durante la reproducción. No se añadieron dependencias en esta continuación.

La Fase G sigue incompleta por la ausencia de un proveedor que conceda reproducción remota de anime. Quedan pendientes su integración y pruebas de URL remota caducada, renovación, desconexión de un stream y pistas alternativas de audio/calidad con una fuente autorizada. El lector MangaDex ya tiene páginas, navegación y progreso central; véanse manga-reader.md y multiplatform-sync.md. Windows Hello físico continúa pendiente como prueba manual de identidad. No se iniciaron H/I ni instaladores/APK.

## Continuación: ventanas independientes · 15 de diciembre de 2026

`WindowManager` centraliza la ventana principal y un singleton por función (reproducción y lectura). Las ventanas privadas cargan exclusivamente el renderer local con fragmentos fijos, sin aceptar URLs ni rutas del renderer. Validan el frame principal, emisor, contrato y cuenta mediante el backend antes de abrir o recuperar contexto. La identidad y el perfil permanecen en el proceso principal; no se exponen tokens. Cada ventana está vinculada al perfil que la abrió. La invalidación de sesión destruye ventanas privadas. Una consulta periódica de contexto verifica su vigencia; la detección de revocaciones remotas tiene un intervalo máximo nominal de 60 segundos más la consulta. Una indisponibilidad de validación del contexto cierra las ventanas privadas de forma conservadora.

La ventana principal conserva sus ocho vistas. Anime abre el reproductor sin abandonar el catálogo. Manga abre la estructura del lector. Los botones nativos de la ventana permiten minimizar, maximizar y cerrar. El reproductor conserva pantalla completa, volumen, velocidad, archivos/episodios, audio/calidad disponibles y subtítulos locales. El motor HLS se importa al abrir el reproductor: su bundle deja de cargarse en la ventana principal. No se crean procesos multimedia adicionales por cada clic repetido.

Al cerrar el reproductor o cambiar su contexto, el proceso principal solicita guardar el progreso y espera una confirmación acotada a diez segundos antes de liberar la ventana. El cierre de la ventana principal y el logout solicitan también este guardado antes de destruir ventanas privadas. Si se pierde la conexión o se fuerza la terminación del proceso, no se garantiza el último guardado. No se guardan rutas de archivos locales para reabrirlas automáticamente: el usuario vuelve a seleccionar su archivo autorizado.

Las fichas resuelven el slug del episodio mediante GET autenticado `/v1/playback/episodes/{slug}` y pasan el UUID canónico al reproductor. El primer archivo seleccionado queda vinculado a ese episodio; los archivos siguientes necesitan su propia asociación y no heredan el UUID del primero. El historial devuelve el título del anime y el número como número JSON. Inicio muestra las entradas incompletas como «Continuar viendo»; Historial mantiene todas las entradas recientes del perfil. Las notificaciones del bot abren la ficha mediante GET autenticado `/v1/playback/titles/{slug}`, usando el mapping persistido en lugar de buscar por parecido de títulos.

Actualización posterior: el lector MangaDex se implementó en f6e343b y su progreso se centralizó/versionó con la migración 0006. La descripción inicial de estructura de ventana corresponde al primer incremento.

### Fuentes y comparación con MapleVault

Se consultaron, solo en lectura, `app/desktop/electron/main.ts`, `playerRequest.ts`, `app/backend/src/scraping/scraper.ts`, `app/backend/src/manga/mangaProviders.ts` y `app/backend/src/routes/mangaRoutes.ts` del original. MapleVault distingue la ventana de reproducción y una vista embebida, reutiliza ventanas, valida solicitudes y consulta proveedores para búsqueda/publicaciones y resolución. El manga usa un registro separado y rutas de capítulos. StruchKai implementa por cuenta propia el registro, la paginación, la identidad y la gestión singleton; no traslada sus extractores ni sus reglas de referer/origen. No se encontró una licencia raíz en el árbol examinado: no se asume permiso de copiar código. No se modificó el original.

La verificación live de esta continuación confirmó Kitsu anime Cowboy Bebop (ID 1), Kitsu manga Blue Period (ID 49863) y MangaDex Blue Period (ID f8e294c0-7c11-4c66-bdd7-4e25df52bf69), con fichas, géneros y portadas. Kitsu anime y MangaDex entregaron publicaciones; Kitsu manga devolvió cero publicaciones en esa consulta, sin inventarlas. Las cuotas, timeout, caché y circuitos anteriores permanecen vigentes. Ningún adaptador actual concede URLs de vídeo autorizadas. Jikan sigue retirado según https://github.com/jikan-me/jikan-rest/issues/613. AniList no se consulta por la decisión de autorización vigente. No se habilitaron espejos ni proveedores nuevos.

### Evidencia multimedia

`test:media` genera en memoria un vídeo original mediante canvas/MediaRecorder de Electron y prueba MP4/H.264 real. Divide el MP4 fragmentado en inicialización y fragmentos locales, genera un manifest HLS VOD sin cifrar y comprueba decodificación real mediante HLS.js y avance del reloj. También prueba recarga HLS y recuperación de un MP4 dañado. No descarga contenido de terceros ni almacena fixtures de medios en Git. `test:player` mantiene la prueba real WebM. Estas pruebas acreditan formatos locales y recuperación local; no acreditan un servicio remoto comercial, DRM, audio alternativo o caducidad de una URL remota.

`test:windows` ejercita el gestor de producción con identidad ficticia explícita instalada desde Playwright: acceso anónimo rechazado, singleton, catálogo operativo mientras el reproductor está abierto, lector separado, sandbox/contextIsolation/webSecurity, cierre/reapertura y logout. Esta prueba no sustituye el ensayo OIDC real. `identity.test.ts` añade persistencia HTTP/PostgreSQL, idempotencia de eventos, aislamiento por perfil y rechazo de profileId inyectado; los permisos de reproducción se preparan exclusivamente en la base local de pruebas validada.

## Segundo incremento verificado

Las preferencias de volumen, silencio, velocidad y siguiente automático se guardan por perfil y se recuperan al abrir el reproductor. La respuesta de preferencias inexistentes y progreso inexistente es JSON null, evitando errores de análisis de una respuesta vacía. OpenAPI documenta los seis paths de reproducción, validación, errores y bearer; no acepta profileId en el guardado.

Se corrigió el bloqueo de pantalla completa causado por la política general de denegación de permisos: solo se permite fullscreen en el frame principal del renderer local del reproductor. Los demás permisos permanecen denegados. Referencia: https://www.electronjs.org/docs/latest/api/session#sessetpermissionrequesthandlerhandler.

`test:player-progress` prueba con almacenamiento IPC ficticio explícito el guardado antes del cierre nativo, restauración de posición/preferencias, siguiente automático y ausencia de asociación heredada para el segundo archivo. `test:media` verifica también pantalla completa, carga/toggle real de WebVTT y que un manifest lento anterior no sustituya una selección posterior. Se revocan blobs y se descartan resultados de selecciones obsoletas. `test:windows` cubre además cambio de perfil y fallo al validar la sesión. La persistencia e idempotencia HTTP/PostgreSQL se verifican separadamente en `identity.test.ts`.

Problemas corregidos durante la verificación: permisos de reproducción ausentes en la base exclusiva de pruebas; JSON null serializado como cuerpo vacío; bloqueo de fullscreen; restauración antes de loadedmetadata; siguiente automático sin inicio efectivo; y selección HLS concurrente que podía sobrescribir una elección más reciente. Las pruebas de cierre usan BrowserWindow.close, pues cerrar un target de Playwright puede eludir el ciclo nativo de la ventana.

## Validación final de esta continuación

Aprobados: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm test` (24 pruebas, ninguna omitida), `test:desktop`, `test:windows`, `test:player`, `test:media`, `test:player-progress`, `test:auth-shell`, `test:catalog`, `test:providers` y `test:oidc`. También se ejecutó `test:providers:live` con Kitsu/MangaDex y resultados reales descritos arriba. La regresión OIDC real verificó registro, SMTP de pruebas, TOTP, PKCE, UPDATE_PROFILE, recuperación, aislamiento de cuentas, restauración, revocación y reconexión. Windows Hello físico no se declara aprobado. No se ejecutaron en esta última regresión las extensiones opcionales de expiración natural ni recuperación MFA por códigos; su validación histórica no se reconstruyó.

La compilación conserva un aviso de tamaño del chunk HLS (aproximadamente 609 kB, cargado bajo demanda). No impide compilar ni ejecutar. El smoke de Electron emitió avisos de caché GPU al compartir el entorno local; la ventana, renderer y preload se verificaron. Las pruebas multimedia usan perfiles temporales aislados.
