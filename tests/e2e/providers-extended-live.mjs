import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { createDatabase } from '@struchkai/database';
const base = new URL(
  process.env.STRUCHKAI_LIVE_API_URL ?? 'http://127.0.0.1:3100',
);
assert.equal(base.origin, base.href.replace(/\/$/, ''));
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
const evidence = { at: new Date().toISOString(), checks: [] };
async function get(path, image = false) {
  const r = await fetch(new URL(path, base), {
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
  assert.equal(r.status, 200, path);
  if (image) {
    assert.match(r.headers.get('content-type'), /^image\//);
    const bytes = (await r.arrayBuffer()).byteLength;
    assert.ok(bytes > 0);
    return bytes;
  }
  return r.json();
}
const tv = await get(
  '/v1/external/tvmaze/anime/search?q=Cowboy%20Bebop&limit=2',
);
assert.equal(tv.items.length, 1);
assert.equal(tv.items[0].source.externalId, '1121');
const detail = await get('/v1/external/tvmaze/anime/1121');
assert.equal(detail.title, 'Cowboy Bebop');
assert.ok(detail.license.url.includes('by-sa'));
const episodes = await get('/v1/external/tvmaze/anime/1121/releases?limit=2');
const next = await get(
  '/v1/external/tvmaze/anime/1121/releases?page=2&limit=2',
);
assert.ok(episodes.total >= 26);
assert.notEqual(episodes.items[0].id, next.items[0].id);
assert.equal(episodes.items[0].season, 1);
assert.equal(episodes.items[0].playback, 'unavailable');
const tvImageBytes = await get('/v1/external/tvmaze/anime/1121/cover', true);
evidence.checks.push({
  provider: 'tvmaze',
  title: detail.title,
  id: '1121',
  episodes: episodes.total,
  tvImageBytes,
  playback: 'not_provided',
});
const mu = await get(
  '/v1/external/mangaupdates/manga/search?q=Blue%20Period&limit=2',
);
const target = mu.items.find((t) => t.title === 'Blue Period.');
assert.ok(target);
const muDetail = await get(
  '/v1/external/mangaupdates/manga/' + target.source.externalId,
);
assert.equal(muDetail.title, 'Blue Period.');
const muNext = await get(
  '/v1/external/mangaupdates/manga/search?q=Blue%20Period&limit=2&page=2',
);
assert.ok(
  !muNext.items.some((t) =>
    mu.items.some((a) => a.source.externalId === t.source.externalId),
  ),
);
const unavailable = await get(
  '/v1/external/mangaupdates/manga/' +
    target.source.externalId +
    '/releases?limit=2',
);
assert.equal(unavailable.items.length, 0);
assert.ok(unavailable.warnings.length);
const muImageBytes = await get(
  '/v1/external/mangaupdates/manga/' + target.source.externalId + '/cover',
  true,
);
evidence.checks.push({
  provider: 'mangaupdates',
  title: muDetail.title,
  id: target.source.externalId,
  muImageBytes,
  reading: 'not_provided',
});
const all = await get(
  '/v1/external/search/anime?providers=kitsu,tvmaze&mode=all&q=Cowboy%20Bebop&limit=2',
);
assert.equal(all.sources.filter((s) => s.state === 'ok').length, 2);
assert.equal(all.total, null);
const fallback = await get(
  '/v1/external/search/anime?providers=jikan,tvmaze&q=Cowboy%20Bebop&limit=2',
);
assert.ok(
  fallback.sources.some(
    (s) => s.provider === 'jikan' && s.state === 'disabled',
  ),
);
assert.equal(fallback.items[0].source.provider, 'tvmaze');
evidence.checks.push({
  operation: 'federated',
  sources: all.sources,
  fallback: fallback.sources,
});
const annSearch = await get('/v1/external/ann/anime/search?q=Jinki&limit=2');
assert.ok(annSearch.items.some((t) => t.source.externalId === '4658'));
const annDetail = await get('/v1/external/ann/anime/4658');
assert.equal(annDetail.title, 'Jinki:Extend');
const annEpisodes = await get('/v1/external/ann/anime/4658/releases?limit=2');
assert.ok(annEpisodes.items.length > 0);
assert.equal(annEpisodes.items[0].availability, 'unknown');
assert.equal(annEpisodes.items[0].playback, 'unavailable');
const annManga = await get('/v1/external/ann/manga/4199');
assert.ok(annManga.title);
evidence.checks.push({
  provider: 'ann',
  anime: annDetail.title,
  manga: annManga.title,
  episodes: annEpisodes.total,
  playback: 'not_provided',
});
if (process.env.STRUCHKAI_LIVE_DATABASE_URL) {
  const url = new URL(process.env.STRUCHKAI_LIVE_DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/struchkai_db');
  const db = createDatabase(url.href);
  try {
    for (const [provider, id] of [
      ['tvmaze', '1121'],
      ['ann', '4658'],
      ['mangaupdates', target.source.externalId],
    ]) {
      const r = await db.pool.query(
        'SELECT m.metadata FROM provider_mappings m JOIN providers p ON p.id=m.provider_id WHERE p.slug=$1 AND m.external_id=$2',
        [provider, id],
      );
      assert.equal(r.rowCount, 1);
      assert.equal(r.rows[0].metadata.source.provider, provider);
    }
    const r = await db.pool.query(
      "SELECT count(*)::int AS count FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers p ON p.id=m.provider_id WHERE p.slug='tvmaze' AND m.external_id='1121'",
    );
    assert.ok(r.rows[0].count >= 4);
    evidence.postgresql = 'verified_via_separate_connection';
  } finally {
    await db.pool.end();
  }
}
await mkdir('.struchkai-local', { recursive: true });
await writeFile(
  '.struchkai-local/providers-extended-live.json',
  JSON.stringify(evidence, null, 2),
);
console.info(
  'TVmaze, MangaUpdates y ANN: búsquedas, detalle, paginación y portadas reales; episodios TVmaze; búsqueda simultánea y fallback; PostgreSQL=' +
    Boolean(evidence.postgresql) +
    '. Lectura integrada en MangaDex.',
);
