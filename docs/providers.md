# Fuentes externas · Fase E

El catálogo externo conserva los repositorios locales y usa `ProviderRegistry` para descubrir adaptadores. Los contratos JSON están en `packages/contracts/src/external.ts`; los clientes Windows, web y Android pueden usar los mismos endpoints REST. No hay scraping propio, tareas periódicas, extracción de vídeo ni reproductor nuevo.

## Fuentes y permisos

| Fuente   | API y capacidades                                                                                    | Estado verificado                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kitsu    | JSON:API pública: anime/manga, títulos alternativos, fichas, categorías, fechas y episodios de anime | Consultas reales de Cowboy Bebop, publicaciones y portada correctas. Se añadió como alternativa operativa para anime ante el timeout de Jikan.                    |
| MangaDex | API oficial v5: manga, portadas, etiquetas, idiomas, grupos y feed de capítulos paginado             | Consultas reales de Blue Period y capítulos en inglés correctas.                                                                                                  |
| Jikan    | API pública v4, no oficial de MyAnimeList: anime/manga, relaciones y publicaciones de episodios      | Servicio público retirado el 1 de octubre de 2026, confirmado el 15 de diciembre. Adaptador conservado con fixtures; endpoint deshabilitado con motivo explícito. |
| AniList  | GraphQL oficial, adaptador preparado                                                                 | Deshabilitado y sin consultas reales, por decisión del usuario tras revisar las restricciones para servicios de seguimiento.                                      |

Referencias primarias: [Kitsu JSON:API](https://hummingbird-me.github.io/api-docs/), [MangaDex OpenAPI y condiciones](https://api.mangadex.org/docs/static/api.yaml), [Jikan OpenAPI](https://github.com/jikan-me/jikan-rest/blob/master/storage/api-docs/api-docs.json), [términos de AniList](https://docs.anilist.co/guide/terms-of-use). No se copió código de MapleVault ni implementaciones externas. Jikan es un intermediario; su enlace público de términos devuelve error y su documentación describe caché de 24 horas en origen. No se atribuye a Jikan una licencia sobre todo el contenido de MyAnimeList.

MangaDex exige atribución, crédito a los grupos si se muestran sus capítulos y ausencia de anuncios o servicios de pago. Esta integración personal muestra procedencia y créditos; no descarga páginas ni presenta un lector. Antes de monetizar o distribuir contenido se debe revisar de nuevo el permiso de cada fuente. El uso de AniList como respaldo o recolección masiva y su uso en servicios de seguimiento competidores están restringidos; su activación requiere una decisión posterior con autorización compatible.

## Endpoints

- `GET /v1/external/providers`: configuración pública, capacidades y estado observado; no hace consultas remotas.
- `GET /v1/external/providers/{provider}/availability`: último éxito/error y cooldown; `unverified` hasta realizar una consulta.
- `GET /v1/external/{provider}/{kind}/genres`.
- `GET /v1/external/{provider}/{kind}/search?q=...&page=1&limit=8`.
- `GET /v1/external/{provider}/{kind}/{externalId}`.
- `POST /v1/external/{provider}/{kind}/{externalId}/refresh`.
- `GET /v1/external/{provider}/{kind}/{externalId}/releases?page=1&limit=8&language=en`.
- `POST /v1/external/{provider}/{kind}/{externalId}/releases/refresh` con la misma paginación.
- `GET /v1/external/{provider}/{kind}/{externalId}/cover`: proxy de portadas con lista cerrada de hosts.
- `GET /v1/external/{provider}/playback/{episodeId}`: respuesta explícita de reproducción no disponible, sin URL ni autorización inventadas.

`kind` es anime o manga. Los identificadores de ruta son los externos de esa fuente; cada ficha devuelve también el ID local estable y la procedencia. No se modifican las rutas previas de anime, manga, biblioteca o cuentas. Los errores conservan `code`, `message` y `requestId`.

## Identidad y disponibilidad

Un ID declarado por la fuente identifica la obra. Las asociaciones entre fuentes solo usan identificadores explícitos, como MAL; nunca se fusionan obras por coincidencia parcial del título. El primer ID local confirmado permanece estable. Los títulos parecidos sin una asociación comprobada permanecen separados. Las cantidades totales no generan episodios o capítulos artificiales.

Kitsu incorpora sus mappings declarados a MyAnimeList y sus relaciones de obras. Se comprueba que cada mapping pertenece al recurso consultado y que corresponde al mismo tipo, anime o manga. Si dos obras ya fueron almacenadas antes de conocer su asociación, se conservan sus IDs y se devuelve `duplicateOf`: no se cambian las referencias existentes ni se eliminan entradas de biblioteca.

Cada publicación distingue anunciado, publicado o desconocido. Todas las fuentes actuales devuelven `playback=unavailable`: una fecha de emisión o un capítulo en un índice no concede derechos de reproducción. `PlaybackProvider` sigue disponible para futuros adaptadores autorizados y el DTO `PlaybackOffer` incluye acceso, formato, idioma y modo de entrega.

Los filtros son específicos de la fuente. MangaDex no permite año ni temporada en esta consulta; se rechazan en lugar de fingir filtrado. El filtro anual y estacional de Kitsu se limita a anime. Su orden remoto por título devolvió HTTP 500 durante la validación: se pagina de manera estable por ID y se ordena por título **solo la página actual**, con advertencia explícita. Año y actualización usan orden de origen. Jikan no permite orden por actualización; su endpoint estacional no combina los filtros de búsqueda, género y estado. Las páginas de episodios Jikan tienen 100 elementos fijados por origen y se informa ese límite real.

Kitsu se limita conservadoramente a 20 elementos por página. La API común limita las consultas a 400 páginas y deja de ofrecer `hasNextPage` al alcanzar ese máximo, con advertencia para acotar la búsqueda. MangaDex también impone su ventana máxima de 10 000 resultados. La temporada mostrada para Kitsu se deriva del trimestre de su fecha de inicio informada, no de un campo de temporada inventado.

## Persistencia y resiliencia

Las migraciones aditivas `0002_external_sources` y `0003_release_cache` reutilizan providers, provider_policies, provider_mappings, provider_releases, anime, anime_episodes, manga y manga_chapters. Guardan snapshots normalizados, IDs externos, asociaciones, procedencia, fechas de consulta/expiración y códigos de error. Año y número de publicación pueden ser nulos cuando origen no los conoce. Las rutas antiguas omiten publicaciones sin número para conservar su contrato anterior. No se crearon tablas duplicadas.

Después de migrar, el propietario aplica `infra/postgres-provider-grants.sql` en la base dedicada. El rol de ejecución obtiene escritura limitada de catálogo y fuentes, sin permisos de migración ni eliminación de catálogo. Las pruebas usan otra base local explícita; las migraciones existentes no se reescriben.

Cada adaptador tiene presupuesto independiente: Jikan 50/minuto con separación de 1100 ms; Kitsu y MangaDex 100/minuto con 400 ms; AniList preparado con 25/minuto y 2100 ms. No se solicitan aumentos de cuota. Se aplican timeout de 8 segundos, como máximo dos intentos, backoff, `Retry-After`, circuito temporal tras fallos, deduplicación de peticiones concurrentes y caché en memoria acotada. El transporte no sigue redirecciones, solo admite hosts HTTPS fijados y resuelve DNS comprobando y fijando una IP pública para la conexión. JSON y portadas tienen límite de 4 MiB.

La caché normalizada y las páginas de publicaciones duran cinco minutos. La caché de páginas es exacta por idioma, página y tamaño, con un máximo de diez páginas por asociación: nunca presenta una colección parcial como listado completo. Un fallo permite recuperar metadatos/páginas caducados con aviso; una actualización manual informa el fallo y no borra el último resultado válido. La biblioteca local no necesita que una fuente esté disponible. Los logs y la persistencia de errores no contienen tokens ni credenciales.

Las portadas tienen caché acotada, deduplicación, separación de 250 ms y presupuesto de 60 descargas por minuto, independiente de la biblioteca y la autenticación. Los HTTP 400/422 de una fuente se convierten en errores de filtros, no en falsas caídas del proveedor. Los errores al actualizar una ficha vencen su caché para que el siguiente acceso no la presente como recién consultada.

## Interfaz mínima y OpenAPI

En Electron abre **Buscar anime y manga en fuentes externas**. Para anime selecciona Kitsu y busca **Cowboy Bebop**. Abre la ficha, revisa sus relaciones y usa **Más publicaciones**. Para manga selecciona MangaDex y busca **Blue Period**; abre su ficha y selecciona **Inglés → Consultar capítulos**. Una consulta sin capítulos en español no se reemplaza por datos ficticios. **Actualizar ficha y publicaciones** y **Actualizar publicaciones** son operaciones manuales sujetas a las mismas cuotas.

La UI permite título/alternativas, género, año/temporada de anime, estado, orden y paginación. **Cargar géneros** consulta bajo demanda; Kitsu ofrece una primera página de categorías y también permite escribir el slug. Se muestran procedencia, IDs, fechas, caché caducada, errores con requestId y créditos. El diseño sigue siendo provisional; no se implementó Fase I.

`GET /v1/openapi.json` incluye los nuevos paths y los esquemas ExternalTitle, ExternalRelease, ExternalProvider, ProviderAvailability y PlaybackOffer, además de los contratos anteriores. La prueba de catálogo usa un backend de fixtures tanto en web como en Electron compilado, incluido CSP de imágenes y rechazo de solicitudes IPC arbitrarias. El puente solo ofrece `run` con operaciones cerradas y valida emisor/frame; no expone tokens, shell, filesystem ni URLs arbitrarias.

## Pruebas

`npm run test:providers` usa fixtures y PostgreSQL local cuando están definidas `STRUCHKAI_TEST_DATABASE_URL` y `STRUCHKAI_TEST_APP_URL`. Incluye contratos, identidad, normalización, paginación, caché, límites, timeout, caída y persistencia tras reconectar. `npm run test:providers:live` consulta cantidades pequeñas y bajo demanda en APIs reales; escribe evidencia sin secretos en `.struchkai-local/providers-live.json`. Un fallo de Jikan se informa por separado; no se convierte en aprobación simulada.

`npm run test:catalog` verifica web y Electron con fixtures, sin llamadas externas. `npm run test:catalog:live` necesita NestJS en 3100 y React en 5173 activos; consulta Kitsu/MangaDex, comprueba la ficha real, imágenes, relaciones y capítulos en inglés, y deja capturas locales excluidas de Git. La opción `-- --keep-open` usa el perfil normal y deja la ventana visible; cierra primero la instancia normal existente. `npm test` y `test:providers` también ejecutan un escenario de caché caducada y fallos en el servicio, sin consultas externas.

## Estado y siguiente fase

### Diagnóstico definitivo de Jikan · 15 de diciembre de 2026

El mantenedor anunció el [cierre de la API pública a partir del 1 de octubre de 2026](https://github.com/jikan-me/jikan-rest/issues/613). El diagnóstico local resolvió `api.jikan.moe` a una IPv4 pública; Node fetch agotó el plazo y curl IPv4 no consiguió establecer TCP/TLS en seis segundos (HTTP 000). No hubo dirección IPv6 utilizable. Estos resultados son compatibles con el retiro anunciado; no prueban un defecto del normalizador y no justifican aumentar reintentos o cambiar DNS del equipo.

La instancia pública queda deshabilitada en el registro, con explicación visible incluso sin seleccionarla. Sus rutas responden `OPERATION_NOT_ALLOWED` con requestId y motivo de retiro, sin esperar un timeout. El código de búsquedas, fichas, episodios y normalización se conserva, junto con sus pruebas de transporte inyectado. No se borraron datos, mappings, capacidades ni referencias existentes. Una instancia privada futura necesita un destino autorizado y revisión explícita de la lista de hosts: no se permite introducir URLs arbitrarias ni se activa un espejo de terceros.

La prueba live omite explícitamente Jikan por retiro y exige éxito real de anime **y manga** en Kitsu, además de MangaDex. Los resultados omitidos no se etiquetan como verificados. El 15 de diciembre pasaron búsquedas de Cowboy Bebop (Kitsu ID 1), Blue Period (Kitsu manga ID 49863) y Blue Period (MangaDex ID f8e294c0-7c11-4c66-bdd7-4e25df52bf69), fichas, géneros, portadas y publicaciones donde existen. Pasó también el flujo web/Electron con API local y PostgreSQL. Jikan no tuvo una búsqueda real aprobada porque su servicio público ya no existe.

El backend y la interfaz de Fase E están implementados y verificados con Kitsu y MangaDex. El diagnóstico de Jikan quedó cerrado: su API pública fue retirada por el mantenedor. No se declara operativa ni se deja como fallo transitorio; el adaptador permanece probado con fixtures para una futura instancia autorizada. AniList está preparado, sin activar ni consultar, según la decisión explícita del usuario. No se declara operativa ninguna de esas dos integraciones pendientes.

La base está preparada para planificar la Fase F mediante registro modular, políticas, mappings y publicaciones persistidas. No se inició la Fase F: antes de automatizar deben acordarse fuentes habilitadas, cuotas compartidas, deduplicación de trabajos, reintentos y permisos de consulta periódica. No se desarrollaron historial/progreso ni reproducción de Fase G, APK o rediseño de Fase I.

La auditoría de referencia se basó en los informes `docs/vault/10-modulos/backend-scraping-anime.md` y `backend-manga.md` de MapleVault: se preservaron consulta bajo demanda, identidad estricta, paginación, idiomas, caché y degradación independiente. El proyecto original permanece intacto.

## Revalidación en la continuación de Fase G · 15 de diciembre de 2026

`npm run test:providers:live` volvió a aprobar búsquedas, fichas, géneros y portadas en Kitsu anime/manga y MangaDex manga. Kitsu anime y MangaDex entregaron episodios/capítulos; la consulta Kitsu manga no informó capítulos. Se respetaron los presupuestos de cada adaptador y no se usaron credenciales externas. Evidencia local en `.struchkai-local/providers-live.json`, excluida de Git. La ausencia de capítulos en una consulta no equivale a una caída del proveedor.

| Proveedor | Configuración y conexión comprobada                                                     | Capacidades y limitación real                                                                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kitsu     | Habilitado; consultas públicas reales aprobadas sin OAuth                               | Metadatos anime/manga y publicaciones; sin vídeo autorizado. Presupuesto local 100/min y separación 400 ms; máximo 20 por página.                                                                    |
| MangaDex  | Habilitado; búsqueda y feed real en inglés aprobados                                    | Metadatos, idiomas, créditos y capítulos; no se integró descarga de páginas ni se presume autorización sobre todo el catálogo. Presupuesto local 100/min y separación 400 ms.                        |
| Jikan     | Deshabilitado deliberadamente; no se golpeó nuevamente el destino retirado              | API pública cerrada desde el 1 de octubre de 2026 según el anuncio oficial; conserva normalización y fixtures para futura instancia autorizada. No es un fallo actual de autenticación de StruchKai. |
| AniList   | Deshabilitado según la decisión explícita del propietario; no se envió ninguna consulta | Adaptador preparado; requiere autorización compatible para la biblioteca/seguimiento. No se presenta como error de red ni se activa como fallback.                                                   |
| Simulados | Exclusivos de las pruebas                                                               | No se presentan como fuentes de medios reales.                                                                                                                                                       |

El selector de las fichas informa capacidades y ausencia de reproducción autorizada. La ventana de vídeo permite seleccionar archivos propios MP4/WebM/HLS local sin cifrado. La aparición de un episodio publicado o una notificación del bot nunca genera un enlace multimedia. No existe evidencia que habilite extracción, embeds comerciales o evasión de restricciones; esas integraciones no se anuncian como completadas.
