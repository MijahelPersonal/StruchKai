import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright';
import { authenticatedDesktop } from './fixtures/session.mjs';
const dir = await mkdtemp(join(tmpdir(), 'struchkai-windows-'));
let app;
try {
  app = await electron.launch({
    args: ['--user-data-dir=' + dir, 'apps/desktop'],
  });
  const main = await app.firstWindow();
  const denied = await main.evaluate(() =>
    globalThis.struchkaiWindows.open({ kind: 'player', title: 'Unauthorized' }),
  );
  assert.ok(denied.error);
  assert.equal(app.windows().length, 1);
  await authenticatedDesktop(app);
  const open = async (request) => {
    const created = app.waitForEvent('window');
    const reply = await main.evaluate(
      (r) => globalThis.struchkaiWindows.open(r),
      request,
    );
    assert.equal(reply.data, true);
    return created;
  };
  const player = await open({ kind: 'player', title: 'Prueba' });
  await player
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  assert.equal(
    (
      await main.evaluate(() =>
        globalThis.struchkaiWindows.open({ kind: 'player', title: 'Prueba' }),
      )
    ).data,
    true,
  );
  assert.equal(app.windows().length, 2);
  await main.getByRole('button', { name: 'Manga', exact: true }).click();
  await main
    .getByRole('region', { name: 'Catálogo externo', exact: true })
    .waitFor();
  assert.equal(await player.locator('video').count(), 1);
  const reader = await open({
    kind: 'reader',
    title: 'Manga de prueba',
    number: 1,
    language: 'es',
  });
  await reader.getByRole('region', { name: 'Lector de manga' }).waitFor();
  assert.equal(app.windows().length, 3);
  const recursive = await player.evaluate(() =>
    globalThis.struchkaiWindows.open({
      kind: 'reader',
      title: 'Unauthorized child',
    }),
  );
  assert.ok(recursive.error);
  const secure = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().every((w) => {
      const p = w.webContents.getLastWebPreferences();
      return (
        p.contextIsolation && p.sandbox && p.webSecurity && !p.nodeIntegration
      );
    }),
  );
  assert.ok(secure);
  const closed = player.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#player'))
      .close(),
  );
  await closed;
  const reopened = await open({ kind: 'player', title: 'Reabierto' });
  await reopened
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  assert.equal(app.windows().length, 3);
  await main
    .getByRole('button', { name: 'Cerrar sesión', exact: true })
    .click();
  await main
    .getByRole('button', { name: 'Iniciar sesión', exact: true })
    .waitFor();
  assert.equal(app.windows().length, 1);
  assert.ok(
    (
      await main.evaluate(() =>
        globalThis.struchkaiWindows.open({ kind: 'reader', title: 'Denied' }),
      )
    ).error,
  );
  await authenticatedDesktop(app);
  const bound = await open({ kind: 'player', title: 'Perfil vinculado' });
  await bound
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  await app.evaluate(() => {
    globalThis.fixtureUser = {
      ...globalThis.fixtureUser,
      profileId: '22222222-2222-4222-8222-222222222222',
    };
  });
  const changed = bound.waitForEvent('close');
  await bound
    .evaluate(() => globalThis.struchkaiWindows.context())
    .catch(() => undefined);
  await changed;
  assert.equal(
    app.windows().length,
    1,
    'Changing profile must close private windows',
  );
  const unavailable = await open({
    kind: 'player',
    title: 'Conexión interrumpida',
  });
  await unavailable
    .getByRole('region', { name: 'Reproductor', exact: true })
    .waitFor();
  await app.evaluate(() => {
    globalThis.fixtureWindows.account = async () => {
      throw new Error('Fixture offline');
    };
  });
  const disconnected = unavailable.waitForEvent('close');
  await unavailable
    .evaluate(() => globalThis.struchkaiWindows.context())
    .catch(() => undefined);
  await disconnected;
  assert.equal(
    app.windows().length,
    1,
    'A failed session validation must close private windows',
  );
  console.info(
    'Ventanas: acceso denegado sin sesión, singleton, catálogo simultáneo, lector, aislamiento, cierre/reapertura, logout, cambio de perfil y validación de sesión caída aprobados (identidad fixture explícita).',
  );
} finally {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}
