import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  parseExternalId,
  type ExternalTitle,
  type ExternalQuery,
  type ExternalPage,
  type MediaKind,
} from '@struchkai/contracts';
import { object, string, type RemoteAdapter } from './adapters.js';
import { ProviderTransport, ProviderError, type Wire } from './transport.js';
import type { ProviderContext } from './index.js';
const many = (v: unknown): unknown[] =>
  v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
const content = (v: unknown) => string(v) ?? string(object(v)['#text']);
const terms = {
  url: 'https://www.animenewsnetwork.com/encyclopedia/api.php',
  attribution: 'Datos Anime News Network; normalización StruchKai',
};
export function parseANN(
  xml: unknown,
  kind: MediaKind,
): Record<string, unknown>[] {
  if (
    typeof xml !== 'string' ||
    Buffer.byteLength(xml) > 4 * 1024 * 1024 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new ProviderError('invalid_response');
  const parser = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
    parseTagValue: false,
    parseAttributeValue: false,
  });
  const root = object(parser.parse(xml) as unknown);
  if (
    !Object.hasOwn(root, 'ann') ||
    (root.ann !== '' && typeof root.ann !== 'object')
  )
    throw new ProviderError('invalid_response');
  return many(object(root.ann)[kind]).map(object);
}
export function normalizeANN(value: unknown, kind: MediaKind): ExternalTitle {
  const v = object(value),
    id = String(v['@_id']);
  try {
    parseExternalId('ann', id);
  } catch {
    throw new ProviderError('invalid_response');
  }
  const title = string(v['@_name']);
  if (!title) throw new ProviderError('invalid_response');
  const info = many(v.info).map(object),
    field = (type: string) => info.find((i) => i['@_type'] === type);
  const genre = info
    .filter((i) => i['@_type'] === 'Genres')
    .flatMap((i) => (content(i) ? [content(i)!] : []));
  const count = content(field('Number of episodes'));
  return {
    id: `ann-${kind}-${id}`,
    kind,
    title,
    alternativeTitles: info
      .filter((i) => i['@_type'] === 'Alternative title')
      .flatMap((i) => (content(i) ? [content(i)!] : [])),
    synopsis: content(field('Plot Summary'))?.slice(0, 30000) ?? null,
    genres: genre.map((name) => ({
      id: name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
      name,
    })),
    coverUrl: null,
    year: null,
    season: null,
    status: 'unknown',
    episodeCount: count && /^[0-9]+$/.test(count) ? Number(count) : null,
    chapterCount: null,
    languages: [],
    updatedAt: null,
    externalIds: {},
    relations: [],
    license: terms,
    source: {
      provider: 'ann',
      externalId: id,
      url: `https://www.animenewsnetwork.com/encyclopedia/${kind}.php?id=${id}`,
      fetchedAt: new Date().toISOString(),
    },
  };
}
export function createANNProvider(
  options: { wire?: Wire; minimumIntervalMs?: number; timeoutMs?: number } = {},
): RemoteAdapter {
  const transport = new ProviderTransport(
    options.minimumIntervalMs ?? 2100,
    25,
    options.wire,
    options.timeoutMs,
  );
  const records = async (kind: MediaKind, id: string, c: ProviderContext) => {
    const url = new URL(
      'https://cdn.animenewsnetwork.com/encyclopedia/api.xml',
    );
    url.searchParams.set(kind, id);
    const reply = object(
      await transport.json(url.href, c.signal, undefined, 604800, c.refresh),
    );
    return parseANN(reply.xml, kind);
  };
  const detail = async (kind: MediaKind, id: string, c: ProviderContext) => {
    parseExternalId('ann', id);
    const all = await records(kind, id, c);
    const record = all.find((v) => v['@_id'] === id);
    if (!record) throw new ProviderError('not_found');
    return normalizeANN(record, kind);
  };
  const search = async (
    q: ExternalQuery,
    c: ProviderContext,
  ): Promise<ExternalPage<ExternalTitle>> => {
    if (
      !q.q ||
      q.genre ||
      q.year ||
      q.season ||
      q.status ||
      q.language ||
      !['relevance', 'title'].includes(q.sort)
    )
      throw new ProviderError('invalid_query');
    const all = (await records(q.kind, '~' + q.q, c)).map((v) =>
      normalizeANN(v, q.kind),
    );
    if (q.sort === 'title') all.sort((a, b) => a.title.localeCompare(b.title));
    const offset = (q.page - 1) * q.limit;
    return {
      items: all.slice(offset, offset + q.limit),
      page: q.page,
      limit: q.limit,
      total: all.length,
      hasNextPage: offset + q.limit < all.length,
      warnings: [
        'Anime News Network: coincidencias del título principal entregadas por la API, no búsqueda exhaustiva de alias. No se solicitan volcados del catálogo.',
      ],
    };
  };
  const episodes = async (id: string, c: ProviderContext) => {
    parseExternalId('ann', id);
    const all = await records('anime', id, c),
      v = all.find((v) => v['@_id'] === id);
    if (!v) throw new ProviderError('not_found');
    return many(v.episode)
      .map(object)
      .flatMap((e) => {
        const number = string(e['@_num']);
        if (!number || !/^\d+(\.\d+)?$/.test(number)) return [];
        const titles = many(e.title).map((t) => ({
          text: content(t),
          language: string(object(t)['@_lang']),
        }));
        const title = titles.find((t) => t.language === 'EN') ?? titles[0];
        const externalId = id + '-' + number.replace('.', '-');
        return [
          {
            id: 'ann-episode-' + externalId,
            mediaId: 'ann-anime-' + id,
            number: Number(number),
            volume: null,
            title: title?.text ?? null,
            language: null,
            publishedAt: null,
            updatedAt: null,
            availability: 'unknown' as const,
            playback: 'unavailable' as const,
            externalUrl: `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${id}`,
            credits: ['Anime News Network'],
            license: terms,
            source: {
              provider: 'ann',
              externalId,
              url: `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${id}`,
              fetchedAt: new Date().toISOString(),
            },
          },
        ];
      });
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
      id: 'ann',
      name: 'Anime News Network',
      version: '1.0.0',
      capabilities: ['metadata', 'episode_availability'],
      languages: [],
      status: 'unavailable',
      usagePolicy: {
        simulation: false,
        termsUrl: terms.url,
        allowsCaching: true,
        allowsPolling: false,
        allowsPlayback: false,
        allowsRedistribution: false,
      },
    },
    settings: {
      kinds: ['anime', 'manga'],
      requestsPerMinute: 25,
      minimumIntervalMs: transport.minimumIntervalMs,
      cacheTtlSeconds: 604800,
      baseUrl: 'https://cdn.animenewsnetwork.com/encyclopedia',
      enabled: true,
      attribution: terms.attribution,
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
            { kind: 'anime', q, page: 1, limit: 20, sort: 'relevance' },
            c,
          )
        ).items.map(legacy),
      getTitle: async (id, c) => {
        const m = /^ann-(anime|manga)-([0-9]+)$/.exec(id);
        return m ? legacy(await detail(m[1] as MediaKind, m[2], c)) : null;
      },
    },
    episode_availability: {
      episodesPage: async (id, q, c) => {
        if (q.kind !== 'anime') throw new ProviderError('invalid_query');
        const all = await episodes(id, c),
          offset = (q.page - 1) * q.limit;
        return {
          items: all.slice(offset, offset + q.limit),
          page: q.page,
          limit: q.limit,
          total: all.length,
          hasNextPage: offset + q.limit < all.length,
          warnings: [
            'Listado de títulos de episodios; no acredita emisión, disponibilidad regional ni reproducción.',
          ],
        };
      },
      listEpisodes: async (id, c) =>
        (await episodes(id.replace(/^ann-anime-/, ''), c)).map((e) => ({
          id: e.id,
          animeId: e.mediaId,
          number: e.number,
          title: e.title ?? '',
        })),
    },
  };
}
