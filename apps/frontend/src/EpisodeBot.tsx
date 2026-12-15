import { useState } from 'react';
import type {
  EpisodeSubscription,
  EpisodeNotification,
} from '@struchkai/contracts';
export function EpisodeBot({ onOpen }: { onOpen?: (mediaId: string) => void }) {
  const [targets, setTargets] = useState<EpisodeSubscription[]>([]),
    [notifications, setNotifications] = useState<EpisodeNotification[]>([]),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  async function load(action?: string, id?: string) {
    setBusy(true);
    try {
      const bridge = window.struchkaiAuth;
      if (!bridge)
        throw new Error('Abre Electron para gestionar tu seguimiento');
      if (action) {
        const r = await bridge.run(action, id);
        if (r.error) throw new Error(r.error);
      }
      const list = await bridge.run('bot-list'),
        news = await bridge.run('bot-notifications');
      if (list.error || news.error) throw new Error(list.error ?? news.error);
      if (!list.data) throw new Error('Inicia sesión para consultar el bot');
      setTargets(list.data as EpisodeSubscription[]);
      setNotifications((news.data as { items: EpisodeNotification[] }).items);
      setMessage('Seguimientos actualizados');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Bot no disponible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Bot de episodios">
      <h2>Bot de episodios</h2>
      <p>
        Sigue un anime desde su ficha Kitsu. Comprueba publicaciones cada 30
        minutos mientras el worker esté activo. La primera consulta establece el
        historial sin generar avisos. No reproduce ni descarga vídeos.
      </p>
      <button disabled={busy} onClick={() => void load()}>
        Consultar seguimientos y novedades
      </button>
      <p role="status">{message}</p>
      <ul>
        {targets.map((target) => (
          <li key={target.id}>
            {target.title} ·{' '}
            {target.baselineComplete
              ? 'Seguimiento activo'
              : 'Estableciendo historial'}{' '}
            · Trabajo: {target.jobState ?? 'pendiente de worker'} · Próxima
            consulta: {target.nextRunAt}{' '}
            {target.lastError ? ' · Error: ' + target.lastError : ''}{' '}
            <button
              disabled={busy}
              onClick={() => void load('bot-unfollow', target.id)}
            >
              Dejar de seguir
            </button>
          </li>
        ))}
      </ul>
      <h3>Novedades recientes</h3>
      <ul>
        {notifications.map((item) => (
          <li key={item.id}>
            {item.payload.title} · Episodio{' '}
            {item.payload.episode ?? 'sin número'} · {item.payload.episodeTitle}{' '}
            · Publicado según Kitsu · Reproducción no disponible{' '}
            <button onClick={() => onOpen?.(item.payload.mediaId)}>
              Abrir ficha del anime
            </button>
            {item.readAt ? (
              ' · Leído'
            ) : (
              <button
                disabled={busy}
                onClick={() => void load('bot-read', item.id)}
              >
                Marcar leído
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
