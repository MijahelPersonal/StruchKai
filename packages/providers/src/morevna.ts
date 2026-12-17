import { createHash } from 'node:crypto';
import {
  isMorevnaLicenseUrl,
  isMorevnaMediaUrl,
  isMorevnaSubtitleUrl,
  type DirectMediaSource,
  type DirectSubtitle,
  type ExternalQuery,
  type ExternalRelease,
  type ExternalTitle,
  type MediaKind,
  type PlaybackOffer,
} from '@struchkai/contracts';
import { list, object, string, type RemoteAdapter } from './adapters.js';
import { ProviderError, ProviderTransport, type Wire } from './transport.js';
import type { ProviderContext } from './index.js';

const publisher = 'https://morevnaproject.org';
const seriesId = '3950';
const archive = 'https://archive.org';
const subtitleLanguages: Record<string, string> = {
  spa: 'es',
  eng: 'en',
  rus: 'ru',
  fra: 'fr',
  deu: 'de',
  kor: 'ko',
  pol: 'pl',
  por: 'pt',
  tha: 'th',
  zho: 'zh',
};

export function createMorevnaProvider(
  options: { wire?: Wire; minimumIntervalMs?: number; timeoutMs?: number } = {},
): RemoteAdapter {
  const transport = new ProviderTransport(
    options.minimumIntervalMs ?? 2100,
    25,
    options.wire,
    options.timeoutMs,
  );
  const json = (url: string, context: ProviderContext) =>
    transport.json(url, context.signal, undefined, 300, context.refresh);
  const title = (): ExternalTitle => ({
    id: 'morevna-anime-' + seriesId,
    kind: 'anime',
    title: 'Morevna',
    alternativeTitles: ['Marya Morevna'],
    synopsis:
      'Anime independiente de ciencia ficción del estudio Morevna Project.',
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
    license: {
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attribution: 'Morevna Project',
    },
    source: {
      provider: 'morevna',
      externalId: seriesId,
      url: publisher + '/anime/',
      fetchedAt: new Date().toISOString(),
    },
  });
  async function episodes(
    context: ProviderContext,
  ): Promise<ExternalRelease[]> {
    const data = await json(
      `${publisher}/wp-json/wp/v2/pages?parent=${seriesId}&per_page=25&_fields=slug,link,title,content,date_gmt`,
      context,
    );
    if (!Array.isArray(data)) throw new ProviderError('invalid_response');
    const releases = data.flatMap((raw) => {
      const page = object(raw);
      const match = /^episode-([1-9]\d{0,3})$/.exec(String(page.slug));
      const content = string(object(page.content).rendered);
      if (
        !match ||
        page.link !== `${publisher}/anime/episode-${match[1]}/` ||
        !content?.includes('creativecommons.org/licenses/by-sa/4.0/')
      )
        return [];
      const number = Number(match[1]);
      const date = string(page.date_gmt);
      return [
        {
          id: `morevna-episode-${number}`,
          mediaId: `morevna-anime-${seriesId}`,
          number,
          season: 1,
          volume: null,
          title:
            string(object(page.title).rendered)?.replace(/<[^>]*>/g, '') ??
            null,
          language: null,
          publishedAt:
            date && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(date)
              ? date + 'Z'
              : null,
          updatedAt: null,
          availability: 'published' as const,
          playback: 'unresolved' as const,
          externalUrl: String(page.link),
          credits: ['Morevna Project'],
          source: {
            provider: 'morevna',
            externalId: match[1],
            url: String(page.link),
            fetchedAt: new Date().toISOString(),
          },
        },
      ];
    });
    return releases.sort((a, b) => a.number - b.number);
  }

  async function subtitles(
    number: string,
    context: ProviderContext,
  ): Promise<DirectSubtitle[]> {
    const path = `morevnaproject-org/subtitles-translation/contents/output/morevna-ep${number}`;
    try {
      const entries = list(
        await json(`https://api.github.com/repos/${path}?ref=master`, context),
      );
      return entries
        .flatMap((raw) => {
          const entry = object(raw);
          const match = /^morevna-ep\d+-([a-z]{3})\.srt$/.exec(
            String(entry.name),
          );
          const language = match && subtitleLanguages[match[1]];
          if (
            !language ||
            !isMorevnaSubtitleUrl(entry.download_url) ||
            !entry.download_url.includes(`/morevna-ep${number}/`) ||
            Number(entry.size) > 262144
          )
            return [];
          return [{ language, url: entry.download_url }];
        })
        .slice(0, 16);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return [];
    }
  }

  async function sources(
    id: string,
    context: ProviderContext,
  ): Promise<DirectMediaSource[]> {
    const number = id.replace(/^morevna-episode-/, '');
    if (
      !/^[1-9]\d{0,3}$/.test(number) ||
      !(await episodes(context)).some(
        (episode) => episode.source.externalId === number,
      )
    )
      return [];
    const itemId = `morevna-ep${number}`;
    const item = object(await json(`${archive}/metadata/${itemId}`, context));
    const metadata = object(item.metadata);
    const licenseUrl = string(metadata.licenseurl)?.replace(/^http:/, 'https:');
    if (
      metadata.identifier !== itemId ||
      string(metadata.creator)?.toLowerCase() !== 'morevna project' ||
      !isMorevnaLicenseUrl(licenseUrl) ||
      !new RegExp(`^/\\d{1,3}/items/${itemId}$`).test(String(item.dir))
    )
      return [];
    const hosts = [
      ...new Set(
        [item.d1, item.d2].filter(
          (host): host is string =>
            typeof host === 'string' &&
            /^(?:dn|ia)\d{5,8}\.us\.archive\.org$/.test(host),
        ),
      ),
    ];
    if (!hosts.length) return [];
    const files = list(item.files)
      .map(object)
      .filter(
        (file) =>
          /^[a-z0-9._-]+\.mp4$/i.test(String(file.name)) &&
          /^h\.264(?: HD)?$/i.test(String(file.format)),
      );
    if (!files.length) return [];
    const tracks = await subtitles(number, context);
    return hosts.flatMap((host, serverIndex) =>
      files.slice(0, 12).flatMap((file) => {
        const url = `https://${host}${item.dir}/${file.name}`;
        if (!isMorevnaMediaUrl(url)) return [];
        const inferredName = `${file.name} ${file.original ?? ''}`;
        const audio = /-(en|ru)(?:[.-]|$)/i.exec(inferredName);
        const height = Number(file.height);
        return [
          {
            id:
              'morevna-' +
              createHash('sha256').update(url).digest('hex').slice(0, 16),
            provider: 'morevna',
            server: `Internet Archive ${serverIndex + 1}`,
            format: 'mp4' as const,
            url,
            language: audio ? audio[1].toLowerCase() : null,
            height:
              Number.isInteger(height) && height > 0 && height <= 4320
                ? height
                : null,
            subtitles: tracks,
            attribution: 'Morevna Project',
            licenseUrl,
          },
        ];
      }),
    );
  }

  const detail = async (kind: MediaKind, id: string) =>
    kind === 'anime' && id === seriesId ? title() : null;
  const search = async (query: ExternalQuery) => {
    if (
      query.kind !== 'anime' ||
      query.genre ||
      query.year ||
      query.season ||
      query.status ||
      query.language ||
      !['relevance', 'title'].includes(query.sort)
    )
      throw new ProviderError('invalid_query');
    const matched =
      !query.q ||
      ['morevna', 'marya morevna'].some((name) =>
        name.includes(query.q!.toLowerCase()),
      );
    return {
      items: matched && query.page === 1 ? [title()] : [],
      page: query.page,
      limit: query.limit,
      total: matched ? 1 : 0,
      hasNextPage: false,
      warnings: [],
    };
  };
  const legacy = () => ({
    ...title(),
    kind: 'anime' as const,
    synopsis: title().synopsis!,
    episodes: [],
  });
  return {
    transport,
    descriptor: {
      id: 'morevna',
      name: 'Morevna Project',
      version: '1.0.0',
      capabilities: ['metadata', 'episode_availability', 'playback'],
      languages: [],
      status: 'unavailable',
      usagePolicy: {
        simulation: false,
        termsUrl: publisher + '/anime/',
        allowsCaching: true,
        allowsPolling: false,
        allowsPlayback: true,
        allowsRedistribution: true,
      },
    },
    settings: {
      kinds: ['anime'],
      requestsPerMinute: 25,
      minimumIntervalMs: transport.minimumIntervalMs,
      cacheTtlSeconds: 300,
      baseUrl: publisher + '/wp-json/wp/v2/pages',
      enabled: true,
      attribution: 'Morevna Project · Creative Commons BY-SA',
      filters: ['q', 'sort'],
    },
    metadata: {
      searchCatalog: search,
      getCatalogTitle: detail,
      listGenres: async () => [],
      search: async (q) =>
        (
          await search({
            kind: 'anime',
            q,
            sort: 'relevance',
            page: 1,
            limit: 1,
          })
        ).items.map(legacy),
      getTitle: async (id) =>
        id === 'morevna-anime-' + seriesId ? legacy() : null,
    },
    episode_availability: {
      episodesPage: async (id, query, context) => {
        if (id !== seriesId || query.kind !== 'anime')
          throw new ProviderError('not_found');
        const all = await episodes(context);
        const offset = (query.page - 1) * query.limit;
        return {
          items: all.slice(offset, offset + query.limit),
          page: query.page,
          limit: query.limit,
          total: all.length,
          hasNextPage: offset + query.limit < all.length,
          warnings: [],
        };
      },
      listEpisodes: async (id, context) =>
        id.replace(/^morevna-anime-/, '') === seriesId
          ? (await episodes(context)).map((e) => ({
              id: e.id,
              animeId: e.mediaId,
              title: e.title ?? '',
              number: e.number!,
            }))
          : [],
    },
    playback: {
      listDirectSources: sources,
      resolvePlayback: async (id, context) => {
        const [source] = await sources(id, context);
        return source ? { mode: 'direct', url: source.url } : null;
      },
      describePlayback: async (id, context): Promise<PlaybackOffer> => {
        const [source] = await sources(id, context);
        return {
          provider: 'morevna',
          episodeId: id,
          language: source?.language ?? null,
          format: source ? 'mp4' : 'unknown',
          availability: source ? 'available' : 'unavailable',
          access: source ? 'free' : 'unavailable',
          mode: source ? 'direct' : null,
          url: source?.url ?? null,
          authorization: source ? 'provider_granted' : 'not_granted',
        };
      },
    },
  };
}
