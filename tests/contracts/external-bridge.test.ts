import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogRequest } from '@struchkai/contracts';
test('El puente de catálogo solo construye operaciones REST cerradas y valida entradas', () => {
  const request = catalogRequest('search', {
    provider: 'kitsu',
    kind: 'anime',
    query: { q: 'Cowboy Bebop', page: '2', limit: '8' },
  });
  const url = new URL(request.path, 'http://127.0.0.1:3100');
  assert.equal(url.origin, 'http://127.0.0.1:3100');
  assert.equal(url.pathname, '/v1/external/kitsu/anime/search');
  assert.equal(url.searchParams.get('q'), 'Cowboy Bebop');
  assert.equal(url.searchParams.get('page'), '2');
  for (const input of [
    { provider: 'https://evil.test', kind: 'anime', id: '1' },
    { provider: 'kitsu', kind: 'anime', id: '../account' },
    { provider: 'kitsu', kind: 'anime', id: '1', url: 'https://evil.test' },
  ])
    assert.throws(() => catalogRequest('detail', input));
  assert.throws(() =>
    catalogRequest('delete', { provider: 'kitsu', kind: 'anime', id: '1' }),
  );
  assert.equal(
    catalogRequest('refresh', { provider: 'kitsu', kind: 'anime', id: '1' })
      .method,
    'POST',
  );
});

test('Consulta de ofertas mantiene rutas cerradas y rechaza URLs y traversal', () => {
  assert.equal(
    catalogRequest('playback', { provider: 'kitsu', id: 'release-1' }).path,
    '/v1/external/kitsu/playback/release-1',
  );
  for (const input of [
    { provider: 'kitsu', id: '../account' },
    { provider: 'kitsu', id: 'https://example.org/video.mp4' },
    { provider: 'kitsu', id: 'release-1', url: 'https://example.org' },
  ])
    assert.throws(() => catalogRequest('playback', input));
});

test('Populares y recientes son filtros explícitos validados', () => {
  for (const sort of ['popular', 'recent']) {
    const r = catalogRequest('search', {
      provider: 'kitsu',
      kind: 'anime',
      query: { sort },
    });
    assert.equal(
      new URL(r.path, 'http://localhost').searchParams.get('sort'),
      sort,
    );
  }
});
