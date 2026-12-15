# Separación entre acceso y aplicación

La raíz React usa un estado explícito: comprobando, sin sesión o autenticado. No monta catálogo, biblioteca, novedades, historial ni reproductor mientras comprueba el acceso o si no recibe una cuenta válida del proceso principal. Un fallo de red al validar la sesión muestra acceso y permite reintentar; no borra por sí mismo la credencial cifrada.

Se conserva Keycloak en el navegador del sistema, Authorization Code con PKCE y el almacenamiento seguro existente. La comprobación inicial llama a account: el proceso principal intenta restaurar/renovar con el mecanismo ya implementado y consulta la cuenta en NestJS. La respuesta debe incluir el perfil persistido. Actualmente existe un perfil predeterminado por cuenta; no hay API de múltiples perfiles y no se inventó un selector ni un perfil demo.

Tras el acceso aparece Inicio y navegación independiente: Anime, Manga, Biblioteca, Novedades, Historial, Perfil y Configuración. Solo se monta el apartado activo. Anime/Manga inicializan su catálogo correspondiente; Novedades reutiliza el bot; Biblioteca reutiliza sus operaciones; Perfil contiene edición y sesiones. El reproductor se abre explícitamente dentro de Anime y se destruye al cambiar de apartado. Configuración señala las preferencias realmente existentes; no incorpora el rediseño de Fase I.

La sesión se revalida cada minuto y al recuperar foco. Se ignoran comprobaciones que coinciden con una operación IPC ocupada; no se confunden con revocaciones. Las respuestas atrasadas se descartan por generación de sesión. Al cerrar sesión se desmontan datos y medios, se espera la revocación y luego se habilita Acceso. No se exponen tokens al renderer ni se altera la autorización de las APIs existentes.

Pruebas: test:auth-shell verifica arranque sin filtraciones, acceso exclusivo, login, navegación por sección, restauración al recargar, pérdida de sesión al recuperar foco y cierre lento mediante fixtures IPC. Las pruebas de catálogo/reproductor ahora establecen explícitamente una sesión ficticia solo dentro del proceso de prueba; no existe bypass en producto. test:oidc usa Keycloak/SMTP/PostgreSQL reales y se adapta a Biblioteca/Perfil en la nueva navegación. Las pruebas con fixtures no sustituyen el ensayo real.

## Verificación de esta entrega · 15 de diciembre de 2026

Ejecutados y aprobados: typecheck, lint, format:check, build, npm test (23 pruebas y resiliencia), test:auth-shell, test:catalog, test:player y test:desktop. Los fixtures IPC se instalan únicamente desde scripts de prueba después del arranque; producto no dispone de una opción para saltar la pantalla de acceso. Se validó también ausencia de solicitudes de catálogo antes del login.

Se corrigió una carrera de logout: Acceso no vuelve a estar habilitado mientras termina la revocación. El proceso principal reserva el cierre para ejecutarlo al finalizar cualquier llamada autenticada pendiente; el renderer desmonta las vistas inmediatamente. Se adaptaron las pruebas anteriores para navegar a Biblioteca y Perfil, conservando sus verificaciones. Los fallos intermedios por esos selectores y por cierre prematuro se corrigieron; no se eliminaron casos para lograr la aprobación.

No se añadió administración de múltiples perfiles: el backend existente crea y devuelve el perfil predeterminado de cada cuenta. No se modificaron contraseñas, políticas de MFA, permisos ni el protocolo de acceso Keycloak. Tampoco se amplió la Fase G pendiente ni se empezó un rediseño de Fase I.

La ejecución final de test:oidc terminó con código 0: registro, correo, TOTP, PKCE, UPDATE_PROFILE, recuperación, dos cuentas y biblioteca separada, restauración tras reiniciar, revocación y reconexión. Windows Hello físico no fue probado. El ensayo no usó cuentas reales del usuario.
