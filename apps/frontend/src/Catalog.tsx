import { ContinueReading } from './ContinueReading.js';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  ExternalProviderSummary,
  PlaybackOffer,
  ExternalTitle,
  ExternalPage,
  ExternalRelease,
  Genre,
  MediaKind,
  CatalogInput,
} from '@struchkai/contracts';
import { catalog } from './catalog-client.js';

function sourceState(provider: ExternalProviderSummary) {
  if (!provider.settings.enabled) return 'Deshabilitada';
  if (provider.availability.lastError === 'rate_limited')
    return 'Límite de solicitudes alcanzado';
  if (provider.availability.retryAfterSeconds > 0)
    return 'Temporalmente no disponible';
  if (provider.availability.lastError) return 'Error de conexión o respuesta';
  if (provider.availability.lastSuccess)
    return 'Disponible · solo metadatos y publicaciones';
  return 'Sin consulta reciente · solo metadatos';
}
function Cover({ title }: { title: ExternalTitle }) {
  const [image, setImage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setImage(null);
    setFailed(false);
    let active = true,
      objectUrl: string | undefined;
    if (title.coverUrl)
      void catalog<string>('cover', {
        provider: title.source.provider,
        kind: title.kind,
        id: title.source.externalId,
      })
        .then((value) => {
          if (value.startsWith('blob:')) objectUrl = value;
          if (active) setImage(value);
          else if (objectUrl) URL.revokeObjectURL(objectUrl);
        })
        .catch(() => {
          if (active) {
            setImage(null);
            setFailed(true);
          }
        });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    title.source.provider,
    title.kind,
    title.source.externalId,
    title.coverUrl,
  ]);
  return image ? (
    <img
      src={image}
      width={100}
      height={145}
      style={{ objectFit: 'contain' }}
      alt={'Portada de ' + title.title}
      referrerPolicy="no-referrer"
    />
  ) : (
    <span className="cover-placeholder">
      {title.coverUrl && !failed
        ? 'Cargando portada…'
        : 'Sin portada disponible'}
    </span>
  );
}
export function Catalog({
  initialKind = 'anime',
  localId,
}: {
  initialKind?: MediaKind;
  localId?: string;
}) {
  const [providers, setProviders] = useState<ExternalProviderSummary[]>([]);
  const [kind, setKind] = useState<MediaKind>(initialKind);
  const [provider, setProvider] = useState(
    initialKind === 'anime' ? 'kitsu' : 'mangadex',
  );
  const [genres, setGenres] = useState<Genre[]>([]);
  const [results, setResults] = useState<ExternalPage<ExternalTitle> | null>(
    null,
  );
  const [selected, setSelected] = useState<ExternalTitle | null>(null);
  const [releases, setReleases] =
    useState<ExternalPage<ExternalRelease> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [listing, setListing] = useState('Resultados');
  const [language, setLanguage] = useState('es');
  const query = useRef<Record<string, string>>({});
  const generation = useRef(0);
  const federated = useRef(false);
  const current = providers.find((item) => item.id === provider);
  useEffect(() => {
    void catalog<ExternalProviderSummary[]>('providers')
      .then(setProviders)
      .catch((error) => setMessage(error.message));
  }, []);
  useEffect(() => {
    if (!localId) return;
    let live = true;
    void window.struchkaiAuth
      ?.run('player-title', localId)
      .then(async (reply) => {
        if (!live) return;
        if (reply.error || !reply.data) {
          setMessage(reply.error ?? 'Ficha no disponible');
          return;
        }
        const input = reply.data as {
          provider: string;
          id: string;
          kind: MediaKind;
        };
        const title = await catalog<ExternalTitle>('detail', input);
        if (live) {
          setProvider(input.provider);
          void open(title);
        }
      })
      .catch(() => {
        if (live) setMessage('No se pudo abrir la ficha de la notificación');
      });
    return () => {
      live = false;
    };
  }, [localId]);
  async function openRelease(item: ExternalRelease, remote = false) {
    if (!selected) return;
    if (selected.kind === 'manga') {
      if (selected.source.provider !== 'mangadex') {
        setMessage(
          'Esta fuente solo ofrece metadatos. Elige MangaDex para consultar lectura.',
        );
        return;
      }
      const reply = await window.struchkaiWindows?.open({
        kind: 'reader',
        title: selected.title,
        chapterId: item.source.externalId,
        ...(item.number === null ? {} : { number: item.number }),
        ...(item.language ? { language: item.language } : {}),
      });
      setMessage(reply?.error ?? 'Capítulo abierto en el lector independiente');
      return;
    }
    const reply = await window.struchkaiAuth?.run('player-resolve', item.id);
    if (reply?.error || !reply?.data) {
      setMessage(reply?.error ?? 'Episodio no disponible en el catálogo local');
      return;
    }
    const episode = reply.data as { episodeId: string };
    const opened = await window.struchkaiWindows?.open({
      kind: 'player',
      title: selected.title,
      episodeId: episode.episodeId,
      ...(remote ? { remote: true as const } : {}),
      ...(item.number === null ? {} : { number: item.number }),
    });
    setMessage(
      opened?.error ??
        (remote
          ? 'Elige una fuente disponible en el reproductor de StruchKai.'
          : 'Selecciona un archivo autorizado en la ventana de reproducción.'),
    );
  }
  const isDirectProvider = (id: string) =>
    providers.some(
      (p) =>
        p.id === id &&
        p.settings.enabled &&
        p.capabilities.includes('playback') &&
        p.usagePolicy.allowsPlayback,
    );
  const available = providers.filter(
    (item) =>
      item.capabilities.includes('metadata') &&
      item.settings.kinds.includes(kind),
  );
  function change(nextKind: MediaKind, nextProvider?: string) {
    generation.current++;
    setKind(nextKind);
    federated.current = false;
    setProvider(nextProvider ?? (nextKind === 'anime' ? 'kitsu' : 'mangadex'));
    setGenres([]);
    setResults(null);
    setSelected(null);
    setReleases(null);
    setMessage('');
    query.current = {};
    setBusy(false);
  }
  async function loadGenres() {
    const token = generation.current;
    try {
      const values = await catalog<Genre[]>('genres', { provider, kind });
      if (token === generation.current) {
        setGenres(values);
        setMessage(
          values.length
            ? 'Géneros cargados. Kitsu devuelve una página de categorías; también puedes escribir su slug.'
            : 'La fuente no devolvió géneros.',
        );
      }
    } catch (error) {
      if (token === generation.current)
        setMessage(
          error instanceof Error
            ? error.message
            : 'No se pudieron cargar géneros',
        );
    }
  }
  async function search(page = 1) {
    const token = ++generation.current;
    setBusy(true);
    setMessage('');
    setSelected(null);
    setReleases(null);
    try {
      const value = await catalog<ExternalPage<ExternalTitle>>(
        federated.current ? 'federatedSearch' : 'search',
        {
          ...(federated.current ? {} : { provider }),
          kind,
          query: { ...query.current, page: String(page), limit: '8' },
        },
      );
      if (token === generation.current) setResults(value);
    } catch (error) {
      if (token === generation.current)
        setMessage(
          error instanceof Error ? error.message : 'Fuente no disponible',
        );
    } finally {
      if (token === generation.current) setBusy(false);
      void catalog<ExternalProviderSummary[]>('providers')
        .then(setProviders)
        .catch(() => undefined);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    configureSearch(event.currentTarget, false);
  }
  function configureSearch(element: HTMLFormElement, useAlternatives: boolean) {
    federated.current = useAlternatives;
    const form = new FormData(element);
    query.current = {};
    for (const key of ['q', 'genre', 'year', 'season', 'status', 'sort']) {
      const value = form.get(key);
      if (typeof value === 'string' && value.trim())
        query.current[key] = value.trim();
    }
    setListing(
      useAlternatives
        ? 'Búsqueda con alternativas disponibles'
        : 'Resultados de búsqueda',
    );
    void search();
  }
  async function publications(
    title: ExternalTitle,
    page = 1,
    refresh = false,
    preferSpanish = false,
  ) {
    const preferredLanguage =
      title.kind === 'manga' && preferSpanish
        ? title.languages.includes('es')
          ? 'es'
          : title.languages.includes('es-la')
            ? 'es-la'
            : title.languages.includes('en')
              ? 'en'
              : language
        : language;
    if (title.kind === 'manga' && preferredLanguage !== language) {
      setLanguage(preferredLanguage);
      setMessage(
        'Idioma seleccionado según disponibilidad: ' +
          preferredLanguage +
          '. Puedes cambiarlo en la lista de capítulos.',
      );
    }
    return catalog<ExternalPage<ExternalRelease>>(
      refresh ? 'refreshReleases' : 'releases',
      {
        provider: title.source.provider,
        kind: title.kind,
        id: title.source.externalId,
        query: {
          page: String(page),
          limit: '8',
          ...(title.source.provider === 'mangadex'
            ? { language: preferredLanguage }
            : {}),
        },
      },
    );
  }
  async function open(title: ExternalTitle, refresh = false) {
    const token = ++generation.current;
    setBusy(true);
    setMessage('');
    setReleases(null);
    const input: CatalogInput = {
      provider: title.source.provider,
      kind: title.kind,
      id: title.source.externalId,
    };
    try {
      const detail = await catalog<ExternalTitle>(
        refresh ? 'refresh' : 'detail',
        input,
      );
      if (token !== generation.current) return;
      setSelected(detail);
      const values = await publications(detail, 1, refresh, true);
      if (token === generation.current) setReleases(values);
    } catch (error) {
      if (token === generation.current)
        setMessage(
          error instanceof Error ? error.message : 'No se pudo abrir la ficha',
        );
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }
  async function releasePage(page: number, refresh = false) {
    if (!selected) return;
    const token = ++generation.current;
    setBusy(true);
    setMessage('');
    try {
      const values = await publications(selected, page, refresh);
      if (token === generation.current) setReleases(values);
    } catch (error) {
      if (token === generation.current)
        setMessage(
          error instanceof Error
            ? error.message
            : 'Publicaciones no disponibles',
        );
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }
  return (
    <section aria-label="Catálogo externo">
      <div className="catalog-heading">
        <h2>{kind === 'anime' ? 'Explorar anime' : 'Explorar manga'}</h2>
        <p>Busca una obra, abre su ficha y elige un episodio o capítulo.</p>
      </div>

      {selected && (
        <button
          className="back-button"
          onClick={() => {
            generation.current++;
            setSelected(null);
            setReleases(null);
            setBusy(false);
            setMessage('');
          }}
        >
          ← Volver al catálogo
        </button>
      )}
      {!selected && (
        <>
          <nav className="catalog-menu" aria-label="Explorar catálogo">
            <button
              disabled={busy}
              onClick={() => {
                setListing('Populares');
                query.current = { sort: 'popular' };
                void search();
              }}
            >
              Populares
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setListing(
                  kind === 'anime'
                    ? 'Estrenos en emisión'
                    : 'Capítulos recientes',
                );
                query.current = {
                  sort: 'recent',
                  ...(kind === 'anime' ? { status: 'releasing' } : {}),
                };
                void search();
              }}
            >
              {kind === 'anime' ? 'Animes recientes' : 'Mangas recientes'}
            </button>
          </nav>
          <details className="source-settings">
            <summary>Fuentes y disponibilidad</summary>
            <p>
              Consulta bajo demanda. Las fichas y las publicaciones no acreditan
              derechos de reproducción.
            </p>
            <label>
              Tipo{' '}
              <select
                aria-label="Tipo de contenido"
                disabled
                value={kind}
                onChange={(event) => change(event.target.value as MediaKind)}
              >
                <option value="anime">Anime</option>
                <option value="manga">Manga</option>
              </select>
            </label>{' '}
            <label>
              Fuente{' '}
              <select
                aria-label="Fuente"
                value={provider}
                onChange={(event) => change(kind, event.target.value)}
              >
                {available.map((item) => (
                  <option
                    key={item.id}
                    value={item.id}
                    disabled={!item.settings.enabled}
                  >
                    {item.name}
                    {!item.settings.enabled ? ' · no disponible' : ''}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {current?.settings.attribution} · Estado observado:{' '}
              {current ? sourceState(current) : 'sin consultar'}.{' '}
              {current?.settings.reason}
            </p>
            <p>
              Capacidades:{' '}
              {current?.capabilities?.join(', ') || 'Sin consultar'}. Sin
              reproducción autorizada: las publicaciones son información del
              catálogo.
            </p>
            <p>
              {current?.availability.lastError
                ? 'Último error: ' + current.availability.lastError
                : ''}{' '}
              {current?.availability.retryAfterSeconds
                ? 'Reintenta dentro de ' +
                  current.availability.retryAfterSeconds +
                  ' segundos.'
                : ''}
            </p>
            <button
              disabled={busy}
              onClick={() =>
                void catalog<ExternalProviderSummary[]>('providers')
                  .then(setProviders)
                  .catch(() =>
                    setMessage('No se pudo consultar el estado de fuentes'),
                  )
              }
            >
              Actualizar estado de fuentes
            </button>
            {available
              .filter((item) => !item.settings.enabled)
              .map((item) => (
                <p key={item.id}>
                  {item.name}: {item.settings.reason ?? 'Fuente no disponible'}
                </p>
              ))}
          </details>
          <form
            className="catalog-search"
            key={kind + provider}
            onSubmit={submit}
            aria-label="Buscar catálogo externo"
          >
            <label>
              Título o título alternativo{' '}
              <input
                name="q"
                maxLength={120}
                placeholder={kind === 'anime' ? 'Cowboy Bebop' : 'Blue Period'}
              />
            </label>{' '}
            <label>
              Género{' '}
              <input
                name="genre"
                list="external-genres"
                placeholder={
                  provider === 'mangadex'
                    ? 'UUID de etiqueta'
                    : 'ID o slug de género'
                }
              />
            </label>
            <datalist id="external-genres">
              {genres.map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.name}
                </option>
              ))}
            </datalist>{' '}
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadGenres()}
            >
              Cargar géneros
            </button>{' '}
            {kind === 'anime' && (
              <>
                <label>
                  Año <input name="year" type="number" min={1900} max={2100} />
                </label>{' '}
                <label>
                  Temporada{' '}
                  <select name="season">
                    <option value="">Todas</option>
                    <option value="winter">Invierno</option>
                    <option value="spring">Primavera</option>
                    <option value="summer">Verano</option>
                    <option value="fall">Otoño</option>
                  </select>
                </label>{' '}
              </>
            )}
            <label>
              Estado{' '}
              <select name="status">
                <option value="">Todos</option>
                <option value="announced" disabled={provider === 'mangadex'}>
                  Anunciado
                </option>
                <option value="releasing">En publicación</option>
                <option value="finished">Finalizado</option>
                <option value="hiatus" disabled={provider === 'kitsu'}>
                  En pausa
                </option>
                <option value="cancelled" disabled={provider === 'kitsu'}>
                  Cancelado
                </option>
              </select>
            </label>{' '}
            <label>
              Orden{' '}
              <select name="sort">
                <option value="relevance">Relevancia</option>
                <option value="title">
                  Título{provider === 'kitsu' ? ' (página actual)' : ''}
                </option>
                <option value="year">Año</option>
                <option value="popular">Popularidad</option>
                <option value="recent">Recientes</option>
                <option value="updated" disabled={provider === 'jikan'}>
                  Actualización
                </option>
              </select>
            </label>{' '}
            <button disabled={busy || !current?.settings.enabled}>
              Buscar
            </button>{' '}
            <button
              type="button"
              disabled={busy}
              onClick={(event) => {
                const form = event.currentTarget.form;
                if (form) configureSearch(form, true);
              }}
            >
              Buscar con alternativas
            </button>
          </form>
        </>
      )}
      {kind === 'manga' && !selected && <ContinueReading />}
      {!selected && !results && (
        <p>
          Elige Populares o Recientes para explorar el catálogo, o escribe un
          título en el buscador.
        </p>
      )}
      <p role="status" aria-live="polite">
        {busy ? 'Consultando fuente…' : message}
      </p>
      {results && !selected && (
        <div aria-label="Resultados externos">
          <h3>{listing}</h3>
          <p>
            {results.total === null
              ? 'Total no proporcionado'
              : `${results.total} coincidencias en origen`}{' '}
            · Página {results.page}
          </p>
          {results.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
          {!results.items.length && <p>Sin resultados para esta consulta.</p>}
          <ul className="catalog-grid">
            {results.items.map((title) => (
              <li
                className="catalog-card"
                key={title.source.provider + title.source.externalId}
              >
                <Cover title={title} />{' '}
                <button disabled={busy} onClick={() => void open(title)}>
                  {title.title}
                </button>{' '}
                · {title.year ?? 'Año desconocido'} · {title.source.provider}
                {title.duplicateOf
                  ? ' · Asociación verificada con ' + title.duplicateOf
                  : ''}
              </li>
            ))}
          </ul>
          <button
            disabled={busy || results.page <= 1}
            onClick={() => void search(results.page - 1)}
          >
            Resultados anteriores
          </button>{' '}
          <button
            disabled={busy || !results.hasNextPage}
            onClick={() => void search(results.page + 1)}
          >
            Más resultados
          </button>
        </div>
      )}
      {selected && (
        <article className="title-detail" aria-label="Ficha externa">
          <h3>{selected.title}</h3>
          {selected.kind === 'anime' &&
            selected.source.provider === 'kitsu' && (
              <button
                disabled={busy}
                onClick={() => {
                  void window.struchkaiAuth
                    ?.run('bot-follow', selected.source.externalId)
                    .then((reply) =>
                      setMessage(
                        reply.error ??
                          (reply.data
                            ? 'Seguimiento activado. Consulta el panel Bot de episodios.'
                            : 'Inicia sesión para activar el seguimiento.'),
                      ),
                    );
                }}
              >
                Seguir episodios con el bot
              </button>
            )}
          <Cover title={selected} />
          <p>{selected.synopsis ?? 'La fuente no proporciona sinopsis.'}</p>
          <p>
            Títulos alternativos:{' '}
            {selected.alternativeTitles.join(' · ') || 'No proporcionados'}
          </p>
          <p>
            Géneros:{' '}
            {selected.genres.map((value) => value.name).join(', ') ||
              'No proporcionados'}
          </p>
          <p>
            Año: {selected.year ?? 'Desconocido'} · Temporada:{' '}
            {selected.season ?? 'No proporcionada'} · Estado: {selected.status}
          </p>
          <p>
            Episodios totales: {selected.episodeCount ?? 'No proporcionados'} ·
            Capítulos totales: {selected.chapterCount ?? 'No proporcionados'} ·
            Idiomas informados:{' '}
            {selected.languages.join(', ') || 'No proporcionados'}
          </p>
          <p>
            Origen: {selected.source.provider} · ID externo:{' '}
            {selected.source.externalId} · ID local: {selected.id} · Consultado:{' '}
            {selected.source.fetchedAt} · Actualización en origen:{' '}
            {selected.updatedAt ?? 'No proporcionada'}
          </p>
          {selected.license && (
            <p>
              {selected.license.attribution} ·{' '}
              <a
                href={selected.source.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                Fuente
              </a>{' '}
              ·{' '}
              <a
                href={selected.license.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                Licencia de datos
              </a>
            </p>
          )}
          {selected.source.provider === 'mangaupdates' && (
            <p>
              Datos MangaUpdates ·{' '}
              <a
                href={selected.source.url}
                target="_blank"
                rel="noreferrer noopener"
              >
                Fuente MangaUpdates
              </a>
            </p>
          )}
          {selected.cache?.stale && (
            <p>
              La fuente está caída o los datos vencieron: ficha recuperada de la
              caché caducada.
            </p>
          )}
          {!!selected.relations.length && (
            <ul aria-label="Obras relacionadas">
              {selected.relations.map((relation, index) => (
                <li key={relation.externalId + index}>
                  {relation.type}: {relation.title ?? relation.externalId} (
                  {relation.provider})
                </li>
              ))}
            </ul>
          )}
          <button disabled={busy} onClick={() => void open(selected, true)}>
            Actualizar ficha y publicaciones
          </button>
          {kind === 'anime' && (
            <label className="playback-source">
              Fuente de reproducción{' '}
              <select disabled>
                <option>
                  Sin servidores remotos disponibles en este proveedor
                </option>
              </select>
            </label>
          )}
          <h4>
            {kind === 'anime' ? 'Episodios informados' : 'Capítulos informados'}
          </h4>
          {kind === 'manga' && (
            <label>
              Idioma de capítulos{' '}
              <select
                aria-label="Idioma de capítulos"
                value={language}
                onChange={(event) => {
                  setLanguage(event.target.value);
                  setReleases(null);
                }}
              >
                <option value="es">Español</option>
                <option value="es-la">Español latinoamericano</option>
                <option value="en">Inglés</option>
              </select>
              <button disabled={busy} onClick={() => void releasePage(1)}>
                Consultar capítulos
              </button>
            </label>
          )}
          {releases && (
            <>
              <p>
                Página {releases.page} ·{' '}
                {releases.total ?? 'Total no proporcionado'} ·{' '}
                {kind === 'anime'
                  ? 'La publicación no garantiza una fuente de vídeo.'
                  : 'Lectura según disponibilidad del capítulo en MangaDex.'}
              </p>
              {releases.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
              <ol className="release-list">
                {[...releases.items]
                  .sort(
                    (a, b) =>
                      (a.season ?? 1) - (b.season ?? 1) ||
                      (a.number ?? Infinity) - (b.number ?? Infinity),
                  )
                  .map((item) => (
                    <li key={item.id}>
                      {item.season !== undefined ? `T${item.season} · ` : ''}
                      {item.number ?? 'Sin número'} ·{' '}
                      {item.title ?? 'Sin título'} · {item.availability} ·{' '}
                      {item.language ?? 'Idioma no informado'} ·{' '}
                      {item.publishedAt ?? 'Sin fecha'}
                      <button
                        onClick={() =>
                          void openRelease(item).catch(() =>
                            setMessage('No se pudo abrir la ventana'),
                          )
                        }
                      >
                        {kind === 'anime'
                          ? 'Abrir con archivo autorizado'
                          : 'Leer capítulo'}
                      </button>
                      {kind === 'anime' && (
                        <button
                          onClick={() =>
                            isDirectProvider(selected.source.provider)
                              ? void openRelease(item, true).catch(() =>
                                  setMessage('No se pudo abrir el reproductor'),
                                )
                              : void catalog<PlaybackOffer>('playback', {
                                  provider: selected.source.provider,
                                  id: item.id,
                                })
                                  .then((offer) =>
                                    setMessage(
                                      offer.reason ??
                                        'Sin fuente de reproducción autorizada para este episodio.',
                                    ),
                                  )
                                  .catch((error) =>
                                    setMessage(
                                      error instanceof Error
                                        ? error.message
                                        : 'No se pudieron consultar las fuentes',
                                    ),
                                  )
                          }
                        >
                          {isDirectProvider(selected.source.provider)
                            ? 'Elegir fuente y reproducir'
                            : 'Consultar fuentes remotas'}
                        </button>
                      )}
                      {item.credits.length
                        ? ' · Créditos: ' + item.credits.join(', ')
                        : ''}
                    </li>
                  ))}
              </ol>
              {!releases.items.length && (
                <p>
                  No hay publicaciones informadas para esta fuente e idioma.
                </p>
              )}
              <button
                disabled={busy || releases.page <= 1}
                onClick={() => void releasePage(releases.page - 1)}
              >
                Publicaciones anteriores
              </button>{' '}
              <button
                disabled={busy || !releases.hasNextPage}
                onClick={() => void releasePage(releases.page + 1)}
              >
                Más publicaciones
              </button>{' '}
              <button
                disabled={busy}
                onClick={() => void releasePage(releases.page, true)}
              >
                Actualizar publicaciones
              </button>
            </>
          )}
        </article>
      )}
    </section>
  );
}
