import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MangaDexReader,
  ProviderTransport,
  ProviderError,
  type Wire,
} from '@struchkai/providers';
const id = '11111111-1111-4111-8111-111111111111';
function reader(
  base = 'https://cdn.mangadex.network',
  externalUrl: string | null = null,
  imageError?: ProviderError,
) {
  const wire: Wire = async (url) => ({
    status: 200,
    headers: {},
    body: url.pathname.includes('/at-home/')
      ? {
          result: 'ok',
          baseUrl: base,
          chapter: { hash: 'a'.repeat(32), dataSaver: ['one.jpg', 'two.jpg'] },
        }
      : {
          result: 'ok',
          data: {
            id,
            attributes: { translatedLanguage: 'en', externalUrl },
            relationships: [
              {
                type: 'scanlation_group',
                attributes: { name: 'Fixture group' },
              },
            ],
          },
        },
  });
  let images = 0;
  return {
    get images() {
      return images;
    },
    instance: new MangaDexReader(
      new ProviderTransport(0, 100, wire),
      async () => {
        images++;
        if (imageError) throw imageError;
        return { bytes: Buffer.from('fixture'), contentType: 'image/jpeg' };
      },
    ),
  };
}
test('MangaDex reader validates metadata, credits, CDN, pages, image cache and external publisher', async () => {
  const r = reader();
  const chapter = await r.instance.chapter(id);
  assert.equal(chapter.pages.length, 2);
  assert.deepEqual(chapter.credits, ['Fixture group']);
  await r.instance.page(id, 0);
  await r.instance.page(id, 0);
  assert.equal(r.images, 1);
  await assert.rejects(r.instance.page(id, -1));
  await assert.rejects(r.instance.page(id, 2));
  await assert.rejects(reader('https://127.0.0.1').instance.chapter(id));
  await assert.rejects(reader('https://evil.test').instance.chapter(id));
  const external = await reader(
    'https://evil.test',
    'https://kodansha.us/reader/9432',
  ).instance.chapter(id);
  assert.equal(external.pages.length, 0);
  assert.equal(external.externalUrl, 'https://kodansha.us/reader/9432');
  assert.equal(
    (
      await reader('https://node.cdn.mangadex.network/token').instance.chapter(
        id,
      )
    ).pages[0],
    'https://node.cdn.mangadex.network/token/data-saver/' +
      'a'.repeat(32) +
      '/one.jpg',
  );
});

test('Reader respeta Retry-After sin descargar de nuevo tras 429', async () => {
  const r = reader(
    'https://cdn.mangadex.network',
    null,
    new ProviderError('rate_limited', 60),
  );
  await assert.rejects(r.instance.page(id, 0));
  assert.equal(r.images, 1);
  await assert.rejects(r.instance.page(id, 0));
  assert.equal(r.images, 1);
});
