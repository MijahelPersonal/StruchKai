/* global document */
import assert from 'node:assert/strict';

export async function exerciseDirectPlayback(desktop, window) {
  await window.getByRole('button', { name: 'Anime', exact: true }).click();
  await window.getByText('Fuentes y disponibilidad', { exact: true }).click();
  await window.getByLabel('Fuente', { exact: true }).selectOption('morevna');
  await window
    .getByLabel('Título o título alternativo', { exact: true })
    .fill('Morevna');
  await window.getByRole('button', { name: 'Buscar', exact: true }).click();
  await window.getByRole('button', { name: 'Morevna', exact: true }).click();
  const release = window.getByRole('listitem').filter({ hasText: 'Episode 3' });
  const pending = desktop.waitForEvent('window');
  await release
    .getByRole('button', { name: 'Elegir fuente y reproducir' })
    .click();
  const player = await pending;
  const source = player.getByLabel('Servidor, idioma y calidad');
  await source
    .locator('option')
    .filter({ hasText: 'en · 360p' })
    .first()
    .waitFor({ state: 'attached', timeout: 25000 });
  const options = await source
    .locator('option')
    .evaluateAll((items) =>
      items.map((item) => ({ id: item.value, label: item.textContent })),
    );
  const first = options.find((option) => option.label.includes('en · 360p'));
  const second = options.find((option) => option.label.includes('ru · 480p'));
  assert.ok(
    first && second,
    'Se necesitan variantes reales de idioma y resolución',
  );
  await player.locator('video').evaluate((el) => {
    el.muted = true;
  });
  await source.selectOption(first.id);
  await player.waitForFunction(
    () => {
      const v = document.querySelector('video');
      return (
        v?.currentSrc.startsWith('struchkai-media://catalog/') &&
        v.duration > 120 &&
        v.currentTime > 2
      );
    },
    {},
    { timeout: 30000 },
  );
  await player.getByLabel('Subtítulos disponibles').selectOption('es');
  await player.waitForFunction(
    () => document.querySelector('track[srclang=es]')?.track.cues?.length > 0,
    {},
    { timeout: 15000 },
  );
  await source.selectOption(second.id);
  await player.waitForFunction(
    () => {
      const v = document.querySelector('video');
      return v?.videoHeight === 480 && v.currentTime > 2 && !v.paused;
    },
    {},
    { timeout: 30000 },
  );
  const video = player.locator('video');
  await video.evaluate((el) => el.pause());
  await window.waitForFunction(
    async () => {
      const reply = await window.struchkaiAuth.run('player-history');
      return (
        Array.isArray(reply.data) &&
        reply.data.some(
          (item) => item.animeTitle === 'Morevna' && item.positionSeconds > 2,
        )
      );
    },
    {},
    { timeout: 15000, polling: 500 },
  );
  const closed = player.waitForEvent('close');
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#player'))
      ?.close(),
  );
  await closed;
  console.info(
    'MP4 remoto de Morevna reproducido dentro de Electron: subtítulos ES, cambio de variante EN 360p a RU 480p y progreso central comprobados.',
  );
}
