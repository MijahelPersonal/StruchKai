import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
import { fixtureProfile } from './fixtures/session.mjs';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-shell-'));
let desktop;
try {
  desktop = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const window = await desktop.firstWindow();
  await window
    .getByRole('heading', { name: 'StruchKai', exact: true })
    .waitFor();
  await desktop.evaluate(({ ipcMain }, profile) => {
    globalThis.shellUser = null;
    globalThis.shellDelay = 400;
    globalThis.shellCatalogCalls = 0;
    ipcMain.removeHandler('struchkai:catalog');
    ipcMain.handle('struchkai:catalog', () => {
      globalThis.shellCatalogCalls++;
      return { data: [] };
    });
    ipcMain.removeHandler('struchkai:auth');
    ipcMain.handle('struchkai:auth', async (_e, action) => {
      if (action === 'account') {
        await new Promise((r) => setTimeout(r, globalThis.shellDelay));
        return { data: globalThis.shellUser };
      }
      if (action === 'login') {
        globalThis.shellUser = profile;
        return { data: profile };
      }
      if (action === 'logout') {
        await new Promise((resolve) => setTimeout(resolve, 500));
        globalThis.shellUser = null;
        return { data: true };
      }
      return { data: [] };
    });
  }, fixtureProfile);

  await window.reload();
  await window.getByText('Verificando sesión…', { exact: true }).waitFor();
  for (const name of ['Catálogo externo', 'Bot de episodios', 'Reproductor'])
    assert.equal(
      await window.getByRole('region', { name, exact: true }).count(),
      0,
    );
  await window
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .waitFor();
  assert.equal(await window.getByRole('navigation').count(), 0);
  assert.equal(await desktop.evaluate(() => globalThis.shellCatalogCalls), 0);
  await window
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .click();
  await window
    .getByRole('navigation', { name: 'Navegación principal' })
    .waitFor();
  assert.equal(
    await window
      .getByRole('button', { name: 'Iniciar sesión', exact: true })
      .count(),
    0,
  );
  await window.getByRole('button', { name: 'Novedades', exact: true }).click();
  await window
    .getByRole('region', { name: 'Bot de episodios', exact: true })
    .waitFor();
  assert.equal(
    await window
      .getByRole('region', { name: 'Catálogo externo', exact: true })
      .count(),
    0,
  );
  await window.reload();
  await window
    .getByRole('navigation', { name: 'Navegación principal' })
    .waitFor();
  await desktop.evaluate(() => {
    globalThis.shellUser = null;
  });
  await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')));
  await window
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .waitFor();
  assert.equal(await window.getByRole('navigation').count(), 0);
  await window
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .click();
  await window
    .getByRole('button', { name: 'Cerrar sesión', exact: true })
    .click();
  await window
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .waitFor();
  console.info(
    'Shell: carga sin filtraciones, acceso exclusivo, navegación, restauración, sesión revocada y logout aprobados con fixture IPC',
  );
} finally {
  await desktop?.close();
  await rm(dir, { recursive: true, force: true });
}
