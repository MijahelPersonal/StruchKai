export const fixtureProfile = {
  profileId: '11111111-1111-4111-8111-111111111111',
  email: 'shell@example.test',
  displayName: 'Prueba',
  avatarUrl: null,
  preferences: {},
};
export async function authenticatedDesktop(desktop) {
  const window = await desktop.firstWindow();
  await window
    .getByRole('heading', { name: 'StruchKai', exact: true })
    .waitFor();
  await desktop.evaluate(async ({ ipcMain, BrowserWindow, app }, profile) => {
    const { WindowManager } = process
      .getBuiltinModule('module')
      .createRequire(app.getAppPath() + '/package.json')(
      app.getAppPath() + '/dist/windows.js',
    );
    ipcMain.removeHandler('struchkai:windows');
    const main = BrowserWindow.getAllWindows()[0];
    globalThis.fixtureUser = profile;
    globalThis.fixtureWindows = new WindowManager(
      main.webContents.session,
      main.webContents.getURL(),
      async () => globalThis.fixtureUser,
    );
    globalThis.fixtureWindows.attachMain(main);
    ipcMain.removeHandler('struchkai:auth');
    ipcMain.handle('struchkai:auth', async (_event, action) => {
      if (action === 'logout') {
        await globalThis.fixtureWindows.shutdown();
        globalThis.fixtureUser = null;
        return { data: true };
      }
      return action === 'account'
        ? { data: globalThis.fixtureUser }
        : { data: [] };
    });
  }, fixtureProfile);

  await window.reload();
  await window
    .getByRole('navigation', { name: 'Navegación principal' })
    .waitFor();
  await window.getByRole('button', { name: 'Anime', exact: true }).click();
  return window;
}
export async function authenticatedWeb(page) {
  await page.addInitScript((profile) => {
    globalThis.struchkaiAuth = {
      run: async (action) =>
        action === 'account' ? { data: profile } : { data: [] },
    };
  }, fixtureProfile);
}
