import { Injectable } from '@nestjs/common';
import { setTimeout as pause } from 'node:timers/promises';
import {
  ContractError,
  parseExternalId,
  parseExternalQuery,
  parseId,
  parseMediaKind,
  type ExternalTitle,
  type ExternalRelease,
  type ExternalPage,
  type PlaybackOffer,
} from '@struchkai/contracts';
import {
  ProviderRegistry,
  ProviderError,
  fetchProviderCover,
  type RemoteAdapter,
} from '@struchkai/providers';
import { deduplicateTitles } from '@struchkai/domain';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
import { ExternalRepository } from './external.repository.js';

@Injectable()
export class ExternalService {
  private readonly coverPending = new Map<
    string,
    Promise<{ bytes: Buffer; contentType: string }>
  >();
  private coverRequests: number[] = [];
  private nextCover = 0;
  private readonly covers = new Map<
    string,
    { bytes: Buffer; contentType: string; expires: number }
  >();
  readonly repository: ExternalRepository;
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly database: Database,
  ) {
    this.repository = new ExternalRepository(database.connection);
  }
  private async runtimeDisabled(id: string) {
    if (!this.database.connection) return false;
    const result = await this.database.connection.pool.query<{
      operator_disabled: boolean;
    }>('SELECT operator_disabled FROM providers WHERE slug=$1', [id]);
    return result.rows[0]?.operator_disabled ?? false;
  }
  private async assertEnabled(id: string) {
    if (await this.runtimeDisabled(id))
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        'Proveedor deshabilitado por administración',
      );
  }
  async runtimeAvailability(id: unknown) {
    const state = this.availability(id);
    if (await this.runtimeDisabled(parseId(id)))
      return {
        ...state,
        enabled: false,
        state: 'disabled',
        reason: 'Proveedor deshabilitado por administración',
      };
    return state;
  }
  private adapter(id: unknown): RemoteAdapter {
    const adapter = this.registry.find(parseId(id)) as
      RemoteAdapter | undefined;
    if (!adapter?.settings || !adapter.metadata?.searchCatalog)
      throw new ApiFailure(404, 'NOT_FOUND', 'Fuente externa no encontrada');
    if (!adapter.settings.enabled)
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        adapter.settings.reason ?? 'Proveedor deshabilitado',
      );
    return adapter;
  }
  private async run<T>(
    adapter: RemoteAdapter,
    operation: () => Promise<T>,
  ): Promise<T> {
    await this.assertEnabled(adapter.descriptor.id);
    await this.repository.provider(adapter);
    try {
      const result = await operation();
      adapter.descriptor.status = 'available';
      await this.repository.provider(adapter);
      return result;
    } catch (error) {
      if (error instanceof ProviderError) {
        if (error.reason === 'invalid_query')
          throw new ApiFailure(
            400,
            'INVALID_PARAMETERS',
            'La fuente no admite los filtros o valores solicitados',
          );
        adapter.descriptor.status = 'unavailable';
        adapter.transport.noteError(error.reason);
        await this.repository.provider(adapter, error.reason);
        if (error.reason === 'not_found')
          throw new ApiFailure(
            404,
            'NOT_FOUND',
            'Obra no encontrada en la fuente',
          );
        if (error.reason === 'unsupported' || error.reason === 'policy')
          throw new ApiFailure(
            400,
            'OPERATION_NOT_ALLOWED',
            'Capacidad no admitida por la fuente',
          );
        throw new ApiFailure(
          503,
          'PROVIDER_UNAVAILABLE',
          error.reason === 'rate_limited'
            ? 'La fuente alcanzó su límite. Reintenta después de ' +
                Math.max(error.retryAfterSeconds, 1) +
                ' segundos.'
            : 'La fuente no respondió correctamente. La biblioteca local sigue disponible.',
        );
      }
      throw error;
    }
  }
  availability(id: unknown) {
    const adapter = this.registry.find(parseId(id)) as
      RemoteAdapter | undefined;
    if (!adapter?.settings)
      throw new ApiFailure(404, 'NOT_FOUND', 'Fuente externa no encontrada');
    const state = adapter.transport.status();
    return {
      provider: adapter.descriptor.id,
      enabled: adapter.settings.enabled,
      state: !adapter.settings.enabled
        ? 'disabled'
        : state.lastError
          ? 'unavailable'
          : state.lastSuccess
            ? 'available'
            : 'unverified',
      ...state,
      reason: adapter.settings.reason ?? null,
    };
  }
  async listProviders() {
    const values = this.registry.list().flatMap((descriptor) => {
      const adapter = this.registry.find(descriptor.id) as RemoteAdapter;
      return adapter.settings
        ? [
            {
              ...descriptor,
              settings: adapter.settings,
              availability: this.availability(descriptor.id),
            },
          ]
        : [];
    });
    return Promise.all(
      values.map(async (item) => {
        const availability = await this.runtimeAvailability(item.id);
        return {
          ...item,
          settings: {
            ...item.settings,
            enabled: availability.enabled,
            reason: availability.reason ?? undefined,
          },
          availability,
        };
      }),
    );
  }
  async federatedSearch(kindValue: unknown, params: unknown) {
    if (!params || typeof params !== 'object' || Array.isArray(params))
      throw new ContractError('INVALID_PARAMETERS', 'Consulta inválida');
    const {
      providers: requested,
      mode = 'fallback',
      ...filters
    } = params as Record<string, unknown>;
    const kind = parseMediaKind(kindValue);
    parseExternalQuery(filters, kind);
    if (mode !== 'fallback' && mode !== 'all')
      throw new ContractError('INVALID_PARAMETERS', 'Modo inválido');
    const ids =
      requested === undefined
        ? this.registry
            .list()
            .filter(
              (d) =>
                d.capabilities.includes('metadata') &&
                this.registry.find(d.id)?.settings?.kinds.includes(kind),
            )
            .map((d) => d.id)
        : typeof requested === 'string'
          ? requested.split(',')
          : [];
    if (!ids.length || ids.length > 8 || new Set(ids).size !== ids.length)
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Lista de proveedores inválida',
      );
    for (const id of ids) {
      const a = this.registry.find(parseId(id));
      if (!a?.settings?.kinds.includes(kind) || !a.metadata?.searchCatalog)
        throw new ContractError('INVALID_PARAMETERS', 'Proveedor incompatible');
    }
    const ranks = this.database.connection
      ? (
          await this.database.connection.pool.query<{
            slug: string;
            priority: number;
          }>('SELECT slug,priority FROM providers')
        ).rows
      : [];
    ids.sort(
      (a, b) =>
        (ranks.find((r) => r.slug === a)?.priority ?? 100) -
        (ranks.find((r) => r.slug === b)?.priority ?? 100),
    );
    const sources: Array<{ provider: string; state: string; code?: string }> =
        [],
      items: ExternalTitle[] = [],
      warnings: string[] = [];
    let hasNextPage = false,
      successful = 0;
    for (const id of ids) {
      if (!(await this.runtimeAvailability(id)).enabled) {
        sources.push({ provider: id, state: 'disabled' });
        continue;
      }
      try {
        const page = await this.search(id, kind, filters);
        successful++;
        items.push(...page.items);
        hasNextPage ||= page.hasNextPage;
        warnings.push(...page.warnings);
        sources.push({
          provider: id,
          state: page.items.length ? 'ok' : 'empty',
        });
        if (mode === 'fallback' && page.items.length) break;
      } catch (e) {
        if (
          !(e instanceof ApiFailure) ||
          ![
            'PROVIDER_UNAVAILABLE',
            'INVALID_PARAMETERS',
            'OPERATION_NOT_ALLOWED',
          ].includes(e.code)
        )
          throw e;
        sources.push({
          provider: id,
          state: e.code === 'INVALID_PARAMETERS' ? 'unsupported' : 'failed',
          code: e.code,
        });
      }
    }
    if (!successful)
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'Ninguna fuente habilitada pudo resolver la consulta; revisa disponibilidad y filtros compatibles',
      );
    const query = parseExternalQuery(filters, kind);
    return {
      items: deduplicateTitles(items),
      page: query.page,
      limit: query.limit,
      total: null,
      hasNextPage,
      warnings: [
        ...new Set([
          ...warnings,
          ...sources
            .filter((s) => s.state === 'failed' || s.state === 'unsupported')
            .map((s) => `${s.provider}: ${s.state} (${s.code})`),
        ]),
      ],
      sources,
      mode,
    };
  }
  async genres(provider: unknown, kind: unknown) {
    const adapter = this.adapter(provider),
      parsed = parseMediaKind(kind);
    if (!adapter.settings!.kinds.includes(parsed))
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Tipo no admitido por la fuente',
      );
    return this.run(adapter, () =>
      adapter.metadata!.listGenres!(parsed, {
        signal: AbortSignal.timeout(10000),
      }),
    );
  }
  async search(provider: unknown, kind: unknown, params: unknown) {
    const query = parseExternalQuery(params, kind),
      adapter = this.adapter(provider);
    if (!adapter.settings!.kinds.includes(query.kind))
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Tipo no admitido por la fuente',
      );
    return this.run(adapter, async () => {
      const page = await adapter.metadata!.searchCatalog!(query, {
        signal: AbortSignal.timeout(10000),
        language: query.language,
      });
      const items: ExternalTitle[] = [];
      for (const title of deduplicateTitles(page.items))
        items.push(await this.repository.save({ ...title, complete: false }));
      return { ...page, items };
    });
  }
  async detail(
    provider: unknown,
    kindValue: unknown,
    externalId: unknown,
    refresh = false,
  ): Promise<ExternalTitle> {
    const adapter = this.adapter(provider),
      kind = parseMediaKind(kindValue),
      id = parseExternalId(adapter.descriptor.id, externalId);
    if (!adapter.settings!.kinds.includes(kind))
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Tipo no admitido por la fuente',
      );
    await this.assertEnabled(adapter.descriptor.id);
    const cached = await this.repository.cached(
      adapter.descriptor.id,
      kind,
      id,
    );
    if (!refresh && cached?.complete && !cached.cache?.stale) return cached;
    try {
      return await this.run(adapter, async () => {
        const title = await adapter.metadata!.getCatalogTitle!(kind, id, {
          signal: AbortSignal.timeout(10000),
          refresh,
        });
        if (!title)
          throw new ApiFailure(404, 'NOT_FOUND', 'Obra no encontrada');
        return this.repository.save({ ...title, complete: true });
      });
    } catch (error) {
      await this.repository.failure(
        adapter.descriptor.id,
        kind,
        id,
        error instanceof ApiFailure ? error.code : 'INTERNAL_ERROR',
      );
      if (
        !refresh &&
        cached &&
        error instanceof ApiFailure &&
        error.code === 'PROVIDER_UNAVAILABLE'
      )
        return {
          ...cached,
          cache: {
            stale: true,
            expiresAt: cached.cache?.expiresAt ?? cached.source.fetchedAt,
          },
        };
      throw error;
    }
  }
  async releases(
    provider: unknown,
    kindValue: unknown,
    id: unknown,
    params: unknown,
    refresh = false,
  ): Promise<ExternalPage<ExternalRelease>> {
    const query = parseExternalQuery(params, kindValue),
      adapter = this.adapter(provider);
    await this.assertEnabled(adapter.descriptor.id);
    if (
      query.q ||
      query.genre ||
      query.year ||
      query.season ||
      query.status ||
      query.sort !== 'relevance'
    )
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Las publicaciones aceptan página, tamaño e idioma',
      );
    if (query.language && adapter.descriptor.id !== 'mangadex')
      throw new ContractError(
        'INVALID_PARAMETERS',
        'La fuente no ofrece filtro de idioma para estas publicaciones',
      );
    const externalId = parseExternalId(adapter.descriptor.id, id);
    const cached = await this.repository.cachedReleases(
      adapter.descriptor.id,
      query.kind,
      externalId,
      query,
    );
    if (!refresh && cached && Date.parse(cached.expiresAt) > Date.now())
      return cached.page;
    const title = await this.detail(provider, query.kind, externalId);
    const method =
      query.kind === 'anime'
        ? adapter.episode_availability?.episodesPage
        : adapter.manga?.chaptersPage;
    if (!method)
      return {
        items: [],
        page: query.page,
        limit: query.limit,
        total: 0,
        hasNextPage: false,
        warnings: [
          'La fuente no enumera estas publicaciones. El total de episodios o capítulos no acredita disponibilidad.',
        ],
      };
    try {
      return await this.run(adapter, async () => {
        const result = await method(externalId, query, {
          signal: AbortSignal.timeout(10000),
          language: query.language,
          refresh,
        });
        result.items = result.items.map((item) => ({
          ...item,
          mediaId: title.id,
        }));
        await this.repository.releases(title, result.items);
        await this.repository.cacheReleases(title, query, result);
        return result;
      });
    } catch (error) {
      if (
        !refresh &&
        cached &&
        error instanceof ApiFailure &&
        error.code === 'PROVIDER_UNAVAILABLE'
      )
        return {
          ...cached.page,
          warnings: [
            ...cached.page.warnings,
            'La fuente está caída: se muestran publicaciones de la caché caducada.',
          ],
        };
      throw error;
    }
  }
  async cover(provider: unknown, kind: unknown, id: unknown) {
    await this.assertEnabled(parseId(provider));
    const adapter = this.adapter(provider),
      mediaKind = parseMediaKind(kind),
      externalId = parseExternalId(adapter.descriptor.id, id);
    const title =
      (await this.repository.cached(
        adapter.descriptor.id,
        mediaKind,
        externalId,
      )) ?? (await this.detail(provider, kind, id));
    if (!title.coverUrl)
      throw new ApiFailure(404, 'NOT_FOUND', 'Portada no disponible');
    const cached = this.covers.get(title.coverUrl);
    if (cached && cached.expires > Date.now()) return cached;
    const pending = this.coverPending.get(title.coverUrl);
    if (pending) return pending;
    const now = Date.now();
    this.coverRequests = this.coverRequests.filter(
      (time) => now - time < 60000,
    );
    const wait = Math.max(0, this.nextCover - now);
    if (this.coverRequests.length >= 60 || wait > 3000)
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'Límite de portadas alcanzado. Reintenta en unos segundos.',
      );
    this.coverRequests.push(now);
    this.nextCover = Math.max(now, this.nextCover) + 250;
    const task = (async () => {
      if (wait) await pause(wait);
      return fetchProviderCover(title.coverUrl!, AbortSignal.timeout(8000));
    })();
    this.coverPending.set(title.coverUrl, task);
    try {
      const result = await task;
      if (this.covers.size >= 32)
        this.covers.delete(this.covers.keys().next().value!);
      this.covers.set(title.coverUrl, {
        ...result,
        expires: Date.now() + 300000,
      });
      return result;
    } catch {
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'Portada temporalmente no disponible',
      );
    } finally {
      this.coverPending.delete(title.coverUrl);
    }
  }
  async directSources(episodeId: string, refresh = false) {
    if (!this.database.connection) return [];
    const bindings = await this.database.connection.pool.query<{
      provider: string;
      externalId: string;
    }>(
      `SELECT p.slug AS provider,r.external_key AS "externalId" FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers p ON p.id=m.provider_id WHERE r.episode_id=$1 AND p.enabled ORDER BY p.priority,p.slug LIMIT 8`,
      [episodeId],
    );
    for (const binding of bindings.rows) {
      const adapter = this.registry.find(binding.provider) as
        RemoteAdapter | undefined;
      if (
        !adapter?.settings?.enabled ||
        !adapter.descriptor.usagePolicy.allowsPlayback ||
        !adapter.playback?.listDirectSources
      )
        continue;
      const sources = await this.run(adapter, () =>
        adapter.playback!.listDirectSources!(binding.externalId, {
          signal: AbortSignal.timeout(10000),
          refresh,
        }),
      );
      if (sources.length) return sources;
    }
    return [];
  }
  async playback(
    provider: unknown,
    episodeId: unknown,
  ): Promise<PlaybackOffer> {
    await this.assertEnabled(parseId(provider));
    const adapter = this.adapter(provider),
      id = parseId(episodeId);
    const describe = adapter.playback?.describePlayback;
    if (describe && adapter.descriptor.usagePolicy.allowsPlayback)
      return this.run(adapter, () =>
        describe(id, { signal: AbortSignal.timeout(10000) }),
      );
    return {
      provider: adapter.descriptor.id,
      episodeId: id,
      language: null,
      format: 'unknown',
      availability: 'unavailable',
      access: 'unavailable',
      mode: null,
      url: null,
      authorization: 'not_granted',
      reason:
        'Esta fuente proporciona metadatos y publicaciones, pero no concede un enlace de vídeo autorizado a StruchKai. No hay servidores remotos reproducibles configurados para este episodio. Puedes seleccionar un archivo propio con permiso de reproducción.',
    };
  }
}
