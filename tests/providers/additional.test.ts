import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRemoteProvider,
  parseANN,
  normalizeANN,
  normalizeTVMaze,
  normalizeMangaUpdates,
  ProviderTransport,
  ProviderError,
  validateProviderUrl,
} from '@struchkai/providers';
import {
  parseExternalId,
  isProviderAttributionUrl,
} from '@struchkai/contracts';
const show = {
  id: 1121,
  name: 'Cowboy Bebop',
  type: 'Animation',
  genres: ['Anime', 'Action'],
  status: 'Ended',
  premiered: '1998-10-24',
  externals: { imdb: 'tt0213338' },
};
test('TVmaze exige etiqueta anime, conserva licencia y rechaza acción real', () => {
  const t = normalizeTVMaze(show);
  assert.equal(t.externalIds.imdb, 'tt0213338');
  assert.match(t.license!.url, /by-sa/);
  assert.throws(() => normalizeTVMaze({ ...show, type: 'Scripted' }));
  assert.throws(() => normalizeTVMaze({ ...show, genres: ['Action'] }));
  assert.equal(
    normalizeTVMaze({ ...show, image: { medium: 'http://127.0.0.1/private' } })
      .coverUrl,
    null,
  );
});
test('MangaUpdates conserva IDs largos y no afirma lectura ni capítulos', () => {
  const t = normalizeMangaUpdates({
    series_id: 11255037735,
    title: 'Blue Period.',
    description: '<p>Fixture</p>',
    url: 'https://evil.invalid/series/id',
    image: { url: { thumb: 'https://127.0.0.1/image' } },
  });
  assert.equal(parseExternalId('mangaupdates', '11255037735'), '11255037735');
  assert.throws(() => parseExternalId('mangaupdates', '9999999999999999'));
  assert.equal(t.source.provider, 'mangaupdates');
  assert.equal(t.coverUrl, null);
  assert.equal(t.chapterCount, null);
  assert.equal(t.status, 'unknown');
  assert.match(t.source.url, /www.mangaupdates.com/);
});
test('TVmaze pagina episodios con temporada sin generar fuentes de vídeo', async () => {
  const a = createRemoteProvider('tvmaze', {
    minimumIntervalMs: 0,
    wire: async (url) => ({
      status: 200,
      headers: {},
      body: url.pathname.endsWith('/episodes')
        ? [
            {
              id: 10,
              season: 1,
              number: 1,
              name: 'Primero',
              airstamp: '2000-01-01T00:00:00Z',
            },
            {
              id: 11,
              season: 2,
              number: 1,
              name: 'Regreso',
              airstamp: '2001-01-01T00:00:00Z',
            },
          ]
        : show,
    }),
  });
  const r = await a.episode_availability!.episodesPage!(
    '1121',
    { kind: 'anime', sort: 'relevance', page: 2, limit: 1 },
    { signal: AbortSignal.timeout(3000) },
  );
  assert.equal(r.total, 2);
  assert.equal(r.items[0].season, 2);
  assert.equal(r.items[0].number, 1);
  assert.equal(r.items[0].playback, 'unavailable');
  assert.equal(r.hasNextPage, false);
  await assert.rejects(
    a.metadata!.searchCatalog!(
      { kind: 'manga', q: 'x', page: 1, limit: 8, sort: 'relevance' },
      { signal: AbortSignal.timeout(1000) },
    ),
  );
});
test('MangaUpdates adapta páginas fijas de 25 a límites internos sin repetir posiciones', async () => {
  const seen: number[] = [];
  const a = createRemoteProvider('mangaupdates', {
    minimumIntervalMs: 0,
    wire: async (_url, body) => {
      const p = (body as { page: number }).page;
      seen.push(p);
      return {
        status: 200,
        headers: {},
        body: {
          total_hits: 100,
          page: p,
          per_page: 25,
          results: Array.from({ length: 25 }, (_, i) => ({
            record: {
              series_id: 10000000000 + (p - 1) * 25 + i,
              title: 'Fixture ' + ((p - 1) * 25 + i),
            },
          })),
        },
      };
    },
  });
  const r = await a.metadata!.searchCatalog!(
    { kind: 'manga', q: 'Fixture', page: 3, limit: 20, sort: 'relevance' },
    { signal: AbortSignal.timeout(2000) },
  );
  assert.deepEqual(seen, [2, 3]);
  assert.equal(r.items.length, 20);
  assert.equal(r.items[0].title, 'Fixture 40');
  assert.equal(r.items[19].title, 'Fixture 59');
  assert.equal(r.hasNextPage, true);
});
test('503 con Retry-After espera sin golpear nuevamente la fuente', async () => {
  let calls = 0;
  const a = new ProviderTransport(0, 30, async () => {
    calls++;
    return { status: 503, headers: { 'retry-after': '120' }, body: null };
  });
  await assert.rejects(
    a.json(
      'https://api.mangaupdates.com/v1/series/123',
      AbortSignal.timeout(1000),
    ),
    (e) => e instanceof ProviderError && e.reason === 'offline',
  );
  await assert.rejects(
    a.json(
      'https://api.mangaupdates.com/v1/series/124',
      AbortSignal.timeout(1000),
    ),
  );
  assert.equal(calls, 1);
  assert.ok(a.status().retryAfterSeconds > 0);
});
test('Nuevos hosts SSRF y enlaces de atribución siguen siendo cerrados', () => {
  assert.equal(
    validateProviderUrl('https://api.tvmaze.com/shows/1121').hostname,
    'api.tvmaze.com',
  );
  assert.throws(() =>
    validateProviderUrl('https://api.tvmaze.com.evil.invalid/shows/1'),
  );
  assert.equal(
    isProviderAttributionUrl('https://www.tvmaze.com/shows/1121'),
    true,
  );
  assert.equal(
    isProviderAttributionUrl('https://creativecommons.org/licenses/by-sa/4.0/'),
    true,
  );
  for (const url of [
    'https://www.tvmaze.com/shows/1?redirect=evil',
    'file:///C:/test',
    'https://www.mangaupdates.com.evil.invalid/series/1',
    'https://evil@www.tvmaze.com/shows/1',
  ])
    assert.equal(isProviderAttributionUrl(url), false);
});

test('ANN valida XML, impide DTD/entidades y distingue fichas de disponibilidad', async () => {
  const xml =
    '<ann><anime id="4658" name="Jinki:Extend"><info type="Plot Summary">Fixture</info><episode num="1"><title lang="EN">First</title></episode></anime></ann>';
  const records = parseANN(xml, 'anime');
  assert.equal(normalizeANN(records[0], 'anime').episodeCount, null);
  assert.deepEqual(parseANN('<ann></ann>', 'anime'), []);
  assert.throws(() =>
    parseANN(
      '<!DOCTYPE ann [<!ENTITY x SYSTEM "file:///secret">]><ann>&x;</ann>',
      'anime',
    ),
  );
  assert.throws(() => parseANN('<ann><anime>', 'anime'));
  const a = createRemoteProvider('ann', {
    minimumIntervalMs: 0,
    wire: async () => ({ status: 200, headers: {}, body: { xml } }),
  });
  const r = await a.episode_availability!.episodesPage!(
    '4658',
    { kind: 'anime', page: 1, limit: 8, sort: 'relevance' },
    { signal: AbortSignal.timeout(1000) },
  );
  assert.equal(r.items[0].title, 'First');
  assert.equal(r.items[0].availability, 'unknown');
  assert.equal(r.items[0].playback, 'unavailable');
  assert.equal(
    isProviderAttributionUrl(
      'https://www.animenewsnetwork.com/encyclopedia/anime.php?id=4658',
    ),
    true,
  );
  assert.equal(
    isProviderAttributionUrl(
      'https://www.animenewsnetwork.com/encyclopedia/anime.php?id=4658&redirect=evil',
    ),
    false,
  );
});
