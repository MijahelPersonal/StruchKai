import {
  ContractError,
  parseId,
  parseMediaKind,
  type MediaKind,
  type Genre,
  type ProviderDescriptor,
} from './index.js';

export interface ExternalProviderSummary extends ProviderDescriptor {
  settings: {
    kinds: readonly MediaKind[];
    requestsPerMinute: number;
    minimumIntervalMs: number;
    cacheTtlSeconds: number;
    baseUrl: string;
    enabled: boolean;
    reason?: string;
    attribution: string;
    filters: readonly string[];
  };
  availability: {
    state: string;
    lastSuccess: string | null;
    lastError: string | null;
    retryAfterSeconds: number;
  };
}

export type PublicationStatus =
  'announced' | 'releasing' | 'finished' | 'hiatus' | 'cancelled' | 'unknown';
export interface ExternalQuery {
  kind: MediaKind;
  q?: string;
  genre?: string;
  year?: number;
  season?: 'winter' | 'spring' | 'summer' | 'fall';
  status?: PublicationStatus;
  sort: 'relevance' | 'title' | 'year' | 'updated' | 'popular' | 'recent';
  language?: string;
  page: number;
  limit: number;
}
export interface Provenance {
  provider: string;
  externalId: string;
  url: string;
  fetchedAt: string;
}
export interface ExternalTitle {
  complete?: boolean;
  license?: { url: string; attribution: string };
  id: string;
  kind: MediaKind;
  title: string;
  alternativeTitles: string[];
  synopsis: string | null;
  genres: Genre[];
  coverUrl: string | null;
  year: number | null;
  season: ExternalQuery['season'] | null;
  status: PublicationStatus;
  episodeCount: number | null;
  chapterCount: number | null;
  languages: string[];
  updatedAt: string | null;
  externalIds: {
    mal?: string;
    kitsu?: string;
    anilist?: string;
    mangadex?: string;
    mangaupdates?: string;
    tvmaze?: string;
    imdb?: string;
  };
  relations: Array<{
    type: string;
    title: string | null;
    provider: string;
    externalId: string;
    kind: MediaKind | null;
  }>;
  source: Provenance;
  cache?: { stale: boolean; expiresAt: string };
  duplicateOf?: string;
}
export interface ExternalRelease {
  season?: number;
  license?: { url: string; attribution: string };
  id: string;
  mediaId: string;
  number: number | null;
  volume: string | null;
  title: string | null;
  language: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  availability: 'announced' | 'published' | 'unknown';
  playback: 'unavailable' | 'unresolved';
  externalUrl: string | null;
  credits: string[];
  source: Provenance;
}
export interface ExternalPage<T> {
  items: T[];
  page: number;
  limit: number;
  total: number | null;
  hasNextPage: boolean;
  warnings: string[];
}
export interface PlaybackOffer {
  provider: string;
  episodeId: string;
  language: string | null;
  format: 'hls' | 'dash' | 'mp4' | 'unknown';
  availability: 'available' | 'unavailable' | 'region_restricted' | 'unknown';
  access: 'free' | 'subscription' | 'purchase' | 'unavailable';
  mode: 'external' | 'embed' | 'direct' | null;
  url: string | null;
  authorization: 'provider_granted' | 'not_granted';
  reason?: string;
}
export function parseExternalQuery(
  input: unknown,
  kindValue: unknown,
): ExternalQuery {
  const kind = parseMediaKind(kindValue);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Consulta inválida');
  const value = input as Record<string, unknown>;
  const allowed = [
    'q',
    'genre',
    'year',
    'season',
    'status',
    'sort',
    'language',
    'page',
    'limit',
  ];
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new ContractError('INVALID_PARAMETERS', 'Filtro no admitido');
  const integer = (key: string, fallback: number, max: number) => {
    const raw = value[key];
    if (raw === undefined) return fallback;
    if (
      typeof raw !== 'string' ||
      !/^[1-9][0-9]*$/.test(raw) ||
      Number(raw) > max
    )
      throw new ContractError(
        key === 'page' || key === 'limit'
          ? 'INVALID_PAGINATION'
          : 'INVALID_PARAMETERS',
        key + ' inválido',
      );
    return Number(raw);
  };
  const text = (key: string, max: number) => {
    const raw = value[key];
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > max)
      throw new ContractError('INVALID_PARAMETERS', key + ' inválido');
    return raw.trim();
  };
  const choice = <T extends string>(
    key: string,
    options: readonly T[],
  ): T | undefined => {
    const raw = text(key, 40);
    if (raw === undefined) return undefined;
    if (!options.includes(raw as T))
      throw new ContractError('INVALID_PARAMETERS', key + ' inválido');
    return raw as T;
  };
  const year = value.year === undefined ? undefined : integer('year', 0, 2100);
  if (year !== undefined && year < 1900)
    throw new ContractError('INVALID_PARAMETERS', 'Año inválido');
  return {
    kind,
    q: text('q', 120),
    genre: text('genre', 80),
    year,
    season: choice('season', ['winter', 'spring', 'summer', 'fall']),
    status: choice('status', [
      'announced',
      'releasing',
      'finished',
      'hiatus',
      'cancelled',
      'unknown',
    ]),
    sort:
      choice('sort', [
        'relevance',
        'title',
        'year',
        'updated',
        'popular',
        'recent',
      ]) ?? 'relevance',
    language: choice('language', ['es', 'es-la', 'en', 'ja']),
    page: integer('page', 1, 400),
    limit: integer('limit', 20, 25),
  };
}
export function parseExternalId(provider: string, value: unknown): string {
  const id = parseId(value);
  if (
    provider === 'mangadex'
      ? !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
      : provider === 'mangaupdates'
        ? !/^[1-9][0-9]{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))
        : !/^[1-9][0-9]{0,9}$/.test(id)
  )
    throw new ContractError(
      'INVALID_PARAMETERS',
      'Identificador externo inválido',
    );
  return id;
}
export type CatalogAction =
  | 'federatedSearch'
  | 'playback'
  | 'providers'
  | 'availability'
  | 'genres'
  | 'search'
  | 'detail'
  | 'refresh'
  | 'releases'
  | 'refreshReleases'
  | 'cover';
export interface CatalogInput {
  provider?: string;
  kind?: MediaKind;
  id?: string;
  query?: Record<string, string>;
}
export function catalogRequest(action: unknown, input: unknown = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError(
      'INVALID_PARAMETERS',
      'Solicitud de catálogo inválida',
    );
  const values = input as Record<string, unknown>;
  if (
    Object.keys(values).some(
      (key) => !['provider', 'kind', 'id', 'query'].includes(key),
    )
  )
    throw new ContractError('INVALID_PARAMETERS', 'Campo no admitido');
  if (action === 'providers')
    return { path: '/v1/external/providers', method: 'GET', image: false };
  if (action === 'federatedSearch') {
    const kind = parseMediaKind(values.kind);
    if (
      !values.query ||
      typeof values.query !== 'object' ||
      Array.isArray(values.query)
    )
      throw new ContractError('INVALID_PARAMETERS', 'Consulta inválida');
    const {
      providers,
      mode = 'fallback',
      ...query
    } = values.query as Record<string, unknown>;
    parseExternalQuery(query, kind);
    if (mode !== 'all' && mode !== 'fallback')
      throw new ContractError('INVALID_PARAMETERS', 'Modo inválido');
    if (
      providers !== undefined &&
      (typeof providers !== 'string' ||
        providers.length > 200 ||
        !providers.split(',').every((id) => {
          parseId(id);
          return true;
        }))
    )
      throw new ContractError('INVALID_PARAMETERS', 'Proveedores inválidos');
    const params = new URLSearchParams({
      ...(query as Record<string, string>),
      mode,
      ...(typeof providers === 'string' ? { providers } : {}),
    });
    return {
      path: `/v1/external/search/${kind}?${params}`,
      method: 'GET',
      image: false,
    };
  }
  const provider = parseId(values.provider);
  if (action === 'availability')
    return {
      path: `/v1/external/providers/${provider}/availability`,
      method: 'GET',
      image: false,
    };
  if (action === 'playback')
    return {
      path: `/v1/external/${provider}/playback/${parseId(values.id)}`,
      method: 'GET',
      image: false,
    };
  const kind = parseMediaKind(values.kind);
  if (action === 'genres')
    return {
      path: `/v1/external/${provider}/${kind}/genres`,
      method: 'GET',
      image: false,
    };
  if (action === 'search') {
    const query = parseExternalQuery(values.query ?? {}, kind),
      params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (key !== 'kind' && value !== undefined) params.set(key, String(value));
    return {
      path: `/v1/external/${provider}/${kind}/search?${params}`,
      method: 'GET',
      image: false,
    };
  }
  const id = parseExternalId(provider, values.id),
    path = `/v1/external/${provider}/${kind}/${id}`;
  if (action === 'detail') return { path, method: 'GET', image: false };
  if (action === 'refresh')
    return { path: path + '/refresh', method: 'POST', image: false };
  if (action === 'cover')
    return { path: path + '/cover', method: 'GET', image: true };
  if (action === 'releases' || action === 'refreshReleases') {
    const query = parseExternalQuery(values.query ?? {}, kind),
      params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (key !== 'kind' && value !== undefined) params.set(key, String(value));
    return {
      path:
        path +
        '/releases' +
        (action === 'refreshReleases' ? '/refresh' : '') +
        '?' +
        params,
      method: action === 'refreshReleases' ? 'POST' : 'GET',
      image: false,
    };
  }
  throw new ContractError(
    'INVALID_PARAMETERS',
    'Operación de catálogo desconocida',
  );
}

export function isProviderAttributionUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      u.hostname === 'www.animenewsnetwork.com'
    ) {
      return (
        (u.pathname === '/encyclopedia/api.php' && !u.search) ||
        (/^\/encyclopedia\/(anime|manga)\.php$/.test(u.pathname) &&
          /^\?id=[1-9][0-9]{0,9}$/.test(u.search))
      );
    }
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      u.search ||
      u.hash
    )
      return false;
    return (
      (u.hostname === 'www.tvmaze.com' &&
        /^\/shows\/[1-9][0-9]*(?:\/[a-z0-9-]+)?$/.test(u.pathname)) ||
      (u.hostname === 'www.mangaupdates.com' &&
        /^\/series\/[a-z0-9]+(?:\/[a-z0-9-]+)?$/.test(u.pathname)) ||
      (u.hostname === 'morevnaproject.org' &&
        /^\/anime\/(?:episode-[1-9][0-9]{0,3}\/)?$/.test(u.pathname)) ||
      (u.hostname === 'creativecommons.org' &&
        /^\/licenses\/by-sa\/(?:3\.0|4\.0)\/$/.test(u.pathname))
    );
  } catch {
    return false;
  }
}

export interface FederatedPage extends ExternalPage<ExternalTitle> {
  mode: 'all' | 'fallback';
  sources: Array<{
    provider: string;
    state: 'ok' | 'empty' | 'failed' | 'disabled' | 'unsupported';
    code?: string;
  }>;
}
