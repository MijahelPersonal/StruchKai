# Reproducción directa en StruchKai

El 17 de diciembre se incorporó **Morevna Project**, una serie de anime independiente publicada bajo Creative Commons. El proveedor consulta las páginas públicas del estudio y resuelve los archivos licenciados en Internet Archive. La reproducción usa el elemento de vídeo de la ventana independiente de StruchKai. La propuesta provisional de YouTube fue retirada antes de publicar el incremento de catálogo. [Catálogo del estudio](https://morevnaproject.org/anime/) · [Licencia del episodio 3](https://morevnaproject.org/anime/episode-3/) · [Licencia del episodio 4](https://morevnaproject.org/anime/episode-4/).

## Uso

1. Inicia sesión y abre **Anime**.
2. En **Fuentes y disponibilidad**, selecciona **Morevna Project** y busca `Morevna`.
3. Abre la ficha. Pulsa **Elegir fuente y reproducir** en el episodio 3 o 4.
4. Elige una opción en **Servidor, idioma y calidad**. En el episodio 3 se encontraron versiones en ruso e inglés hasta 1080p. En el episodio 4 se encontraron dos resoluciones. La lista depende de los archivos declarados por el archivo público.
5. **Subtítulos disponibles** muestra los idiomas que publica el estudio. Elige **español**. Cambiar de versión guarda la posición del mismo episodio antes de iniciar la nueva. **Actualizar fuentes** vuelve a resolver los archivos para recuperar una fuente interrumpida.

## Forma de resolución

- `packages/providers/src/morevna.ts` consulta `GET https://morevnaproject.org/wp-json/wp/v2/pages?parent=3950` mediante el contrato de [WordPress REST](https://developer.wordpress.org/rest-api/reference/pages/). Verifica la publicación y su enlace a CC BY-SA. Comprueba `GET https://archive.org/metadata/morevna-ep{n}` por el número publicado, autor, licencia e ID. Los archivos, servidores declarados, idiomas y resoluciones se derivan de la respuesta. El código contiene el identificador de la serie y reglas de identidad, sin una tabla manual de URLs por episodio. [Internet Archive Metadata API](https://archive.org/developers/md-read.html).
- El título y los episodios se normalizan y persisten con el repositorio PostgreSQL existente. `GET /v1/playback/sources/{uuid}` exige sesión y resuelve el binding de ese episodio con el proveedor habilitado. La respuesta incluye la procedencia, licencia y resolución. `refresh=true` fuerza una nueva consulta. La ausencia de coincidencia produce una lista vacía.
- El proveedor consulta el [repositorio de subtítulos del estudio](https://github.com/morevnaproject-org/subtitles-translation) mediante la API pública de GitHub. Si la lista falla, el vídeo permanece disponible. Se valida la ruta de cada pista y Electron convierte SRT a WebVTT antes de entregarlo al reproductor. Las atribuciones se muestran en la ventana.
- `apps/desktop/src/remote-media.ts` entrega los MP4 por rangos mediante `struchkai-media://catalog/{referencia}`. Las referencias se crean en el proceso principal a partir del contrato de fuentes y quedan ligadas a la sesión de la ventana. Se revocan al cerrar o navegar y al renovar el conjunto. El proceso valida host, ruta, tipo de archivo y DNS público, fija la IP al socket TLS y rechaza redirecciones. El renderer no puede registrar URLs externas. La transmisión usa streams y conserva la política de aislamiento y los tokens en el proceso principal.
- `apps/frontend/src/player/Player.tsx` reutiliza los controles, progreso y preferencias existentes. Las opciones de idioma y calidad son variantes reales del mismo episodio. La API solo muestra servidores publicados por el archivo, con un único servidor para cada episodio cuando el proveedor informa uno.

## Límites comprobados

La integración habilita MP4 remoto en la ventana propia. Las dos publicaciones consultadas no ofrecen HLS. El modo HLS de archivos locales sigue disponible. El catálogo actual de reproducción directa cubre los episodios licenciados de Morevna suministrados por el proveedor. Las fichas de Kitsu, TVmaze y ANN sin vinculación verificable a un distribuidor autorizado siguen informando la falta de una fuente directa. MangaDex permanece como proveedor del lector. Para ampliar el catálogo comercial se necesita un proveedor con API de entrega autorizada y derechos por territorio, audio y subtítulos.

La prueba no interactiva de la API obtuvo HTTP 206 y 1.024 bytes MP4 en los episodios 3 y 4. El episodio 2 sin publicación licenciada no obtuvo URL. El conjunto opcional `STRUCHKAI_TEST_DIRECT_PLAYBACK=true` en `npm run test:oidc` usa una cuenta ficticia, los archivos MP4 y subtítulos públicos para verificar el flujo completo de Electron, el cambio de variante y el guardado en PostgreSQL.

## Validación en Electron

La prueba con una cuenta ficticia de Keycloak decodificó y reprodujo el episodio 3 en la ventana propia durante varios segundos. Cargó líneas del subtítulo español, cambió de la variante inglesa de 360p a la rusa de 480p y verificó la posición guardada en el historial central. Se corrigió el selector de cierre de la prueba para identificar la ventana por su ruta de reproductor, en lugar de depender del título que asigna el documento. Las 43 pruebas de contratos, transporte, persistencia y regresión pasaron sin omisiones.

También pasaron `typecheck`, `lint`, `format:check`, `build`, `test:desktop`, `test:catalog`, `test:windows`, `test:player-progress`, `test:reader` y `test:oidc` con la reproducción directa activada. Keycloak se probó en el realm ficticio con SMTP local. La política WebAuthn se comprobó y Windows Hello físico sigue pendiente.
