import {
  BrowserWindow,
  shell,
  ipcMain,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron';
import {
  parseMediaWindowRequest,
  isProviderAttributionUrl,
  type MediaWindowRequest,
} from '@struchkai/contracts';
import { fileURLToPath } from 'node:url';

type Entry = {
  window: BrowserWindow;
  url: string;
  context?: MediaWindowRequest;
  profileId?: string;
};
/** One trusted renderer per role. Session credentials remain exclusively in auth.ts. */
export class WindowManager {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<BrowserWindow>>();
  private generation = 0;
  constructor(
    private readonly browserSession: Session,
    private readonly baseUrl: string,
    private readonly account: () => Promise<unknown>,
  ) {
    ipcMain.handle(
      'struchkai:windows',
      async (event, action: unknown, input: unknown) => {
        if (!this.trusted(event)) return { error: 'Operación no disponible' };
        try {
          const epoch = this.generation;
          const profile = (await this.account()) as {
            profileId?: string;
          } | null;
          if (!profile?.profileId || epoch !== this.generation) {
            this.invalidate();
            return { error: 'Inicia sesión para abrir esta ventana' };
          }
          const entry = [...this.entries.values()].find(
            (e) => e.window.webContents === event.sender,
          )!;
          if (entry.profileId && entry.profileId !== profile.profileId) {
            this.invalidate();
            return { error: 'El perfil cambió' };
          }
          if (action === 'context') return { data: entry.context ?? null };
          if (action !== 'open' || entry.context)
            return { error: 'Operación no disponible' };
          const request = parseMediaWindowRequest(input);
          await this.open(request, profile.profileId, epoch);
          return { data: true };
        } catch {
          if (action === 'context') this.invalidate();
          return {
            error:
              'No se pudo abrir la ventana privada. Comprueba la sesión y los servicios.',
          };
        }
      },
    );
  }
  trusted(event: IpcMainInvokeEvent) {
    return [...this.entries.values()].some(
      ({ window, url }) =>
        !window.isDestroyed() &&
        event.sender === window.webContents &&
        event.senderFrame === window.webContents.mainFrame &&
        event.senderFrame.url === url,
    );
  }
  playerEpisode(event: IpcMainInvokeEvent): string | undefined {
    const entry = this.entries.get('player');
    return entry?.window.webContents === event.sender && this.trusted(event)
      ? entry.context?.episodeId
      : undefined;
  }
  create(role: string, context?: MediaWindowRequest, profileId?: string) {
    const url = this.baseUrl + (context ? '#' + role : '');
    const window = new BrowserWindow({
      width: 1050,
      height: 740,
      minWidth: 640,
      minHeight: 480,
      title: context ? 'StruchKai · ' + context.title : 'StruchKai',
      webPreferences: {
        session: this.browserSession,
        preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (role === 'main' && isProviderAttributionUrl(url))
        void shell.openExternal(url).catch(() => undefined);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.on('closed', () => {
      if (this.entries.get(role)?.window === window) this.entries.delete(role);
    });
    this.entries.set(role, { window, url, context, profileId });
    return window;
  }
  attachMain(window: BrowserWindow) {
    this.entries.set('main', { window, url: this.baseUrl });
  }
  private async open(
    context: MediaWindowRequest,
    profileId: string,
    epoch: number,
  ): Promise<BrowserWindow> {
    const role = context.kind;
    const pending = this.pending.get(role);
    if (pending) {
      await pending;
      return this.open(context, profileId, epoch);
    }
    if (epoch !== this.generation) throw new Error('Sesión invalidada');
    const existing = this.entries.get(role);
    if (existing && !existing.window.isDestroyed()) {
      if (existing.profileId !== profileId) {
        this.invalidate();
        throw new Error('Perfil diferente');
      }
      // Reopening the same context preserves the active media and current position.
      if (JSON.stringify(existing.context) !== JSON.stringify(context)) {
        await this.flush(existing.window);
        if (epoch !== this.generation || existing.window.isDestroyed())
          throw new Error('Sesión invalidada');
        existing.context = context;
        await existing.window.loadURL(existing.url);
      }
      if (existing.window.isMinimized()) existing.window.restore();
      existing.window.show();
      existing.window.focus();
      return existing.window;
    }
    const loading = (async () => {
      const window = this.create(role, context, profileId);
      let closing = false;
      window.on('close', (event) => {
        if (closing) return;
        event.preventDefault();
        closing = true;
        void this.flush(window).finally(() => {
          if (!window.isDestroyed()) window.destroy();
        });
      });
      await window.loadURL(this.entries.get(role)!.url);
      if (epoch !== this.generation) {
        window.destroy();
        throw new Error('Sesión invalidada');
      }
      return window;
    })();
    this.pending.set(role, loading);
    try {
      return await loading;
    } finally {
      this.pending.delete(role);
    }
  }
  private flush(window: BrowserWindow): Promise<void> {
    if (
      window.isDestroyed() ||
      ![...this.entries.values()].some(
        (entry) => entry.window === window && Boolean(entry.context),
      )
    )
      return Promise.resolve();
    return new Promise((resolve) => {
      const channel = 'struchkai:window-flushed';
      const done = () => {
        clearTimeout(timer);
        ipcMain.removeListener(channel, ack);
        resolve();
      };
      const ack = (event: Electron.IpcMainEvent) => {
        if (
          event.sender === window.webContents &&
          event.senderFrame === window.webContents.mainFrame
        )
          done();
      };
      const timer = setTimeout(done, 10000);
      ipcMain.on(channel, ack);
      window.webContents.send('struchkai:window-closing');
    });
  }
  notifyProgress(kind: 'watch' | 'reading') {
    const main = this.entries.get('main')?.window;
    if (main && !main.isDestroyed())
      main.webContents.send('struchkai:progress-changed', kind);
  }
  invalidate() {
    this.generation++;
    for (const [role, entry] of this.entries)
      if (role !== 'main') {
        this.entries.delete(role);
        if (!entry.window.isDestroyed()) entry.window.destroy();
      }
  }
  async shutdown() {
    await Promise.all(
      [...this.entries]
        .filter(([role]) => role !== 'main')
        .map(([, e]) => this.flush(e.window)),
    );
    this.invalidate();
  }
}
