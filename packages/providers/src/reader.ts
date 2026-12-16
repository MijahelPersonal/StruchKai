import { setTimeout as pause } from 'node:timers/promises';
import { parseUuid } from '@struchkai/contracts';
import {
  ProviderTransport,
  ProviderError,
  fetchMangaPage,
} from './transport.js';
import { object, list, string } from './adapters.js';
export interface ReadingChapter {
  id: string;
  language: string | null;
  credits: string[];
  externalUrl: string | null;
  pages: string[];
}
export interface ChapterReader {
  chapter(id: unknown, refresh?: boolean): Promise<ReadingChapter>;
  page(
    id: unknown,
    index: number,
  ): Promise<{ bytes: Buffer; contentType: string }>;
}
export class MangaDexReader implements ChapterReader {
  private nextImage = 0;
  private active = 0;
  private readonly images = new Map<
    string,
    { image: Awaited<ReturnType<typeof fetchMangaPage>>; expires: number }
  >();
  constructor(
    private readonly transport = new ProviderTransport(1000, 50),
    private readonly imageFetch = fetchMangaPage,
  ) {}
  async chapter(value: unknown, refresh = false) {
    const id = parseUuid(value),
      signal = AbortSignal.timeout(10000);
    const metadata = object(
      await this.transport.json(
        'https://api.mangadex.org/chapter/' +
          id +
          '?includes[]=scanlation_group',
        signal,
        undefined,
        300,
        refresh,
      ),
    );
    const data = object(metadata.data),
      attributes = object(data.attributes);
    if (metadata.result !== 'ok' || data.id !== id)
      throw new ProviderError('invalid_response');
    const externalUrl = string(attributes.externalUrl);
    const credits = list(data.relationships)
      .map(object)
      .filter((r) => r.type === 'scanlation_group')
      .map((r) => string(object(r.attributes).name))
      .filter((v): v is string => Boolean(v));
    if (externalUrl)
      return {
        id,
        language: string(attributes.translatedLanguage),
        credits,
        externalUrl,
        pages: [] as string[],
      };
    if (
      attributes.pages === 0 ||
      (typeof attributes.publishAt === 'string' &&
        Date.parse(attributes.publishAt) > Date.now())
    )
      return {
        id,
        language: string(attributes.translatedLanguage),
        credits,
        externalUrl: null,
        pages: [],
      };
    const home = object(
        await this.transport.json(
          'https://api.mangadex.org/at-home/server/' + id,
          signal,
          undefined,
          240,
          refresh,
        ),
      ),
      chapter = object(home.chapter);
    const base = new URL(String(home.baseUrl));
    if (
      base.protocol !== 'https:' ||
      base.username ||
      base.password ||
      base.port ||
      !/^\/[a-z0-9_/-]*$/i.test(base.pathname) ||
      base.pathname.includes('..') ||
      base.search ||
      base.hash ||
      !(
        base.hostname === 'uploads.mangadex.org' ||
        /^(?:[a-z0-9-]+\.)+mangadex\.network$/.test(base.hostname)
      )
    )
      throw new ProviderError('policy');
    if (
      home.result !== 'ok' ||
      typeof chapter.hash !== 'string' ||
      !/^[a-f0-9]{32}$/i.test(chapter.hash)
    )
      throw new ProviderError('invalid_response');
    const files = list(chapter.dataSaver);
    if (
      files.length > 500 ||
      files.some(
        (f) =>
          typeof f !== 'string' || !/^[a-z0-9._-]+$/i.test(f) || f === '..',
      )
    )
      throw new ProviderError('invalid_response');
    return {
      id,
      language: string(attributes.translatedLanguage),
      credits,
      externalUrl: null,
      pages: files.map(
        (f) =>
          base.href.replace(/\/$/, '') +
          '/data-saver/' +
          chapter.hash +
          '/' +
          f,
      ),
    };
  }
  async page(id: unknown, index: number) {
    const chapter = await this.chapter(id);
    if (!Number.isInteger(index) || index < 0 || index >= chapter.pages.length)
      throw new ProviderError('not_found');
    const url = chapter.pages[index],
      cached = this.images.get(url);
    if (cached && cached.expires > Date.now()) return cached.image;
    if (this.active >= 2 || this.nextImage - Date.now() > 2000)
      throw new ProviderError('rate_limited', 2);
    const wait = Math.max(0, this.nextImage - Date.now());
    this.nextImage = Math.max(Date.now(), this.nextImage) + 500;
    this.active++;
    try {
      if (wait) await pause(wait);
      let image: Awaited<ReturnType<typeof fetchMangaPage>>;
      try {
        image = await this.imageFetch(url, AbortSignal.timeout(10000));
      } catch (error) {
        if (!(error instanceof ProviderError) || error.reason !== 'offline')
          throw error;
        const renewed = await this.chapter(id, true);
        if (index >= renewed.pages.length) throw new ProviderError('not_found');
        image = await this.imageFetch(
          renewed.pages[index],
          AbortSignal.timeout(10000),
        );
      }
      if (this.images.size >= 8)
        this.images.delete(this.images.keys().next().value!);
      this.images.set(url, { image, expires: Date.now() + 60000 });
      return image;
    } catch (error) {
      if (error instanceof ProviderError && error.reason === 'rate_limited')
        this.nextImage = Math.max(
          this.nextImage,
          Date.now() + Math.max(1, error.retryAfterSeconds) * 1000,
        );
      throw error;
    } finally {
      this.active--;
    }
  }
}
