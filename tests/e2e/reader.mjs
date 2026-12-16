import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { authenticatedDesktop } from './fixtures/session.mjs';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-reader-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await authenticatedDesktop(app);
  await app.evaluate(({ ipcMain }) => {
    globalThis.readerPage = 0;
    ipcMain.removeHandler('struchkai:auth');
    ipcMain.handle('struchkai:auth', (_e, action, value) => {
      if (action === 'account') return { data: globalThis.fixtureUser };
      if (action === 'reader-history')
        return {
          data: [
            {
              chapterId: '11111111-1111-4111-8111-111111111111',
              title: 'Manga fixture',
              number: 1,
              language: 'en',
              page: globalThis.readerPage,
            },
          ],
        };
      if (action === 'reader-chapter')
        return {
          data: {
            chapterId: value,
            pageCount: 2,
            page: globalThis.readerPage,
            credits: ['Grupo ficticio'],
            language: 'en',
            externalUrl: null,
          },
        };
      if (action === 'reader-page')
        return {
          data: {
            image:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVZkAAAAASUVORK5CYII=',
          },
        };
      if (action === 'reader-save') {
        globalThis.readerPage = value.page;
        return { data: { saved: true } };
      }
      return { data: [] };
    });
  });
  await main.getByRole('button', { name: 'Manga', exact: true }).click();
  const opened = app.waitForEvent('window');
  await main
    .getByRole('button', { name: 'Continuar capítulo', exact: true })
    .click();
  const page = await opened;
  await page.getByRole('img', { name: 'Página 1', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Página siguiente' }).click();
  await page.getByRole('img', { name: 'Página 2', exact: true }).waitFor();
  await page.waitForFunction(
    () => globalThis.document.querySelector('img')?.naturalWidth > 0,
  );
  assert.equal(await app.evaluate(() => globalThis.readerPage), 1);
  await app.evaluate(() => globalThis.fixtureWindows.notifyProgress('reading'));
  await main.getByText(/Página 2/).waitFor();
  const closed = page.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#reader'))
      .close(),
  );
  await closed;
  const reopened = app.waitForEvent('window');
  await main.evaluate(() =>
    globalThis.struchkaiWindows.open({
      kind: 'reader',
      title: 'Manga fixture',
      chapterId: '11111111-1111-4111-8111-111111111111',
      number: 1,
    }),
  );
  const restored = await reopened;
  await restored.getByRole('img', { name: 'Página 2', exact: true }).waitFor();
  console.info(
    'Lector Electron: imagen decodificada, navegación, créditos, cierre y restauración aprobados con fixture explícito.',
  );
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
