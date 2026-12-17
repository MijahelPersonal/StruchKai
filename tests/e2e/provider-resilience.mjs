import 'reflect-metadata';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import {
  ProviderRegistry,
  createRemoteProvider,
  normalizeKitsu,
} from '@struchkai/providers';
import { ExternalService } from '../../apps/api/dist/modules/providers/external.service.js';

const registry = new ProviderRegistry();
registry.register(
  createRemoteProvider('kitsu', {
    minimumIntervalMs: 0,
    wire: async () => ({ status: 503, headers: {}, body: null }),
  }),
);
const service = new ExternalService(registry, { connection: undefined });
const title = normalizeKitsu(
  {
    id: '1',
    attributes: { canonicalTitle: 'Fixture conservado', status: 'finished' },
  },
  'anime',
);
await service.repository.save({ ...title, complete: true }, -1);
const query = { kind: 'anime', page: 1, limit: 8, sort: 'relevance' };
const page = {
  items: [],
  page: 1,
  limit: 8,
  total: 0,
  hasNextPage: false,
  warnings: [],
};
await service.repository.cacheReleases(title, query, page);
const now = Date.now();
mock.method(Date, 'now', () => now + 301000);
try {
  const cached = await service.detail('kitsu', 'anime', '1');
  assert.equal(cached.title, title.title);
  assert.equal(cached.cache.stale, true);
  await assert.rejects(
    service.detail('kitsu', 'anime', '1', true),
    (error) => error.status === 503 && error.code === 'PROVIDER_UNAVAILABLE',
  );
  const publications = await service.releases('kitsu', 'anime', '1', {
    page: '1',
    limit: '8',
  });
  assert.deepEqual(publications.items, []);
  assert.match(publications.warnings.join(' '), /caché caducada/);
  assert.equal(
    (await service.repository.cached('kitsu', 'anime', '1')).title,
    title.title,
  );
  assert.equal(service.availability('kitsu').state, 'unavailable');
  const offer = await service.playback('kitsu', 'kitsu-episode-1');
  assert.equal(offer.authorization, 'not_granted');
  assert.equal(offer.url, null);
  assert.match(offer.reason, /no concede un enlace de vídeo autorizado/);
  console.info(
    'Resiliencia de servicio: ficha y publicaciones caducadas conservadas, actualización fallida explícita y reproducción no inventada',
  );
} finally {
  mock.restoreAll();
}

const failoverRegistry = new ProviderRegistry();
failoverRegistry.register(
  createRemoteProvider('tvmaze', {
    minimumIntervalMs: 0,
    wire: async () => ({
      status: 503,
      headers: { 'retry-after': '30' },
      body: null,
    }),
  }),
);
failoverRegistry.register(
  createRemoteProvider('kitsu', {
    minimumIntervalMs: 0,
    wire: async () => ({
      status: 200,
      headers: {},
      body: {
        data: [{ id: '1', attributes: { canonicalTitle: 'Cowboy Bebop' } }],
        meta: { count: 1 },
        links: { next: null },
      },
    }),
  }),
);
const failoverService = new ExternalService(failoverRegistry, {
  connection: undefined,
});
const fallback = await failoverService.federatedSearch('anime', {
  providers: 'tvmaze,kitsu',
  q: 'Cowboy Bebop',
  mode: 'fallback',
  limit: '8',
});
assert.equal(fallback.items[0].source.provider, 'kitsu');
assert.deepEqual(
  fallback.sources.map((s) => s.state),
  ['failed', 'ok'],
);
assert.equal(fallback.total, null);
await assert.rejects(
  failoverService.federatedSearch('anime', { providers: 'anilist', q: 'x' }),
);
console.info(
  'Fallback: caída de TVmaze conserva búsqueda Kitsu, procedencia y fallos explícitos; sin fusionar obras por título.',
);
