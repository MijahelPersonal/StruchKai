import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
import { authenticatedDesktop } from './fixtures/session.mjs';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-formats-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await authenticatedDesktop(app);
  const created = app.waitForEvent('window');
  await main
    .getByRole('button', { name: 'Abrir reproductor de archivos autorizados' })
    .click();
  const page = await created;
  await page
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  const recording = await page.evaluate(async () => {
    const mime = ['video/mp4;codecs=avc1.42001E', 'video/mp4'].find((m) =>
      globalThis.MediaRecorder.isTypeSupported(m),
    );
    if (!mime) throw new Error('MP4 recording unsupported');
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext('2d'),
      stream = canvas.captureStream(15),
      chunks = [];
    const recorder = new globalThis.MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 150000,
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.start(500);
    const timer = setInterval(() => {
      ctx.fillStyle = 'green';
      ctx.fillRect(0, 0, 160, 90);
      ctx.fillStyle = 'white';
      ctx.fillText(String(Date.now()), 5, 40);
    }, 66);
    await new Promise((r) => setTimeout(r, 3000));
    await new Promise((r) => {
      recorder.onstop = r;
      recorder.stop();
    });
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  const mp4 = Buffer.from(recording);
  const input = page.locator('input[type=file]').first();
  const verify = async (label) => {
    await page.waitForFunction(
      () => globalThis.document.querySelector('video')?.readyState >= 2,
      {},
      { timeout: 15000 },
    );
    await page
      .getByRole('button', { name: 'Reproducir / Pausar', exact: true })
      .click();
    await page.waitForFunction(
      () => globalThis.document.querySelector('video').currentTime > 0.2,
      {},
      { timeout: 15000 },
    );
    assert.ok(await page.locator('video').evaluate((v) => v.videoWidth > 0));
    await page
      .getByRole('button', { name: 'Reproducir / Pausar', exact: true })
      .click();
    console.info(
      label +
        ': decodificación Electron real y avance del reloj aprobados; contenido original generado por canvas.',
    );
  };
  await input.setInputFiles({
    name: 'original.mp4',
    mimeType: 'video/mp4',
    buffer: mp4,
  });
  await verify('MP4 H264');
  await page
    .getByRole('button', { name: 'Pantalla completa', exact: true })
    .click();
  await page.waitForFunction(() =>
    Boolean(globalThis.document.fullscreenElement),
  );
  await page.evaluate(() => globalThis.document.exitFullscreen());
  await page.getByLabel('WebVTT local', { exact: true }).setInputFiles({
    name: 'own.vtt',
    mimeType: 'text/vtt',
    buffer: Buffer.from(
      'WEBVTT\n\n00:00.000 --> 00:02.000\nSubtítulo original\n',
    ),
  });
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector('video').textTracks[0]?.cues?.length >
      0,
  );
  await page
    .getByRole('button', { name: 'Activar / desactivar subtítulos' })
    .click();
  assert.equal(
    await page.locator('video').evaluate((v) => v.textTracks[0].mode),
    'disabled',
  );
  console.info('Pantalla completa y subtítulos WebVTT reales aprobados.');
  let boundary = -1;
  for (let offset = 0; offset + 8 <= mp4.length;) {
    const size = mp4.readUInt32BE(offset),
      type = mp4.toString('ascii', offset + 4, offset + 8);
    if (type === 'moof') {
      boundary = offset;
      break;
    }
    if (size < 8) break;
    offset += size;
  }
  assert.ok(boundary > 0, 'MediaRecorder must provide fragmented MP4');
  const playlist =
    '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-MAP:URI="init.m4s"\n#EXTINF:3.1,\nsegment.m4s\n#EXT-X-ENDLIST\n';
  await input.setInputFiles([
    {
      name: 'original.m3u8',
      mimeType: 'application/vnd.apple.mpegurl',
      buffer: Buffer.from(playlist),
    },
    {
      name: 'init.m4s',
      mimeType: 'video/mp4',
      buffer: mp4.subarray(0, boundary),
    },
    {
      name: 'segment.m4s',
      mimeType: 'video/mp4',
      buffer: mp4.subarray(boundary),
    },
  ]);
  await verify('HLS fMP4 sin cifrado');
  await page
    .getByRole('button', { name: 'Reintentar fuente', exact: true })
    .click();
  await verify('Recuperación HLS local');
  await input.setInputFiles({
    name: 'broken.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('invalid media'),
  });
  await page
    .getByText('Formato no compatible, archivo dañado o fuente no disponible', {
      exact: true,
    })
    .waitFor();
  await input.setInputFiles({
    name: 'original.mp4',
    mimeType: 'video/mp4',
    buffer: mp4,
  });
  await verify('Recuperación tras archivo dañado');
  // A slow old manifest must not replace a more recent explicit file selection.
  await page.evaluate(() => {
    const text = globalThis.File.prototype.text;
    globalThis.File.prototype.text = async function () {
      if (this.name.endsWith('.m3u8'))
        await new Promise((r) => setTimeout(r, 500));
      return text.call(this);
    };
  });
  await input.setInputFiles([
    {
      name: 'slow.m3u8',
      mimeType: 'application/vnd.apple.mpegurl',
      buffer: Buffer.from(playlist),
    },
    {
      name: 'init.m4s',
      mimeType: 'video/mp4',
      buffer: mp4.subarray(0, boundary),
    },
    {
      name: 'segment.m4s',
      mimeType: 'video/mp4',
      buffer: mp4.subarray(boundary),
    },
  ]);
  await input.setInputFiles({
    name: 'latest.mp4',
    mimeType: 'video/mp4',
    buffer: mp4,
  });
  await page.waitForFunction(
    () => globalThis.document.querySelector('h3')?.textContent === 'latest.mp4',
  );
  await page.waitForTimeout(700);
  assert.equal(await page.locator('h3').textContent(), 'latest.mp4');
  await verify('Selección multimedia concurrente');
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
