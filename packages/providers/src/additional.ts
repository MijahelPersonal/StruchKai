import {
  parseExternalId,
  type ExternalTitle,
  type ExternalRelease,
  type ExternalPage,
  type ExternalQuery,
  type MediaKind,
} from '@struchkai/contracts';
import type { ProviderContext } from './index.js';
import {
  object,
  list,
  string,
  imageUrl,
  type RemoteAdapter,
} from './adapters.js';
import { ProviderError, ProviderTransport, type Wire } from './transport.js';

const tvLicense = {
  url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  attribution: 'TVmaze — CC BY-SA; normalización de StruchKai',
};
const text = (v: unknown) =>
  string(v)
    ?.replace(/<[^>]*>/g, '')
    .slice(0, 30000) ?? null;
const date = (v: unknown) =>
  typeof v === 'string' && Number.isFinite(Date.parse(v))
    ? new Date(v).toISOString()
    : null;
const integer = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const genre = (name: string) => ({
  id: name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, ''),
  name,
});
function blank(
  provider: string,
  id: string,
  kind: MediaKind,
  url: string,
): ExternalTitle {
  try {
    parseExternalId(provider, id);
  } catch {
    throw new ProviderError('invalid_response');
  }
  return {
    id: `${provider}-${kind}-${id}`,
    kind,
    title: '',
    alternativeTitles: [],
    synopsis: null,
    genres: [],
    coverUrl: null,
    year: null,
    season: null,
    status: 'unknown',
    episodeCount: null,
    chapterCount: null,
    languages: [],
    updatedAt: null,
    externalIds: {},
    relations: [],
    source: {
      provider,
      externalId: id,
      url,
      fetchedAt: new Date().toISOString(),
    },
  };
}
export function isTVMazeAnime(value: unknown) {
  const v = object(value);
  return v.type === 'Animation' && list(v.genres).includes('Anime');
}
export function normalizeTVMaze(value: unknown): ExternalTitle {
  const v = object(value);
  if (!isTVMazeAnime(v) || !integer(v.id) || !string(v.name))
    throw new ProviderError('invalid_response');
  const id = String(v.id),
    t = blank('tvmaze', id, 'anime', `https://www.tvmaze.com/shows/${id}`);
  t.title = String(v.name);
  t.synopsis = text(v.summary);
  t.genres = list(v.genres).flatMap((g) =>
    string(g) ? [genre(String(g))] : [],
  );
  t.coverUrl = imageUrl(object(v.image).medium);
  const started = date(v.premiered);
  t.year = started ? Number(started.slice(0, 4)) : null;
  t.status =
    v.status === 'Ended'
      ? 'finished'
      : v.status === 'Running'
        ? 'releasing'
        : v.status === 'To Be Determined'
          ? 'announced'
          : 'unknown';
  t.updatedAt =
    typeof v.updated === 'number'
      ? date(new Date(v.updated * 1000).toISOString())
      : null;
  t.externalIds.tvmaze = id;
  const imdb = string(object(v.externals).imdb);
  if (imdb && /^tt[0-9]{7,12}$/.test(imdb)) t.externalIds.imdb = imdb;
  t.license = tvLicense;
  return t;
}
export function normalizeMangaUpdates(value: unknown): ExternalTitle {
  const v = object(value),
    id = String(v.series_id);
  if (!integer(v.series_id) || !string(v.title))
    throw new ProviderError('invalid_response');
  const t = blank(
    'mangaupdates',
    id,
    'manga',
    `https://www.mangaupdates.com/series/${Number(id).toString(36)}`,
  );
  // Use only the platform's own page URL, never arbitrary links from descriptions.
  const page = string(v.url);
  if (page) {
    try {
      const u = new URL(page);
      if (
        u.origin === 'https://www.mangaupdates.com' &&
        u.pathname.startsWith('/series/') &&
        !u.username &&
        !u.password
      )
        t.source.url = u.href;
    } catch {
      /* Keep the stable platform link. */
    }
  }
  t.title = String(v.title);
  t.alternativeTitles = list(v.associated).flatMap((a) =>
    string(object(a).title) ? [String(object(a).title)] : [],
  );
  t.synopsis = text(v.description);
  t.coverUrl = imageUrl(object(object(v.image).url).thumb);
  t.genres = list(v.genres).flatMap((g) =>
    string(object(g).genre) ? [genre(String(object(g).genre))] : [],
  );
  t.year =
    typeof v.year === 'string' && /^(19|20)\d{2}$/.test(v.year)
      ? Number(v.year)
      : null;
  t.updatedAt = date(object(v.last_updated).as_rfc3339);
  t.externalIds.mangaupdates = id;
  return t;
}
export function createAdditionalProvider(
  provider: 'tvmaze' | 'mangaupdates',
  options: { wire?: Wire; minimumIntervalMs?: number; timeoutMs?: number } = {},
): RemoteAdapter {
  const tv = provider === 'tvmaze',
    transport = new ProviderTransport(
      options.minimumIntervalMs ?? 1100,
      30,
      options.wire,
      options.timeoutMs,
    );
  const base = tv
    ? 'https://api.tvmaze.com'
    : 'https://api.mangaupdates.com/v1';
  const call = (path: string, context: ProviderContext, body?: unknown) =>
    transport.json(base + path, context.signal, body, 3600, context.refresh);
  const check = (kind: MediaKind) => {
    if (kind !== (tv ? 'anime' : 'manga'))
      throw new ProviderError('invalid_query');
  };
  const search = async (
    q: ExternalQuery,
    c: ProviderContext,
  ): Promise<ExternalPage<ExternalTitle>> => {
    check(q.kind);
    if (
      q.genre ||
      q.year ||
      q.season ||
      q.status ||
      q.language ||
      !['relevance', 'title'].includes(q.sort) ||
      !q.q
    )
      throw new ProviderError('invalid_query');
    if (tv) {
      const result = await call(
        '/search/shows?q=' + encodeURIComponent(q.q),
        c,
      );
      if (!Array.isArray(result)) throw new ProviderError('invalid_response');
      const all = result
        .map((r) => object(r).show)
        .filter(isTVMazeAnime)
        .map(normalizeTVMaze);
      if (q.sort === 'title')
        all.sort((a, b) => a.title.localeCompare(b.title));
      const offset = (q.page - 1) * q.limit;
      return {
        items: all.slice(offset, offset + q.limit),
        page: q.page,
        limit: q.limit,
        total: all.length,
        hasNextPage: offset + q.limit < all.length,
        warnings: [
          'TVmaze devuelve coincidencias de búsqueda; solo se conservan obras etiquetadas Animation y Anime. Datos TVmaze CC BY-SA.',
        ],
      };
    }
    // The live API currently uses pages of 25 even when perpage is smaller.
    // Slice a stable 25-item window and fetch at most two source pages.
    const start = (q.page - 1) * q.limit,
      end = start + q.limit,
      first = Math.floor(start / 25) + 1,
      last = Math.floor((end - 1) / 25) + 1;
    let total: number | null = null;
    const items: ExternalTitle[] = [];
    for (let page = first; page <= last; page++) {
      if (total !== null && (page - 1) * 25 >= total) break;
      const v = object(
        await call('/series/search', c, {
          search: q.q,
          stype: 'title',
          page,
          perpage: 25,
          ...(q.sort === 'title' ? { orderby: 'title' } : {}),
        }),
      );
      if (
        !Array.isArray(v.results) ||
        integer(v.total_hits) === null ||
        v.page !== page ||
        v.per_page !== 25
      )
        throw new ProviderError('invalid_response');
      total = Number(v.total_hits);
      const records = list(v.results);
      if (records.length > 25) throw new ProviderError('invalid_response');
      for (let i = 0; i < records.length; i++) {
        const absolute = (page - 1) * 25 + i;
        if (absolute >= start && absolute < end)
          items.push(normalizeMangaUpdates(object(records[i]).record));
      }
    }
    return {
      items,
      page: q.page,
      limit: q.limit,
      total: total ?? 0,
      hasNextPage: total !== null && end < total,
      warnings: [
        'Datos MangaUpdates. La búsqueda puede incluir títulos alternativos; este proveedor no entrega páginas de lectura.',
      ],
    };
  };
  const detail = async (kind: MediaKind, id: string, c: ProviderContext) => {
    check(kind);
    parseExternalId(provider, id);
    const v = await call(tv ? '/shows/' + id : '/series/' + id, c);
    if (tv && !isTVMazeAnime(v)) throw new ProviderError('not_found');
    return tv ? normalizeTVMaze(v) : normalizeMangaUpdates(v);
  };
  const releases = async (
    id: string,
    q: ExternalQuery,
    c: ProviderContext,
  ): Promise<ExternalPage<ExternalRelease>> => {
    check(q.kind);
    parseExternalId(provider, id);
    await detail(q.kind, id, c);
    const raw = await call('/shows/' + id + '/episodes', c);
    if (!Array.isArray(raw)) throw new ProviderError('invalid_response');
    const all = raw
      .filter((v) => integer(object(v).number) !== null)
      .map((value) => {
        const v = object(value),
          release = String(v.id);
        parseExternalId('tvmaze', release);
        if (
          integer(v.id) === null ||
          integer(v.season) === null ||
          !string(v.name)
        )
          throw new ProviderError('invalid_response');
        const publishedAt = date(v.airstamp);
        return {
          id: 'tvmaze-episode-' + release,
          mediaId: 'tvmaze-anime-' + id,
          number: integer(v.number),
          season: Number(v.season),
          volume: null,
          title: String(v.name),
          language: null,
          publishedAt,
          updatedAt: null,
          availability:
            publishedAt && Date.parse(publishedAt) <= Date.now()
              ? ('published' as const)
              : ('announced' as const),
          playback: 'unavailable' as const,
          externalUrl: `https://www.tvmaze.com/episodes/${release}`,
          credits: ['TVmaze (CC BY-SA)'],
          license: tvLicense,
          source: {
            provider: 'tvmaze',
            externalId: release,
            url: `https://www.tvmaze.com/episodes/${release}`,
            fetchedAt: new Date().toISOString(),
          },
        };
      });
    const offset = (q.page - 1) * q.limit;
    return {
      items: all.slice(offset, offset + q.limit),
      page: q.page,
      limit: q.limit,
      total: all.length,
      hasNextPage: offset + q.limit < all.length,
      warnings: [
        'TVmaze enumera emisiones; no proporciona streams. Temporada y número se conservan, sin inferir numeración absoluta; se omiten especiales sin número.',
      ],
    };
  };
  const legacy = (t: ExternalTitle) => ({
    ...t,
    synopsis: t.synopsis ?? '',
    ...(t.kind === 'anime'
      ? { kind: 'anime' as const, episodes: [] }
      : { kind: 'manga' as const, chapters: [] }),
  });
  return {
    transport,
    descriptor: {
      id: provider,
      name: tv ? 'TVmaze (anime)' : 'MangaUpdates',
      version: '1.0.0',
      capabilities: tv ? ['metadata', 'episode_availability'] : ['metadata'],
      languages: [],
      status: 'unavailable',
      usagePolicy: {
        simulation: false,
        termsUrl: tv
          ? 'https://www.tvmaze.com/api#licensing'
          : 'https://api.mangaupdates.com/',
        allowsCaching: true,
        allowsPolling: false,
        allowsPlayback: false,
        allowsRedistribution: tv,
      },
    },
    settings: {
      kinds: [tv ? 'anime' : 'manga'],
      requestsPerMinute: 30,
      minimumIntervalMs: transport.minimumIntervalMs,
      cacheTtlSeconds: 3600,
      baseUrl: base,
      enabled: true,
      attribution: tv
        ? 'TVmaze — CC BY-SA 4.0, datos normalizados'
        : 'Datos MangaUpdates; enlaces y créditos de origen',
      filters: ['q', 'sort'],
    },
    metadata: {
      searchCatalog: search,
      getCatalogTitle: detail,
      listGenres: async () => {
        throw new ProviderError('unsupported');
      },
      search: async (q, c) =>
        (
          await search(
            {
              kind: tv ? 'anime' : 'manga',
              q,
              sort: 'relevance',
              page: 1,
              limit: 20,
            },
            c,
          )
        ).items.map(legacy),
      getTitle: async (id, c) => {
        const m = new RegExp('^' + provider + '-(anime|manga)-([0-9]+)$').exec(
          id,
        );
        return m ? legacy(await detail(m[1] as MediaKind, m[2], c)) : null;
      },
    },
    ...(tv
      ? {
          episode_availability: {
            episodesPage: releases,
            listEpisodes: async () => {
              throw new ProviderError('unsupported');
            },
          },
        }
      : {}),
  };
}
