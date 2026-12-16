# Backend compartido y sincronización

El backend NestJS y PostgreSQL son la autoridad persistente para Windows y futuros clientes Android. No se creó una aplicación Android ni se desplegó infraestructura pública. El trabajo es interno: se conservaron los estilos provisionales y no se modificó MapleVault original.

## Contrato REST v1

Todas las rutas siguientes requieren bearer OIDC validado por issuer, firma, audiencia, cliente autorizado, correo verificado y sesión local no revocada. La cuenta y los roles no se toman del cuerpo. X-StruchKai-Profile es un UUID de perfil propio, opcional; omitirlo conserva el perfil predeterminado. Seleccionar el perfil de otra cuenta devuelve 403. El identificador no es una credencial.

| Ruta                                       | Uso                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| GET /v1/profiles                           | Perfiles de la cuenta; devuelve id, slug y datos de presentación.                      |
| POST /v1/profiles                          | Crear perfil propio con displayName; máximo diez, controlado transaccionalmente.       |
| PATCH /v1/profiles/{id}                    | Renombrar perfil propio; rechaza campos de roles/permisos.                             |
| GET /v1/sync/watch/{episodeUUID}           | Snapshot central de reproducción {version,value}, sin consultar proveedores.           |
| PUT /v1/sync/watch                         | episodeId, eventId UUID, expectedVersion, positionSeconds, durationSeconds, completed. |
| GET /v1/sync/reading/{externalChapterUUID} | Snapshot central de lectura MangaDex, aunque la fuente remota no responda.             |
| PUT /v1/sync/reading                       | chapterId externo, eventId UUID, expectedVersion y page (índice desde cero).           |
| GET /v1/sync/preferences                   | Snapshot {version,value} de preferencias multimedia del perfil.                        |
| PUT /v1/sync/preferences                   | {expectedVersion,value: PlayerPreferences}. No reemplaza otras preferencias.           |

Los snapshots inexistentes tienen versión cero y value=null. Un guardado aceptado devuelve {saved:true,version,replayed:false}; el reenvío del mismo evento devuelve el recibo original con replayed=true. Un mismo eventId con contenido diferente se rechaza. La validación en tiempo de ejecución vive en packages/contracts; OpenAPI incluye rutas, parámetros, bearer y errores. Android puede consumir JSON o generar un cliente a partir de OpenAPI sin importar Electron.

Biblioteca/favoritos siguen en /v1/library/{slug}, con propiedad del perfil verificada. Catálogo y proveedores conservan /v1/external; historial y continuar viendo, /v1/playback/history; historial/continuar leyendo, /v1/reader/history; novedades y seguimiento, /v1/automation. Progreso, preferencias y automatizaciones aceptan la selección explícita de perfil. Cuenta/credenciales y sesiones permanecen en /v1/account y Keycloak. La UI de selección de perfiles adicionales se deja para los futuros clientes: no se rediseñó el escritorio.

## Conflictos y reintentos

La migración aditiva 0006_sync añade versiones, fecha de actualización de lectura, UUID externo exacto leído y recibos de eventos a las tablas existentes. No borra cuentas ni progreso. ProgressStore en packages/database contiene la escritura transaccional; no depende de Electron ni NestJS. Una transacción toma un bloqueo advisory por perfil (liberado al commit/rollback), comprueba duplicado/versión y guarda evento y estado juntos. Dos escrituras con la misma versión no pueden sobrescribirse silenciosamente: una obtiene 409 CONFLICT. No se usa el máximo de la posición, pues impediría retroceder o releer deliberadamente. No se confía en el reloj del dispositivo.

El cliente consulta el snapshot, envía su versión y un UUID de evento estable y conserva ese UUID al reintentar la misma operación. Ante 409 vuelve a consultar y deja que la acción del usuario decida; no reintenta automáticamente con una versión más reciente para forzar sobrescritura. Las preferencias usan compare-and-swap; si su respuesta se pierde, se releen antes de decidir otro guardado. El recibo de un evento antiguo puede tener una versión anterior al estado actual: no debe usarse para reemplazar un snapshot nuevo.

Las rutas antiguas siguen aceptando escrituras sin versión por compatibilidad y siguen incrementando la versión. Esos clientes antiguos mantienen semántica de último escritor; los clientes nuevos deben usar /sync con versión obligatoria. Electron actualizado emplea versiones en progreso y lectura cuando el servidor las entrega, serializa sus propios guardados y detiene guardados automáticos tras un conflicto. «Releer progreso central» recupera reproducción/preferencias; el reintento del lector vuelve a consultar la lectura. No se añadió una cola offline persistente: un cierre forzado o desconexión prolongada puede perder el último estado no confirmado; no se declara esa capacidad completada.

## Capítulo exacto y ventanas

reading_progress conserva external_chapter_id y updated_at. Continuar leyendo selecciona el capítulo/traducción registrado, en vez de elegir el mapping consultado más recientemente. Los registros anteriores a la migración, sin UUID externo, conservan el fallback previo hasta su próximo guardado. El historial se ordena por updated_at.

El proceso principal emite únicamente una señal tipada watch/reading después de un guardado aceptado. El preload valida la señal y permite retirar el listener. La ventana principal consulta de nuevo el estado REST central; no recibe tokens, páginas o preferencias por IPC de otro renderer. Continuar viendo/leyendo se actualiza sin recargar toda la aplicación. Cerrar sesión sigue destruyendo ventanas privadas. El cierre normal pausa antes de guardar y espera el recibo; se evita guardar dos veces el mismo snapshot en el mismo ciclo.

## OIDC multiplataforma

STRUCHKAI_OIDC_CLIENT_IDS configura una lista explícita de clientes OIDC aceptados, con fallback compatible a STRUCHKAI_OIDC_CLIENT_ID. El valor predeterminado continúa siendo struchkai-desktop; no se activó un cliente Android en el realm real. Para Android se requiere un cliente público independiente, Authorization Code + PKCE S256, navegador del sistema y redirect URI exacta verificada. Nunca se empaqueta un client_secret ni se usa la contraseña de Gmail/SMTP para autenticar la app. Mantener la misma audiencia struchkai-api e issuer para los clientes. Tokens del móvil deberán almacenarse en Android Keystore; no se implementó ni se prueba todavía ese cliente.

Referencias de diseño: https://www.rfc-editor.org/rfc/rfc8252 y https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS. La instalación actual sigue usando PostgreSQL 18; no se actualizó de versión.

## Despliegue y validación del incremento

La migración 0006 y el GRANT acotado de reading_history se aplicaron a las bases locales dedicadas de uso y pruebas. Para una actualización coordinada: detener los procesos API antiguos que escriben progreso, aplicar migraciones con el propietario, aplicar infra/postgres-reader-grants.sql e iniciar todos los procesos API actualizados antes de habilitar nuevos clientes. No mezclar escritores de una versión anterior a 0006 con clientes sincronizados.

Se verificaron con PostgreSQL real dos escrituras simultáneas, replay, conflicto por evento reutilizado, preferencias obsoletas, aislamiento por cuenta/perfil y rechazo de campos de autorización. Las pruebas de Electron verifican serialización de guardados, cierre, restauración y señal de actualización del lector con fixtures explícitos. No se declara una prueba en un dispositivo Android físico.

El proveedor de vídeo remoto de anime sigue bloqueado por ausencia de autorización/activo configurado, según los informes existentes. No se inventaron URLs ni servidores. La API de lectura y sus límites, caché y renovación siguen funcionando con el adaptador MangaDex existente.

## Controles operativos

La migración 0007, configuración de entornos, plantilla Android deshabilitada, controles administrativos de proveedores y límites/health checks se describen en [backend-environments.md](backend-environments.md).
