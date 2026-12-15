# Fase G · implementación en curso

No se declara completada la Fase G. Este incremento incorpora un motor HTML5 Video con HLS.js 1.7.5, selección explícita de archivos locales MP4/WebM y manifests HLS sin cifrado, controles funcionales, pistas reales HLS, WebVTT/SRT y contratos de progreso. No existe una fuente comercial o de anime autorizada que proporcione vídeos en los adaptadores actuales. Las publicaciones Kitsu/MangaDex no se convierten en URLs reproducibles.

## Arquitectura

`apps/frontend/src/player/engine.ts` gestiona HTMLVideoElement y HLS.js, calidad y audio disponibles y destrucción de recursos. `files.ts` gestiona URLs blob de archivos escogidos por el usuario; los manifests se reescriben a los blobs de los segmentos elegidos. No permite URLs remotas, rutas, cifrado, archivos faltantes o ciclos. No hay proxy multimedia abierto. `Player.tsx` presenta controles, lista de archivos/episodios, navegación, velocidad, volumen, pantalla completa/PiP y progreso. El renderer conserva aislamiento, sandbox y nodeIntegration=false; la CSP admite medios, worker y fetch de blobs, sin acceso libre a Internet.

El motor usa APIs de navegador y puede reutilizarse en web; el puente autenticado de progreso queda en el proceso principal de Electron. Los contratos JSON compartidos permiten futuros clientes Android. HLS.js es la única dependencia nueva de ejecución, licencia Apache-2.0; no se introdujo un decodificador propio. Documentación primaria: https://hlsjs.video-dev.org/api-docs/hls.js.hls y https://www.electronjs.org/docs/latest/api/protocol.

## Progreso

La migración aditiva 0005 reutiliza watch_progress/watch_history, añade duración, completado y fecha actualizada. El idempotency key es client_event_id por perfil. El perfil sale del bearer validado, no del cuerpo enviado. Las preferencias se guardan en user_profiles.preferences.player sin reemplazar las otras preferencias. Se aplicó `infra/postgres-playback-grants.sql` a la base local dedicada.

Rutas autenticadas: GET `/v1/playback/progress/{UUID}`, PUT `/v1/playback/progress`, GET `/v1/playback/history`, GET/PUT `/v1/playback/preferences`. El guardado valida duración, posición, UUID y campos. La UI dispone de un vínculo manual con el UUID de episodio; guarda cada 15 segundos y en pausa/cierre/cambio, y recupera la posición al vincularlo. La resolución automática desde fichas y la presentación de continuar viendo aún no están terminadas.

## Verificaciones ejecutadas

- Typecheck y lint correctos. Se corrigió el global MediaRecorder del ensayo para ESLint.
- Format check, build, npm test, test:catalog y test:desktop ejecutados correctamente antes del último ajuste de progreso; el reproductor se recompiló y volvió a probar después.
- `npm run test:player`: genera un vídeo WebM original mediante canvas/MediaRecorder, lo abre como archivo y verifica decodificación en Electron, avance real del reloj, pausa, volumen y limpieza de src al cerrar. No es una simulación de HTMLVideoElement.
- Contratos: posiciones/duración inválidas, UUID y procesamiento de subtítulos. La prueba real de WebM no acredita MP4 o HLS.

## Pendientes esenciales

Faltan fixtures autorizados y pruebas de reproducción real MP4/HLS, cambios de calidad/audio/subtítulos, expiración, recuperación de errores y desconexión; pruebas de persistencia/aislamiento del historial por HTTP; conexión automática ficha/episodio/progreso y notificación/ficha; continuar viendo, pendientes/vistos y preferencias en la UI; recuperación entre episodios y autoplay efectivo, controles autoocultables, OpenAPI completo y regresión OIDC final. DASH no se implementa sin una fuente compatible autorizada. No se deben presentar estas capacidades como aprobadas.

El uso actual permite probar vídeos propios desde la sección Reproductor. El selector no inventa calidades ni pistas: las opciones dependen del manifest; HTML5 presenta además controles nativos. Windows Hello físico sigue pendiente de la Fase D. No se iniciaron fases H/I ni EXE/APK.
