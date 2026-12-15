import { authenticatedDesktop } from './fixtures/session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-player-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await authenticatedDesktop(app);
  const created = app.waitForEvent('window', { predicate: (p) => p !== main });
  await main
    .getByRole('button', { name: 'Abrir reproductor de archivos autorizados' })
    .click();
  const page = await created;
  await page
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  const data = await page.evaluate(async () => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d');
    const stream = canvas.captureStream(10);
    const recorder = new globalThis.MediaRecorder(stream, {
        mimeType: 'video/webm;codecs=vp8',
      }),
      chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.start();
    const timer = setInterval(() => {
      context.fillStyle = 'blue';
      context.fillRect(0, 0, 160, 90);
      context.fillStyle = 'white';
      context.fillText(String(Date.now()), 5, 40);
    }, 100);
    await new Promise((r) => setTimeout(r, 1500));
    await new Promise((r) => {
      recorder.onstop = r;
      recorder.stop();
    });
    clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  const player = page.getByRole('region', { name: 'Reproductor' });
  await player
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'own-test.webm',
      mimeType: 'video/webm',
      buffer: Buffer.from(data),
    });
  const video = player.locator('video');
  await page.waitForFunction(
    () => globalThis.document.querySelector('video').readyState >= 2,
  );
  await player.getByRole('button', { name: 'Reproducir / Pausar' }).click();
  await page.waitForFunction(
    () => globalThis.document.querySelector('video').currentTime > 0.1,
  );
  await player.getByRole('button', { name: 'Reproducir / Pausar' }).click();
  assert.equal(await video.evaluate((v) => v.paused), true);
  await player.getByRole('slider', { name: 'Volumen' }).fill('0.5');
  assert.equal(await video.evaluate((v) => v.volume), 0.5);
  await player.getByRole('button', { name: 'Cerrar reproductor' }).click();
  assert.equal(await video.getAttribute('src'), null);
  console.info(
    'Vídeo WebM propio: decodificación real Electron, reproducción, pausa, volumen y limpieza aprobados',
  );
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
