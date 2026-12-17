import { app, ipcMain, safeStorage, shell, type BrowserWindow } from 'electron';
import * as oidc from 'openid-client';
import { createServer } from 'node:http';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
const redirect = 'http://127.0.0.1:43821/oidc/callback';
const clientId = 'struchkai-desktop';
class SyncConflictError extends Error {}
type Action =
  | 'reader-history'
  | 'reader-external'
  | 'reader-chapter'
  | 'reader-page'
  | 'reader-save'
  | 'player-sources'
  | 'player-resolve'
  | 'player-title'
  | 'player-save'
  | 'player-progress'
  | 'player-history'
  | 'player-preferences'
  | 'player-set-preferences'
  | 'bot-list'
  | 'bot-follow'
  | 'bot-unfollow'
  | 'bot-notifications'
  | 'bot-read'
  | 'cancel'
  | 'login'
  | 'register'
  | 'recover'
  | 'verify'
  | 'account'
  | 'sessions'
  | 'update'
  | 'revoke'
  | 'logout'
  | 'manage'
  | 'library'
  | 'favorite'
  | 'add';
export function registerAuth(
  window: BrowserWindow,
  rendererUrl: string,
  smoke = false,
  lifecycle?: {
    trusted(event: Electron.IpcMainInvokeEvent): boolean;
    invalidate(): void;
    progress(kind: 'watch' | 'reading'): void;
    beforeLogout(): Promise<void>;
    playerEpisode(event: Electron.IpcMainInvokeEvent): string | undefined;
    attachMedia(event: Electron.IpcMainInvokeEvent, data: unknown): unknown;
  },
) {
  const issuer = new URL(
    process.env.STRUCHKAI_OIDC_ISSUER ??
      'http://127.0.0.1:8083/realms/struchkai',
  );
  const api = new URL(process.env.STRUCHKAI_API_URL ?? 'http://127.0.0.1:3100');
  const local = (url: URL) =>
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  for (const url of [issuer, api])
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (!app.isPackaged && local(url) && url.protocol === 'http:')
      )
    )
      throw new Error('Configuración de acceso inválida');
  const file = join(app.getPath('userData'), 'oidc-session.bin');
  const canStore = () =>
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' ||
      safeStorage.getSelectedStorageBackend() !== 'basic_text');
  let tokens: { access_token: string; refresh_token?: string } | undefined;
  let config: oidc.Configuration | undefined;
  let running = false;
  let loggingOut = false;
  let pendingGrant: AbortController | undefined;
  async function configuration() {
    return (config ??= await oidc.discovery(
      issuer,
      clientId,
      undefined,
      oidc.None(),
      issuer.protocol === 'http:'
        ? { execute: [oidc.allowInsecureRequests], timeout: 8 }
        : { timeout: 8 },
    ));
  }
  async function remember() {
    if (tokens?.refresh_token && canStore())
      await writeFile(file, safeStorage.encryptString(tokens.refresh_token), {
        mode: 0o600,
      });
  }
  async function grant(mode: 'login' | 'register' | 'recover') {
    const cfg = await configuration();
    const verifier = oidc.randomPKCECodeVerifier(),
      state = oidc.randomState(),
      nonce = oidc.randomNonce();
    const authorization = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: redirect,
      scope: 'openid profile email',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
      prompt: 'login',
    });
    if (mode === 'register') {
      authorization.pathname = authorization.pathname.replace(
        /\/auth$/,
        '/registrations',
      );
      authorization.searchParams.delete('prompt');
    }
    const server = createServer();
    const controller = new AbortController();
    pendingGrant = controller;
    const abort = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(180000),
    ]);
    let accepted = false;
    try {
      const callback = await new Promise<URL>((resolve, reject) => {
        server.once('error', reject);
        abort.addEventListener(
          'abort',
          () => reject(new Error('Acceso cancelado o vencido')),
          { once: true },
        );
        server.on('request', (request, response) => {
          const url = new URL('http://127.0.0.1:43821' + (request.url ?? '/'));
          if (
            request.method !== 'GET' ||
            request.headers.host !== '127.0.0.1:43821' ||
            url.pathname !== '/oidc/callback' ||
            url.searchParams.get('state') !== state
          ) {
            response.writeHead(404).end();
            return;
          }
          if (accepted || abort.aborted) {
            response.writeHead(410).end();
            return;
          }
          accepted = true;
          response
            .writeHead(200, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              Connection: 'close',
            })
            .end('Vuelve a StruchKai para ver el resultado.');
          server.close();
          resolve(url);
        });
        server.listen(43821, '127.0.0.1', () => {
          void shell.openExternal(authorization.href).catch(reject);
        });
      });
      pendingGrant = undefined;
      tokens = await oidc.authorizationCodeGrant(cfg, callback, {
        pkceCodeVerifier: verifier,
        expectedState: state,
        expectedNonce: nonce,
        idTokenExpected: true,
      });
      await remember();
    } finally {
      pendingGrant = undefined;
      server.close();
      server.closeAllConnections();
    }
  }
  let refreshing: Promise<boolean> | undefined;
  function refresh(): Promise<boolean> {
    if (loggingOut) return Promise.resolve(false);
    return (refreshing ??= refreshOnce().finally(() => {
      refreshing = undefined;
    }));
  }
  async function refreshOnce() {
    let refreshToken = tokens?.refresh_token;
    if (!refreshToken && canStore()) {
      const data = await readFile(file).catch(() => undefined);
      if (data) refreshToken = safeStorage.decryptString(data);
    }
    if (!refreshToken) {
      lifecycle?.invalidate();
      return false;
    }
    try {
      tokens = await oidc.refreshTokenGrant(
        await configuration(),
        refreshToken,
      );
      tokens.refresh_token ??= refreshToken;
      await remember();
      return true;
    } catch (error) {
      if (
        !(error instanceof oidc.ResponseBodyError) ||
        error.error !== 'invalid_grant'
      )
        throw error;
      tokens = undefined;
      lifecycle?.invalidate();
      await rm(file, { force: true });
      return false;
    }
  }
  async function call(
    route: string,
    method = 'GET',
    body?: unknown,
    timeoutMs = 8000,
  ) {
    if (!tokens && !(await refresh())) return null;
    const send = () =>
      fetch(new URL('/v1/' + route, api), {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Authorization: 'Bearer ' + tokens?.access_token,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let response = await send();
    if (response.status === 401 && (await refresh())) response = await send();
    if (response.status === 401) {
      tokens = undefined;
      lifecycle?.invalidate();
      await rm(file, { force: true });
      return null;
    }
    if (response.status === 403) {
      lifecycle?.invalidate();
      throw new Error('Verifica tu correo o revisa los permisos de la cuenta');
    }
    if (response.status === 409)
      throw new SyncConflictError(
        'El estado cambió en otro dispositivo. Vuelve a cargar el progreso antes de guardar.',
      );
    if (!response.ok) throw new Error('No se pudo completar la operación');
    return response.status === 204
      ? true
      : (response.json() as Promise<unknown>);
  }
  ipcMain.handle(
    'struchkai:auth',
    async (event, action: Action, value: unknown) => {
      if (
        !(
          lifecycle?.trusted(event) ??
          (event.sender === window.webContents &&
            event.senderFrame === window.webContents.mainFrame &&
            event.senderFrame.url === rendererUrl)
        ) ||
        (event.sender !== window.webContents &&
          ![
            'account',
            'reader-external',
            'reader-chapter',
            'reader-page',
            'reader-save',
            'player-save',
            'player-sources',
            'player-progress',
            'player-history',
            'player-preferences',
            'player-set-preferences',
          ].includes(action))
      )
        return { error: 'Operación no disponible' };
      if (smoke)
        return action === 'account'
          ? { data: null }
          : { error: 'Operación no disponible' };
      if (action === 'cancel') {
        pendingGrant?.abort();
        return { data: Boolean(pendingGrant) };
      }
      if (
        typeof action === 'string' &&
        (action.startsWith('player-') || action.startsWith('reader-'))
      ) {
        const deadline = Date.now() + 9000;
        while (running && !loggingOut && Date.now() < deadline)
          await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (action === 'logout') {
        if (loggingOut) return { error: 'Operación no disponible' };
        await lifecycle?.beforeLogout();
        lifecycle?.invalidate();
        loggingOut = true;
        await refreshing?.catch(() => false);
        pendingGrant?.abort();
        while (running) await new Promise((resolve) => setTimeout(resolve, 50));
      } else if (loggingOut || running)
        return { error: 'Operación no disponible' };
      running = true;
      try {
        switch (action) {
          case 'reader-history':
            return { data: await call('reader/history') };
          case 'reader-external': {
            if (
              typeof value !== 'string' ||
              !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
            )
              throw new Error('Capítulo inválido');
            const chapter = (await call('reader/chapters/' + value)) as {
              externalUrl?: string;
            } | null;
            if (!chapter?.externalUrl) throw new Error('Sin sitio oficial');
            const url = new URL(chapter.externalUrl);
            if (
              url.protocol !== 'https:' ||
              url.username ||
              url.password ||
              url.port ||
              ![
                'kodansha.us',
                'mangaplus.shueisha.co.jp',
                'www.viz.com',
                'viz.com',
              ].includes(url.hostname)
            )
              throw new Error('Editor externo no admitido todavía');
            await shell.openExternal(url.href);
            return { data: true };
          }
          case 'reader-chapter':
            if (
              typeof value !== 'string' ||
              !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
            )
              throw new Error('Capítulo inválido');
            return { data: await call('reader/chapters/' + value) };
          case 'reader-page': {
            const v = value as { chapterId?: unknown; page?: unknown };
            if (
              !v ||
              typeof v.chapterId !== 'string' ||
              !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
                v.chapterId,
              ) ||
              !Number.isInteger(v.page) ||
              Number(v.page) < 0 ||
              Number(v.page) > 499
            )
              throw new Error('Página inválida');
            return {
              data: await call(
                'reader/chapters/' + v.chapterId + '/pages/' + v.page,
              ),
            };
          }
          case 'reader-save': {
            const data = await call('reader/progress', 'PUT', value);
            if (data) lifecycle?.progress('reading');
            return { data };
          }
          case 'player-sources': {
            const episodeId = lifecycle?.playerEpisode(event);
            if (!episodeId || (value !== undefined && value !== true))
              throw new Error('Fuente fuera del episodio activo');
            const sources = await call(
              'playback/sources/' +
                episodeId +
                (value === true ? '?refresh=true' : ''),
              'GET',
              undefined,
              15000,
            );
            if (lifecycle?.playerEpisode(event) !== episodeId)
              return { error: 'La ventana de reproducción cambió' };
            return { data: lifecycle?.attachMedia(event, sources ?? []) };
          }
          case 'player-resolve':
          case 'player-title':
            if (
              typeof value !== 'string' ||
              value.length > 80 ||
              !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
            )
              throw new Error('Identificador inválido');
            return {
              data: await call(
                (action === 'player-resolve'
                  ? 'playback/episodes/'
                  : 'playback/titles/') + value,
              ),
            };
          case 'player-save': {
            const data = await call('playback/progress', 'PUT', value);
            if (data) lifecycle?.progress('watch');
            return { data };
          }
          case 'player-preferences': {
            const snapshot = (await call('sync/preferences')) as {
              value: unknown;
              version: number;
            } | null;
            return {
              data: snapshot?.value ?? null,
              version: snapshot?.version,
            };
          }
          case 'player-set-preferences': {
            if (
              value &&
              typeof value === 'object' &&
              'expectedVersion' in value
            ) {
              const { expectedVersion, ...preferences } = value as Record<
                string,
                unknown
              >;
              return {
                data: await call('sync/preferences', 'PUT', {
                  expectedVersion,
                  value: preferences,
                }),
              };
            }
            return { data: await call('playback/preferences', 'PUT', value) };
          }
          case 'player-history':
            return { data: await call('playback/history') };
          case 'player-progress':
            if (
              typeof value !== 'string' ||
              !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
            )
              throw new Error('Episodio inválido');
            return { data: await call('playback/progress/' + value) };
          case 'bot-list':
            return { data: await call('automation/subscriptions') };
          case 'bot-notifications':
            return { data: await call('automation/notifications') };
          case 'bot-follow': {
            if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value))
              throw new Error('Anime inválido');
            return {
              data: await call('automation/subscriptions', 'POST', {
                provider: 'kitsu',
                externalId: value,
              }),
            };
          }
          case 'bot-unfollow':
          case 'bot-read': {
            if (
              typeof value !== 'string' ||
              !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
            )
              throw new Error('Identificador inválido');
            return {
              data: await call(
                action === 'bot-read'
                  ? 'automation/notifications/' + value + '/read'
                  : 'automation/subscriptions/' + value,
                action === 'bot-read' ? 'PATCH' : 'DELETE',
              ),
            };
          }
          case 'login':
          case 'register':
            await grant(action);
            return { data: await call('account') };
          case 'recover':
            await grant('recover');
            return { data: await call('account') };
          case 'verify':
            await grant('login');
            return { data: await call('account') };
          case 'manage': {
            const url = new URL(issuer.href + '/account/');
            await shell.openExternal(url.href);
            return { data: true };
          }
          case 'account':
            return { data: await call('account') };
          case 'library':
          case 'favorite':
          case 'add': {
            const account = (await call('account')) as { slug?: string } | null;
            if (!account?.slug || !/^profile-[0-9a-f-]{36}$/.test(account.slug))
              return { data: null };
            const base = 'library/' + account.slug;
            if (action === 'library')
              return { data: await call(base + '?limit=100') };
            if (!value || typeof value !== 'object')
              throw new Error('Entrada inválida');
            const { kind, id, favorite } = value as Record<string, unknown>;
            if (
              (kind !== 'anime' && kind !== 'manga') ||
              typeof id !== 'string' ||
              id.length > 80 ||
              !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
            )
              throw new Error('Entrada inválida');
            if (action === 'add')
              return { data: await call(base + '/' + kind + '/' + id, 'PUT') };
            if (typeof favorite !== 'boolean')
              throw new Error('Favorito inválido');
            return {
              data: await call(base + '/' + kind + '/' + id, 'PATCH', {
                favorite,
              }),
            };
          }
          case 'sessions':
            return { data: await call('account/sessions') };
          case 'update':
            if (
              !value ||
              typeof value !== 'object' ||
              JSON.stringify(value).length > 1500
            )
              throw new Error('Perfil inválido');
            return { data: await call('account', 'PATCH', value) };
          case 'revoke':
            if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value))
              throw new Error('Sesión inválida');
            return { data: await call('account/sessions/' + value, 'DELETE') };
          case 'logout': {
            try {
              await call('account/sessions/current', 'DELETE');
            } finally {
              const refreshToken = tokens?.refresh_token;
              tokens = undefined;
              await rm(file, { force: true });
              if (refreshToken)
                await oidc.tokenRevocation(
                  await configuration(),
                  refreshToken,
                  { token_type_hint: 'refresh_token' },
                );
            }
            return { data: true };
          }
        }
        return { error: 'Operación desconocida' };
      } catch (error) {
        if (error instanceof SyncConflictError)
          return { error: error.message, code: 'CONFLICT' };
        if (action === 'account') lifecycle?.invalidate();
        return {
          error:
            'La operación falló. Revisa el servicio local, tu correo o el estado de la sesión.',
        };
      } finally {
        running = false;
        if (action === 'logout') loggingOut = false;
      }
    },
  );
  return {
    account: () => (loggingOut ? Promise.resolve(null) : call('account')),
  };
}
