import { lazy, Suspense, useEffect, useState } from 'react';
import {
  parseMediaWindowRequest,
  type MediaWindowRequest,
} from '@struchkai/contracts';
const Player = lazy(() =>
  import('./player/Player.js').then((m) => ({ default: m.Player })),
);
declare global {
  interface Window {
    struchkaiWindows?: {
      open(
        input: MediaWindowRequest,
      ): Promise<{ data?: unknown; error?: string }>;
      context(): Promise<{ data?: unknown; error?: string }>;
      onClosing(flush: () => Promise<void>): () => void;
    };
  }
}
export function MediaWindow() {
  const [context, setContext] = useState<MediaWindowRequest | null>(null);
  const [message, setMessage] = useState('Verificando sesión…');
  useEffect(() => {
    let active = true;
    void window.struchkaiWindows
      ?.context()
      .then((reply) => {
        if (!active) return;
        if (reply.error || !reply.data) {
          setMessage(reply.error ?? 'Sin contexto autorizado');
          return;
        }
        setContext(parseMediaWindowRequest(reply.data));
      })
      .catch(() => {
        if (active) setMessage('No se pudo verificar la sesión');
      });
    const timer = setInterval(() => {
      void window.struchkaiWindows?.context().catch(() => undefined);
    }, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  if (!context)
    return (
      <main>
        <h1>StruchKai</h1>
        <p role="status">{message}</p>
      </main>
    );
  return (
    <main>
      <h1>{context.title}</h1>
      {context.number !== undefined && (
        <p>
          {context.kind === 'player' ? 'Episodio' : 'Capítulo'} {context.number}
        </p>
      )}
      {context.kind === 'player' ? (
        <Suspense fallback={<p>Cargando reproductor…</p>}>
          <Player context={context} />
        </Suspense>
      ) : (
        <section aria-label="Lector de manga">
          <h2>Lectura de manga</h2>
          <p>
            Sin páginas con autorización de lectura. Esta ventana prepara el
            lector; no descarga capítulos.
          </p>
          <p>Idioma: {context.language ?? 'No informado'}</p>
          <p>
            Progreso de lectura y navegación entre capítulos pendientes del
            lector definitivo.
          </p>
        </section>
      )}
    </main>
  );
}
