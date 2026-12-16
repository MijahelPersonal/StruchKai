import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
import { authenticatedDesktop } from './fixtures/session.mjs';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-progress-window-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await authenticatedDesktop(app);
  await app.evaluate(({ ipcMain }) => {
    globalThis.progressVersion = 0;
    globalThis.staleSaves = 0;
    globalThis.progressSnapshot = null;
    globalThis.progressEvents = 0;
    globalThis.savedPreferences = null;
    ipcMain.removeHandler('struchkai:auth');
    ipcMain.handle('struchkai:auth', async (_e, action, value) => {
      if (action === 'player-save') {
        if (value.expectedVersion !== globalThis.progressVersion) {
          globalThis.staleSaves++;
          return { error: 'Version conflict', code: 'CONFLICT' };
        }
        await new Promise((r) => setTimeout(r, 150));
        globalThis.progressSnapshot = {
          ...value,
          version: ++globalThis.progressVersion,
        };
        globalThis.progressEvents++;
        return { data: { saved: true, version: globalThis.progressVersion } };
      }
      if (action === 'player-progress')
        return { data: globalThis.progressSnapshot };
      if (action === 'player-preferences')
        return { data: globalThis.savedPreferences };
      if (action === 'player-set-preferences') {
        globalThis.savedPreferences = value;
        return { data: value };
      }
      return action === 'account'
        ? { data: globalThis.fixtureUser }
        : { data: [] };
    });
  });
  const request = {
    kind: 'player',
    title: 'Episodio propio',
    episodeId: '11111111-1111-4111-8111-111111111111',
    number: 1,
  };
  const open = async () => {
    const created = app.waitForEvent('window');
    await main.evaluate((r) => globalThis.struchkaiWindows.open(r), request);
    const p = await created;
    await p.getByRole('region', { name: 'Reproductor', exact: true }).waitFor();
    return p;
  };
  let page = await open();
  const data = await page.evaluate(async () => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d'),
      stream = c.captureStream(10),
      chunks = [];
    const recorder = new globalThis.MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp8',
    });
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.start();
    const timer = setInterval(() => {
      ctx.fillStyle = 'blue';
      ctx.fillRect(0, 0, 160, 90);
    }, 100);
    await new Promise((r) => setTimeout(r, 3000));
    await new Promise((r) => {
      recorder.onstop = r;
      recorder.stop();
    });
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  const choose = async (p) => {
    await p
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'own.webm',
        mimeType: 'video/webm',
        buffer: Buffer.from(data),
      });
    await p.waitForFunction(
      () => globalThis.document.querySelector('video').readyState >= 2,
    );
  };
  await choose(page);
  await page.getByRole('slider', { name: 'Volumen' }).fill('0.5');
  await page.getByRole('button', { name: 'Guardar preferencias' }).click();
  await page
    .getByText('Preferencias guardadas para este perfil', { exact: true })
    .waitFor();
  await page.locator('video').evaluate((v) => {
    v.currentTime = 1.3;
  });
  const closed = page.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#player'))
      .close(),
  );
  await closed;
  const snapshot = await app.evaluate(() => globalThis.progressSnapshot);
  assert.equal(snapshot.episodeId, request.episodeId);
  assert.ok(snapshot.positionSeconds >= 1.2);
  assert.ok(snapshot.durationSeconds > 2);
  page = await open();
  await choose(page);
  await page.waitForFunction(
    () => globalThis.document.querySelector('video').currentTime >= 1.2,
  );
  assert.equal(await page.locator('video').evaluate((v) => v.volume), 0.5);
  // Selecting multiple local files must not silently associate the second file with the first episode.
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      ['one.webm', 'two.webm'].map((name) => ({
        name,
        mimeType: 'video/webm',
        buffer: Buffer.from(data),
      })),
    );
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector('h3')?.textContent === 'one.webm' &&
      globalThis.document.querySelector('video').readyState >= 2,
  );
  await page.getByLabel('Siguiente automático', { exact: true }).check();
  await page
    .getByRole('button', { name: 'Reproducir / Pausar', exact: true })
    .click();
  await page
    .waitForFunction(
      () =>
        globalThis.document.querySelector('h3')?.textContent === 'two.webm' &&
        !globalThis.document.querySelector('video').paused,
      {},
      { timeout: 12000 },
    )
    .catch(async (error) => {
      console.info(
        await page.locator('video').evaluate((v) => ({
          paused: v.paused,
          ended: v.ended,
          time: v.currentTime,
          duration: v.duration,
          title: globalThis.document.querySelector('h3')?.textContent,
        })),
      );
      throw error;
    });
  assert.equal(
    await page
      .getByPlaceholder('UUID del episodio (requiere sesión)')
      .inputValue(),
    '',
  );
  assert.equal(
    await app.evaluate(() => globalThis.staleSaves),
    0,
    'Serialized client saves must use the last server version',
  );
  console.info(
    'Progreso de ventana: asociación automática, guardado esperado al cerrar, restauración, preferencias y siguiente automático aprobados con repositorio IPC ficticio; PostgreSQL se prueba por separado.',
  );
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
