import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
import { ProviderTransport, MangaDexReader } from '@struchkai/providers';
import { authenticatedDesktop } from './fixtures/session.mjs';
const transport = new ProviderTransport(1000, 50);
const result = await transport.json(
  'https://api.mangadex.org/chapter?translatedLanguage[]=en&contentRating[]=safe&includeExternalUrl=0&includeEmptyPages=0&includeFuturePublishAt=0&includeFutureUpdates=0&limit=1&order[publishAt]=desc',
  AbortSignal.timeout(10000),
);
const id = result.data?.[0]?.id;
assert.ok(id, 'No published chapter with pages');
const reader = new MangaDexReader(),
  chapter = await reader.chapter(id);
assert.ok(chapter.pages.length);
const image = await reader.page(id, 0);
const dir = await mkdtemp(join(tmpdir(), 'struchkai-reader-live-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await authenticatedDesktop(app);
  await app.evaluate(
    ({ ipcMain }, payload) => {
      ipcMain.removeHandler('struchkai:auth');
      ipcMain.handle('struchkai:auth', (_e, action) =>
        action === 'account'
          ? { data: globalThis.fixtureUser }
          : action === 'reader-chapter'
            ? { data: payload.chapter }
            : action === 'reader-page'
              ? { data: { image: payload.image } }
              : { data: { saved: true } },
      );
    },
    {
      chapter: {
        chapterId: id,
        pageCount: chapter.pages.length,
        page: 0,
        credits: chapter.credits,
        language: chapter.language,
        externalUrl: null,
      },
      image:
        'data:' +
        image.contentType +
        ';base64,' +
        image.bytes.toString('base64'),
    },
  );
  const opened = app.waitForEvent('window');
  await main.evaluate(
    (id) =>
      globalThis.struchkaiWindows.open({
        kind: 'reader',
        title: 'Comprobación real MangaDex',
        chapterId: id,
      }),
    id,
  );
  const page = await opened;
  await page.getByRole('img', { name: 'Página 1', exact: true }).waitFor();
  await page.waitForFunction(
    () => globalThis.document.querySelector('img')?.naturalWidth > 1,
  );
  console.info(
    JSON.stringify({
      provider: 'mangadex',
      chapterId: id,
      pages: chapter.pages.length,
      credits: chapter.credits,
      downloadedBytes: image.bytes.length,
      decodedInElectron: true,
      identity: 'fixture explicit; live provider and image',
    }),
  );
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
