import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRemoteProvider,
  validateProviderUrl,
  type Wire,
} from '@struchkai/providers';
import {
  isMorevnaMediaUrl,
  isMorevnaSubtitleUrl,
  parseDirectMediaSources,
  parseMediaWindowRequest,
} from '@struchkai/contracts';

test('Morevna enlaza episodios y variantes desde los inventarios, con licencia y subtítulos', async () => {
  const calls: string[] = [];
  const subtitle =
    'https://raw.githubusercontent.com/morevnaproject-org/subtitles-translation/master/output/morevna-ep3/morevna-ep3-spa.srt';
  const wire: Wire = async (url) => {
    calls.push(url.pathname);
    const body =
      url.hostname === 'morevnaproject.org'
        ? [
            {
              slug: 'episode-2',
              link: 'https://morevnaproject.org/anime/episode-2/',
              content: { rendered: 'Proyecto sin publicar' },
            },
            {
              slug: 'episode-3',
              link: 'https://morevnaproject.org/anime/episode-3/',
              content: { rendered: 'creativecommons.org/licenses/by-sa/4.0/' },
              title: { rendered: 'Episode 3' },
            },
          ]
        : url.hostname === 'archive.org'
          ? {
              metadata: {
                identifier: 'morevna-ep3',
                creator: 'Morevna Project',
                licenseurl: 'http://creativecommons.org/licenses/by-sa/3.0/',
              },
              d1: 'dn601204.us.archive.org',
              d2: '127.0.0.1',
              dir: '/0/items/morevna-ep3',
              files: [
                {
                  name: 'morevna-3.0.2-en.mp4',
                  format: 'h.264',
                  height: '360',
                },
                {
                  name: 'morevna-3.0.2-ru-hq.mp4',
                  format: 'h.264 HD',
                  height: '1080',
                },
                { name: '../secret.mp4', format: 'h.264' },
              ],
            }
          : [
              {
                name: 'morevna-ep3-spa.srt',
                size: 4000,
                download_url: subtitle,
              },
              {
                name: 'morevna-ep3-eng.srt',
                size: 100,
                download_url: 'https://evil.invalid/a.srt',
              },
            ];
    return { status: 200, headers: {}, body };
  };
  const provider = createRemoteProvider('morevna', {
    wire,
    minimumIntervalMs: 0,
  });
  const context = { signal: AbortSignal.timeout(5000) };
  const releases = await provider.episode_availability!.episodesPage!(
    '3950',
    { kind: 'anime', sort: 'relevance', page: 1, limit: 8 },
    context,
  );
  assert.deepEqual(
    releases.items.map((e) => e.number),
    [3],
  );
  assert.deepEqual(
    await provider.playback!.listDirectSources!('2', context),
    [],
  );
  assert.equal(
    calls.length,
    1,
    'Una ficha sin permiso no llega al host de archivos',
  );
  const variants = parseDirectMediaSources(
    await provider.playback!.listDirectSources!('3', context),
  );
  assert.deepEqual(
    variants.map((source) => [source.height, source.language]),
    [
      [360, 'en'],
      [1080, 'ru'],
    ],
  );
  assert.equal(variants[0].subtitles[0].url, subtitle);
  assert.equal(
    variants[0].licenseUrl,
    'https://creativecommons.org/licenses/by-sa/3.0/',
  );
});

test('El puente no admite URLs suministradas por el renderer ni destinos ajenos al catálogo', () => {
  const media =
    'https://dn601204.us.archive.org/0/items/morevna-ep3/morevna-3.0.2-en.mp4';
  assert.equal(isMorevnaMediaUrl(media), true);
  for (const url of [
    media + '?redirect=yes',
    media.replace('morevna-ep3', 'other'),
    media.replace('us.archive.org', 'us.archive.org.evil.test'),
    media.replace('https://', 'http://'),
  ])
    assert.equal(isMorevnaMediaUrl(url), false);
  assert.equal(
    isMorevnaSubtitleUrl(
      'https://raw.githubusercontent.com/morevnaproject-org/subtitles-translation/master/output/morevna-ep3/morevna-ep4-spa.srt',
    ),
    false,
  );
  assert.throws(() =>
    validateProviderUrl('https://archive.org/metadata/some-other-item'),
  );
  assert.throws(() =>
    parseMediaWindowRequest({
      kind: 'player',
      title: 'x',
      remote: true,
      url: media,
    }),
  );
});
