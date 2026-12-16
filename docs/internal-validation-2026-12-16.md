# Validación interna · 16 diciembre 2026

Base inicial: 9041d3b. Primer incremento publicado: 5377ad43e150e053fbcbc7854e7324fa6ee9a242 (sincronización, contratos y perfiles propios). Segundo incremento: controles de proveedores, configuración y operación del backend. No se modificó MapleVault original ni el diseño provisional.

## Ejecución

| Comando                      | Resultado                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| npm run typecheck            | Aprobado, todos los workspaces y tests TypeScript                                                 |
| npm run lint                 | Aprobado                                                                                          |
| npm run format:check         | Aprobado                                                                                          |
| npm run build                | Aprobado, incluidos frontend, Electron, API y worker                                              |
| npm test                     | 33 aprobadas, cero omitidas; además resiliencia de servicio aprobada                              |
| npm run test:player-progress | Aprobado, restauración, guardados serializados y cero versiones obsoletas de un mismo reproductor |
| npm run test:reader          | Aprobado, lector independiente, persistencia y actualización por IPC                              |
| npm run test:windows         | Aprobado, aislamiento, cierre/reapertura, logout y sesión caída con fixture explícito             |
| npm run test:desktop         | Aprobado, ventana, renderer y preload                                                             |
| npm run test:oidc            | Aprobado contra Keycloak real local, realm ficticio struchkai-d2, base de pruebas y SMTP local    |

OIDC comprobó state inválido, cancelación, callback tardío, código inválido/repetido, registro/verificación, TOTP, PKCE, UPDATE_PROFILE con persistencia y retorno, política WebAuthn, recuperación de contraseña, sesiones, favoritos aislados, restauración tras reinicio, revocación y reconexión tras interrupción del intercambio inicial. No se usó la cuenta personal para estas pruebas. Windows Hello físico y las variantes opcionales de expiración natural no activadas en esta ejecución no se declaran aprobadas.

PostgreSQL real: dos escrituras simultáneas con la misma versión producen un 200 y un 409; replay idempotente; rechazo de reutilización de evento con otro contenido; preferencias obsoletas; capítulos/traducciones exactos; aislamiento de cuenta/perfil. Se aceptó un cliente OIDC Android ficticio incluido explícitamente en allowlist y se rechazó un cliente ajeno; no se construyó ni se probó Android físico.

Administración: usuario normal recibe 403; administrador ficticio puede deshabilitar y reactivar un proveedor con versión; una versión repetida da 409. El catálogo informa su desactivación, la búsqueda se bloquea antes de consultar la red y el refresco de metadatos no lo reactiva. Reserva saliente deshabilitada rechazada. AniList no puede habilitarse eludiendo su requisito externo. Todos los cambios de rol de prueba se restringieron a la base ficticia y se retiraron al terminar.

Migraciones aditivas 0006 y 0007 aplicadas a las bases locales de ejecución y pruebas. La API local actualizada respondió /health/ready con schema=0007 y database=available; el worker actualizado arrancó en estado idle. El readiness de fixtures en memoria devolvió 503. No se desplegó infraestructura pública.

## Correcciones durante la validación

Las pruebas nuevas de configuración importaban inicialmente JavaScript compilado sin declaraciones y falló typecheck. Se corrigieron para importar los módulos TypeScript comprobados directamente, manteniendo el limitador compatible con la ejecución de tests de Node. Se repitieron tipos, lint, build y pruebas después de corregirlo. No se publicaron estados con comprobaciones fallidas.

## Límites

La Fase G continúa abierta por falta de proveedor autorizado de stream remoto de anime. No se pueden declarar verificadas caducidad/renovación ni cambio de servidor con un origen inexistente. No hay cola offline persistente. Quedan pendientes UI para elegir perfiles adicionales, heartbeat real del worker, coordinación de imágenes entre réplicas y preparación operativa del despliegue de producción. Véanse backend-environments.md y multiplatform-sync.md. No se iniciaron trabajo visual definitivo ni una aplicación Android.
