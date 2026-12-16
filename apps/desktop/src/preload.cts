import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld(
  'desktopInfo',
  Object.freeze({ platform: process.platform }),
);

contextBridge.exposeInMainWorld(
  'struchkaiCatalog',
  Object.freeze({
    run: (action: string, input?: unknown) =>
      ipcRenderer.invoke('struchkai:catalog', action, input),
  }),
);

contextBridge.exposeInMainWorld(
  'struchkaiAuth',
  Object.freeze({
    run: (action: string, value?: unknown) =>
      ipcRenderer.invoke('struchkai:auth', action, value),
  }),
);

contextBridge.exposeInMainWorld(
  'struchkaiWindows',
  Object.freeze({
    open: (input: unknown) =>
      ipcRenderer.invoke('struchkai:windows', 'open', input),
    context: () => ipcRenderer.invoke('struchkai:windows', 'context'),
    onProgressChanged: (callback: (kind: 'watch' | 'reading') => void) => {
      const listener = (_event: Electron.IpcRendererEvent, kind: unknown) => {
        if (kind === 'watch' || kind === 'reading') callback(kind);
      };
      ipcRenderer.on('struchkai:progress-changed', listener);
      return () =>
        ipcRenderer.removeListener('struchkai:progress-changed', listener);
    },
    onClosing: (flush: () => Promise<void>) => {
      const listener = () => {
        void Promise.resolve()
          .then(flush)
          .finally(() => ipcRenderer.send('struchkai:window-flushed'));
      };
      ipcRenderer.on('struchkai:window-closing', listener);
      return () =>
        ipcRenderer.removeListener('struchkai:window-closing', listener);
    },
  }),
);
