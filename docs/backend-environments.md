# Operación interna y preparación multiplataforma

## Alcance

Windows y un futuro Android consumen el mismo REST /v1, OIDC y PostgreSQL. No se construyó Android, no se desplegó nada públicamente y no se cambiaron estilos. El escritorio ya permite STRUCHKAI_API_URL e issuer HTTPS; localhost sigue siendo únicamente el valor de desarrollo. El callback de escritorio permanece loopback por tratarse de un cliente nativo, aunque la API central sea remota.

## Entornos

Desarrollo: NODE_ENV=development (predeterminado), STRUCHKAI_API_HOST=127.0.0.1, puerto 3100. Las variables reales siguen en archivos ignorados; no copiarlas al informe ni al repositorio. Pruebas: NODE_ENV=test, bases locales dedicadas struchkai_test*, realm ficticio separado, puertos efímeros y fixtures explícitos. Producción futura: infra/production.env.example contiene solamente marcadores de posición. Exige host, PostgreSQL, issuer HTTPS, audiencia y clientes OIDC explícitos; rechaza demo/memory. La API no modifica el realm ni migra automáticamente al iniciar.

Antes de habilitar una instancia: aplicar migraciones con credencial propietaria, aplicar los grants infra/postgres-*.sql que correspondan y arrancar con el rol restringido struchkai_app. Migraciones 0006_sync y 0007_provider_controls son aditivas; conservar copias de seguridad y detener escritores antiguos durante la actualización. npm run db:migrate utiliza STRUCHKAI_MIGRATION_URL y está limitado deliberadamente a bases locales de desarrollo/pruebas. La ejecución de migraciones de producción necesita un procedimiento de despliegue separado todavía pendiente; nunca distribuir esa credencial a clientes. Arranque API: npm run dev:api; worker: npm run dev:worker. No se modificaron contraseñas, correo, SMTP ni MFA.

No se ha validado un despliegue de producción. Quedan a cargo de esa fase el proxy TLS, certificados PostgreSQL, gestor de secretos, copias/restauración verificadas, supervisión y políticas de red. El ejemplo no provisiona infraestructura.

## Acceso móvil y CORS

STRUCHKAI_OIDC_CLIENT_IDS admite una lista explícita (desktop,android) con la audiencia común struchkai-api; el servidor sigue verificando firma, issuer, sesión y correo, y consulta roles centrales. infra/keycloak/struchkai-android-client.example.json es una plantilla deshabilitada: cliente público, Code + PKCE S256, sin flujo password/implicit ni secret. No se importó al realm real. Verificar el redirect URI exacto y asociación con la aplicación antes de habilitarlo; implementar almacenamiento Android Keystore cuando exista el cliente.

STRUCHKAI_CORS_ORIGINS admite únicamente orígenes exactos HTTPS (HTTP loopback en desarrollo). Sin lista no habilita CORS web. Android nativo y el proceso principal de Electron no necesitan CORS. Se permiten Authorization, Content-Type y X-StruchKai-Profile; se exponen X-Request-Id y Retry-After. No se habilitan cookies de terceros. STRUCHKAI_TRUST_PROXY admite loopback o una IP exacta; no acepta true ni comodines. Configurarlo solo para un proxy controlado, con acceso directo bloqueado. El listener no confía por defecto en X-Forwarded-For.

## Control de proveedores

GET /v1/admin/providers y PATCH /v1/admin/providers/{id} requieren el rol admin de StruchKai. El PATCH recibe {enabled,expectedVersion}; una versión obsoleta produce 409. Guarda operator_disabled/control_version y un evento de auditoría en la misma transacción. El usuario normal recibe 403. No se otorgan roles globales de Keycloak.

Los cambios se consultan en PostgreSQL antes de búsquedas, detalles, publicaciones, portadas y lector; también se respetan en reservas de presupuesto API/worker. Un refresco de metadatos no reactiva un proveedor deshabilitado. El cambio no cancela bytes que ya están en vuelo ni borra biblioteca, historial o progreso. Esos datos centrales permanecen consultables. El administrador no puede activar adaptadores bloqueados por autorización o configuración de origen: AniList/Jikan conservan sus motivos existentes.

Agregar o actualizar código de adaptadores sigue requiriendo desplegar su módulo revisado y registrarlo en la fábrica existente; no se cargan extensiones remotas arbitrarias. Habilitar/deshabilitar adaptadores ya instalados no requiere recompilar. Las capacidades de metadatos, disponibilidad, reproducción y lectura permanecen separadas. El lector MangaDex comparte ahora las reservas PostgreSQL de consultas JSON con API/worker. Las imágenes conservan su caché, validación de CDN y límites por proceso; coordinar su presupuesto entre múltiples réplicas queda pendiente.

## Recuperación y observabilidad

/health indica vida del proceso. /health/database y /health/ready devuelven 503 ante ausencia de PostgreSQL o columnas requeridas; ready declara esquema 0007. El inicio también comprueba el esquema. No exponen credenciales. GET /v1/admin/operations informa conteos por estado de sync_jobs y cooldowns centrales; workerLiveness=not_observed evita afirmar que hay un worker vivo sin heartbeat. La cola existente conserva leases, reintentos, outbox y deduplicación; no se sustituyó por otra tecnología. El worker mantiene reintento acotado cuando falla PostgreSQL. La disponibilidad de Keycloak debe supervisarse aparte; ready no afirma comprobarla.

Las rutas privadas tienen Cache-Control: no-store y límite por IP y hash de bearer, con mapa acotado y Retry-After. No se registra el token. IP: 600/minuto; cliente en esa IP: 300/minuto. Protege también reader/sync/profiles. El límite de entrada es por proceso; un despliegue con varias réplicas necesitará cuota global en el proxy o almacenamiento compartido. Las cuotas salientes de proveedores sí se coordinan en PostgreSQL. Los errores conservan requestId y mensajes sin secretos. No se añadió telemetría externa.

## Pendientes explícitos

- Stream remoto de anime: falta proveedor/activo con autorización; no hay URLs ni servidores inventados. No se pueden aprobar renovación/cambio de servidor de anime contra un servicio inexistente.
- Progreso confirmado y preferencias son centrales y versionados. No existe cola offline persistente; un cierre forzado puede perder cambios aún no confirmados. Véase multiplatform-sync.md.
- Selección adicional de perfiles está disponible en REST; no se rediseñó la UI ni se construyó Android.
- Heartbeat de worker, presupuesto de imágenes entre réplicas, TLS y recuperación de producción quedan pendientes de validación operativa.
