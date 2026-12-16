import { useEffect, useRef, useState } from 'react';
import { Account, type Profile } from './Account.js';
import { Catalog } from './Catalog.js';
import { EpisodeBot } from './EpisodeBot.js';
const sections = [
  'Inicio',
  'Anime',
  'Manga',
  'Biblioteca',
  'Novedades',
  'Historial',
  'Perfil',
  'Configuración',
] as const;
type Section = (typeof sections)[number];
type HistoryItem = {
  episodeId: string;
  title: string;
  animeTitle?: string;
  number?: number;
  positionSeconds: number;
  completed: boolean;
};
function validProfile(value: unknown): value is Profile {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Profile>;
  return (
    typeof p.email === 'string' &&
    typeof p.displayName === 'string' &&
    typeof p.profileId === 'string' &&
    Boolean(p.preferences) &&
    typeof p.preferences === 'object'
  );
}
export function App() {
  const [status, setStatus] = useState<
      'checking' | 'anonymous' | 'authenticated'
    >('checking'),
    [profile, setProfile] = useState<Profile | null>(null),
    [section, setSection] = useState<Section>('Inicio'),
    [message, setMessage] = useState(''),
    [localTitle, setLocalTitle] = useState<string | undefined>(undefined),
    [history, setHistory] = useState<HistoryItem[]>([]);
  const generation = useRef(0),
    checking = useRef(false);
  function accept(next: Profile | null) {
    generation.current++;
    setHistory([]);
    setLocalTitle(undefined);
    if (next && validProfile(next)) {
      setProfile(next);
      setStatus('authenticated');
      setMessage('');
    } else {
      setProfile(null);
      setStatus('anonymous');
      setHistory([]);
    }
    setSection('Inicio');
  }
  async function check(initial = false) {
    if (checking.current) return;
    checking.current = true;
    const token = generation.current;
    if (initial) setStatus('checking');
    try {
      const reply = await window.struchkaiAuth?.run('account');
      if (token !== generation.current) return;
      if (reply?.error === 'Operación no disponible' && !initial) return;
      if (reply?.error) {
        setMessage(reply.error);
        setProfile(null);
        setStatus('anonymous');
      } else if (validProfile(reply?.data)) {
        setProfile(reply.data);
        setStatus('authenticated');
      } else {
        setProfile(null);
        setStatus('anonymous');
      }
    } catch {
      if (token === generation.current) {
        setProfile(null);
        setStatus('anonymous');
        setMessage(
          'No se pudo verificar la sesión. Reintenta cuando el servicio esté disponible.',
        );
      }
    } finally {
      checking.current = false;
    }
  }
  useEffect(() => {
    void check(true);
    const timer = setInterval(() => void check(), 60000);
    const focus = () => void check();
    window.addEventListener('focus', focus);
    return () => {
      generation.current++;
      clearInterval(timer);
      window.removeEventListener('focus', focus);
    };
  }, []);
  useEffect(() => {
    setHistory([]);
    if (status !== 'authenticated') return;
    let live = true;
    void window.struchkaiAuth
      ?.run('player-history')
      .then((reply) => {
        if (live && Array.isArray(reply.data))
          setHistory(
            reply.data.filter(
              (row): row is HistoryItem =>
                Boolean(row) &&
                typeof row === 'object' &&
                typeof row.episodeId === 'string' &&
                typeof row.title === 'string' &&
                typeof row.positionSeconds === 'number',
            ),
          );
      })
      .catch(() => {
        if (live) setMessage('No se pudo consultar el historial');
      });
    return () => {
      live = false;
    };
  }, [status, profile?.profileId]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    return window.struchkaiWindows?.onProgressChanged?.((kind) => {
      if (kind !== 'watch') return;
      const epoch = generation.current;
      void window.struchkaiAuth
        ?.run('player-history')
        .then((reply) => {
          if (epoch === generation.current && Array.isArray(reply.data))
            setHistory(
              reply.data.filter(
                (v): v is HistoryItem =>
                  Boolean(v) &&
                  typeof v === 'object' &&
                  typeof v.episodeId === 'string' &&
                  typeof v.title === 'string' &&
                  typeof v.positionSeconds === 'number',
              ),
            );
        })
        .catch(() => undefined);
    });
  }, [status, profile?.profileId]);
  if (status === 'checking')
    return (
      <main>
        <h1>StruchKai</h1>
        <p role="status">Verificando sesión…</p>
      </main>
    );
  if (status !== 'authenticated' || !profile)
    return (
      <main>
        <h1>StruchKai</h1>
        <h2>Acceso</h2>
        <p>Inicia sesión para entrar en tu biblioteca.</p>
        <p role="status">{message || 'Sin sesión válida'}</p>
        <Account view="access" onProfile={accept} />
        <button onClick={() => void check(true)}>
          Reintentar comprobación de sesión
        </button>
      </main>
    );
  return (
    <main>
      <h1>StruchKai</h1>
      <header>
        <span>{profile.email}</span>
        <button
          onClick={() => {
            generation.current++;
            setStatus('checking');
            setProfile(null);
            setHistory([]);
            void window.struchkaiAuth
              ?.run('logout')
              .catch(() => undefined)
              .finally(() => accept(null));
          }}
        >
          Cerrar sesión
        </button>
      </header>
      <nav aria-label="Navegación principal">
        {sections.map((item) => (
          <button
            key={item}
            aria-current={section === item ? 'page' : undefined}
            onClick={() => {
              setSection(item);
              const requestGeneration = generation.current;
              if (item === 'Historial' || item === 'Inicio')
                void window.struchkaiAuth
                  ?.run('player-history')
                  .then((reply) => {
                    if (requestGeneration !== generation.current) return;
                    if (reply.data === null) accept(null);
                    else if (Array.isArray(reply.data))
                      setHistory(
                        reply.data.filter(
                          (row): row is HistoryItem =>
                            Boolean(row) &&
                            typeof row === 'object' &&
                            typeof row.title === 'string' &&
                            typeof row.episodeId === 'string' &&
                            typeof row.positionSeconds === 'number',
                        ),
                      );
                    else setMessage(reply.error ?? 'Historial no disponible');
                  })
                  .catch(() => {
                    if (requestGeneration === generation.current)
                      setMessage('No se pudo consultar el historial');
                  });
            }}
          >
            {item}
          </button>
        ))}
      </nav>
      <h2>{section}</h2>
      {section === 'Inicio' && (
        <p>
          Bienvenido, {profile.displayName}. Tu perfil está listo. Elige un
          apartado para continuar.
        </p>
      )}
      {section === 'Anime' && (
        <>
          <Catalog
            key={profile.profileId + (localTitle ?? 'anime')}
            initialKind="anime"
            localId={localTitle}
          />
          <button
            onClick={() =>
              void window.struchkaiWindows
                ?.open({ kind: 'player', title: 'Archivos autorizados' })
                .then((reply) =>
                  setMessage(
                    reply.error ?? 'Reproductor abierto en otra ventana',
                  ),
                )
            }
          >
            Abrir reproductor de archivos autorizados
          </button>
          <p role="status">{message}</p>
        </>
      )}
      {section === 'Manga' && (
        <>
          <Catalog key={profile.profileId + 'manga'} initialKind="manga" />
          <button
            onClick={() =>
              void window.struchkaiWindows
                ?.open({ kind: 'reader', title: 'Lector de manga' })
                .then((reply) =>
                  setMessage(reply.error ?? 'Lector abierto en otra ventana'),
                )
            }
          >
            Abrir ventana de lectura
          </button>
          <p role="status">{message}</p>
        </>
      )}
      {section === 'Biblioteca' && (
        <Account
          key={profile.profileId + 'library'}
          initialProfile={profile}
          onProfile={accept}
          view="library"
        />
      )}
      {section === 'Novedades' && (
        <EpisodeBot
          onOpen={(id) => {
            setLocalTitle(id);
            setSection('Anime');
          }}
        />
      )}
      {section === 'Perfil' && (
        <Account
          key={profile.profileId}
          initialProfile={profile}
          onProfile={accept}
        />
      )}
      {(section === 'Historial' || section === 'Inicio') && (
        <>
          <p role="status">{message}</p>
          {section === 'Inicio' && <h3>Continuar viendo</h3>}
          {!(
            section === 'Inicio'
              ? history.filter((item) => !item.completed)
              : history
          ).length ? (
            <p>No hay historial disponible.</p>
          ) : (
            <ul>
              {(section === 'Inicio'
                ? history.filter((item) => !item.completed)
                : history
              ).map((item) => (
                <li key={item.episodeId}>
                  {item.title || 'Episodio sin título'} ·{' '}
                  {Math.floor(item.positionSeconds)} segundos ·{' '}
                  {item.completed ? 'Visto' : 'En curso'}
                  <button
                    onClick={() =>
                      void window.struchkaiWindows
                        ?.open({
                          kind: 'player',
                          title: item.animeTitle ?? item.title ?? 'Anime',
                          episodeId: item.episodeId,
                          ...(item.number == null
                            ? {}
                            : { number: item.number }),
                        })
                        .then((reply) =>
                          setMessage(
                            reply.error ??
                              'Elige el archivo autorizado para continuar',
                          ),
                        )
                    }
                  >
                    Continuar con archivo autorizado
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {section === 'Configuración' && (
        <p>
          La configuración de idioma y cuenta está disponible en Perfil. Las
          preferencias del reproductor continúan en desarrollo.
        </p>
      )}
    </main>
  );
}
