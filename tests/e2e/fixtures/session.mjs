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
  await desktop.evaluate(({ ipcMain }, profile) => {
    ipcMain.removeHandler('struchkai:auth');
    ipcMain.handle('struchkai:auth', async (_event, action) =>
      action === 'account' ? { data: profile } : { data: [] },
    );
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
