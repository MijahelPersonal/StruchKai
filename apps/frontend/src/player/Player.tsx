import { useEffect, useMemo, useRef, useState } from 'react';
import {
  parsePlayerPreferences,
  type PlayerPreferences,
  type MediaWindowRequest,
  type DirectMediaSource,
} from '@struchkai/contracts';
import { subtitleToVtt } from '@struchkai/playback';
import { MediaEngine } from './engine.js';
import { openMediaFiles, localHls, type LocalEpisode } from './files.js';
export function Player({ context }: { context?: MediaWindowRequest }) {
  const video = useRef<HTMLVideoElement>(null),
    engine = useRef<MediaEngine | null>(null),
    cleanup = useRef<() => void>(() => {});
  const [episodes, setEpisodes] = useState<LocalEpisode[]>([]),
    [index, setIndex] = useState(0),
    [message, setMessage] = useState(
      context?.remote
        ? 'Consultando fuentes del episodio…'
        : 'Elige archivos propios o con permiso de reproducción.',
    ),
    [position, setPosition] = useState(0),
    [duration, setDuration] = useState(0),
    [auto, setAuto] = useState(false),
    [revision, setRevision] = useState(0),
    [subtitle, setSubtitle] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<PlayerPreferences>({
    volume: 1,
    muted: false,
    speed: 1,
    subtitleLanguage: null,
    autoplayNext: false,
  });
  const preferencesVersion = useRef<number | undefined>(undefined);
  const [syncRevision, setSyncRevision] = useState(0);
  const autoplayPending = useRef(false);
  const choiceGeneration = useRef(0);
  const [remoteSources, setRemoteSources] = useState<DirectMediaSource[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [loadingSources, setLoadingSources] = useState(false);
  const remote = remoteSources.find((source) => source.id === sourceId);
  const remoteSubtitle = remote?.subtitles.find(
    (track) => track.language === preferences.subtitleLanguage,
  );

  useEffect(() => {
    let live = true;
    void window.struchkaiAuth
      ?.run('player-preferences')
      .then((reply) => {
        if (live) preferencesVersion.current = reply.version;
        if (live && reply.data && !Array.isArray(reply.data)) {
          const p = parsePlayerPreferences(reply.data);
          setPreferences(p);
          setAuto(p.autoplayNext);
        }
      })
      .catch(() => {
        if (live)
          setMessage(
            'Preferencias no disponibles; se usan los valores iniciales',
          );
      });
    return () => {
      live = false;
    };
  }, [syncRevision]);
  useEffect(() => {
    if (video.current) {
      video.current.volume = preferences.volume;
      video.current.muted = preferences.muted;
      video.current.playbackRate = preferences.speed;
    }
  }, [preferences]);
  const active = useMemo(
    () =>
      remote
        ? {
            id: remote.id,
            name: `${remote.server} · ${remote.language ?? 'Idioma sin informar'} · ${remote.height ? remote.height + 'p' : 'Resolución sin informar'}`,
            url: remote.url,
            format: remote.format,
          }
        : episodes[index],
    [remote, episodes, index],
  );
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const episodeId = active
    ? remote
      ? (context?.episodeId ?? '')
      : (bindings[active.id] ?? (index === 0 ? context?.episodeId : '') ?? '')
    : '';
  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(
    () =>
      window.struchkaiWindows?.onClosing(async () => {
        video.current?.pause();
        await saveRef.current();
        engine.current?.destroy();
        cleanup.current();
      }),
    [],
  );
  const subtitleRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (subtitleRef.current) URL.revokeObjectURL(subtitleRef.current);
    },
    [],
  );
  useEffect(() => {
    const v = video.current;
    if (!v || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(episodeId))
      return;
    let stopped = false,
      ready = false,
      version: number | undefined;
    let queue = Promise.resolve();
    let queuedKey: string | undefined;
    const save = (): Promise<void> => {
      if (!ready || !v.duration || !Number.isFinite(v.duration))
        return Promise.resolve();
      const snapshot = {
        episodeId,
        eventId: crypto.randomUUID(),
        positionSeconds: Math.min(v.currentTime, v.duration),
        durationSeconds: v.duration,
        completed: v.ended || v.currentTime / v.duration >= 0.95,
      };
      const key = JSON.stringify([
        snapshot.episodeId,
        snapshot.positionSeconds,
        snapshot.durationSeconds,
        snapshot.completed,
      ]);
      if (key === queuedKey) return queue;
      queuedKey = key;
      queue = queue
        .catch(() => {})
        .then(async () => {
          if (!ready) return;
          const reply = await window.struchkaiAuth?.run('player-save', {
            ...snapshot,
            ...(version === undefined ? {} : { expectedVersion: version }),
          });
          if (reply?.error) {
            if (reply.code === 'CONFLICT') ready = false;
            if (!stopped) setMessage(reply.error);
          } else if (
            reply?.data &&
            typeof reply.data === 'object' &&
            'version' in reply.data &&
            typeof reply.data.version === 'number'
          )
            version = reply.data.version;
        })
        .catch(() => {
          if (!stopped)
            setMessage(
              'No se pudo guardar el progreso. Vuelve a cargar el estado central si el problema continúa.',
            );
        });
      return queue;
    };
    saveRef.current = save;
    let resume: number | undefined;
    const restore = () => {
      if (!stopped && resume !== undefined && Number.isFinite(v.duration)) {
        v.currentTime = Math.min(resume, v.duration);
        resume = undefined;
      }
    };
    v.addEventListener('loadedmetadata', restore);
    void window.struchkaiAuth
      ?.run('player-progress', episodeId)
      .then((reply) => {
        if (stopped || reply.error) return;
        ready = true;
        if (reply.data === null) version = 0;
        if (reply.data) {
          const p = reply.data as {
            version?: number;
            positionSeconds: number;
            completed: boolean;
          };
          version = p.version;
          if (!p.completed) {
            resume = p.positionSeconds;
            if (v.readyState >= 1) restore();
          }
        }
      })
      .catch(() => {
        if (!stopped) setMessage('No se pudo restaurar el progreso');
      });
    const timer = setInterval(save, 15000);
    v.addEventListener('pause', save);
    v.addEventListener('ended', save);
    return () => {
      void save();
      saveRef.current = async () => {};
      v.removeEventListener('loadedmetadata', restore);
      stopped = true;
      clearInterval(timer);
      v.removeEventListener('pause', save);
      v.removeEventListener('ended', save);
    };
  }, [episodeId, active, syncRevision]);
  useEffect(() => {
    if (!video.current) return;
    const instance = new MediaEngine(
      video.current,
      () => setRevision((v) => v + 1),
      setMessage,
    );
    engine.current = instance;
    return () => {
      instance.destroy();
      cleanup.current();
    };
  }, []);
  useEffect(() => {
    if (!active || !engine.current) return;
    try {
      engine.current.load(active.url, active.format);
      setMessage('Preparado');
    } catch (error) {
      setMessage(String(error));
    }
    return () => engine.current?.destroy();
  }, [active]);
  const loadSources = useRef<(refresh?: boolean) => Promise<void>>(
    async () => {},
  );
  loadSources.current = async (refresh = false) => {
    const generation = ++choiceGeneration.current;
    if (refresh && remote) {
      video.current?.pause();
      await saveRef.current();
    }
    if (generation !== choiceGeneration.current) return;
    setLoadingSources(true);
    setMessage('Consultando fuentes del episodio…');
    try {
      const reply = await window.struchkaiAuth?.run(
        'player-sources',
        refresh ? true : undefined,
      );
      if (generation !== choiceGeneration.current) return;
      if (reply?.error) throw new Error(reply.error);
      const sources = Array.isArray(reply?.data)
        ? (reply.data as DirectMediaSource[])
        : [];
      if (refresh && sources.some((source) => source.id === sourceId))
        autoplayPending.current = true;
      setRemoteSources(sources);
      setMessage(
        sources.length
          ? 'Selecciona una versión disponible.'
          : 'No hay fuentes directas autorizadas para este episodio.',
      );
    } catch (error) {
      if (generation === choiceGeneration.current)
        setMessage(
          error instanceof Error
            ? error.message
            : 'No se pudieron consultar las fuentes',
        );
    } finally {
      if (generation === choiceGeneration.current) setLoadingSources(false);
    }
  };
  useEffect(() => {
    if (context?.remote) void loadSources.current();
    return () => {
      choiceGeneration.current++;
    };
  }, [context?.episodeId, context?.remote]);
  async function selectSource(value: string) {
    const generation = ++choiceGeneration.current;
    video.current?.pause();
    await saveRef.current();
    if (generation !== choiceGeneration.current) return;
    setLoadingSources(false);
    setEpisodes([]);
    autoplayPending.current = Boolean(value);
    setSourceId(value);
  }
  async function choose(files: File[]) {
    const generation = ++choiceGeneration.current;
    video.current?.pause();
    await saveRef.current();
    if (generation !== choiceGeneration.current) return;
    autoplayPending.current = false;
    engine.current?.destroy();
    cleanup.current();
    setEpisodes([]);
    setSourceId('');
    setLoadingSources(false);
    setBindings({});
    let revoke = () => {};
    try {
      const opened = openMediaFiles(files);
      revoke = opened.revoke;
      cleanup.current = revoke;
      const hls = await localHls(files, opened.map, opened.urls);
      if (generation !== choiceGeneration.current) {
        revoke();
        return;
      }
      setEpisodes([...opened.episodes, ...hls]);
      setIndex(0);
    } catch (error) {
      revoke();
      if (generation === choiceGeneration.current) setMessage(String(error));
    }
  }
  const seek = (delta: number) => {
    if (video.current && Number.isFinite(video.current.duration))
      video.current.currentTime = Math.min(
        video.current.duration,
        Math.max(0, video.current.currentTime + delta),
      );
  };
  const play = () => {
    const v = video.current;
    if (v)
      void (v.paused ? v.play() : Promise.resolve(v.pause())).catch(() =>
        setMessage('Pulsa reproducir para iniciar el vídeo'),
      );
  };
  const qualities = engine.current?.qualities() ?? [],
    audio = engine.current?.audio() ?? [];
  void revision;
  return (
    <section aria-label="Reproductor">
      <h2>Reproductor StruchKai</h2>
      <button
        disabled={!episodeId}
        onClick={() => setSyncRevision((v) => v + 1)}
      >
        Releer progreso central
      </button>
      {context?.remote && (
        <>
          <label>
            Servidor, idioma y calidad{' '}
            <select
              value={sourceId}
              disabled={loadingSources || !remoteSources.length}
              onChange={(event) => void selectSource(event.target.value)}
            >
              <option value="">Seleccionar fuente</option>
              {remoteSources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.server} · {source.language ?? 'Idioma sin informar'} ·{' '}
                  {source.height
                    ? source.height + 'p'
                    : 'Resolución sin informar'}
                </option>
              ))}
            </select>
          </label>{' '}
          <button
            disabled={loadingSources}
            onClick={() => void loadSources.current(true)}
          >
            Actualizar fuentes
          </button>
          {remote && (
            <p>
              {remote.attribution} ·{' '}
              {remote.licenseUrl.includes('/3.0/')
                ? 'CC BY-SA 3.0'
                : 'CC BY-SA 4.0'}
            </p>
          )}
          {remote && remote.subtitles.length > 0 && (
            <label>
              Subtítulos disponibles{' '}
              <select
                value={remoteSubtitle?.language ?? ''}
                onChange={(event) =>
                  setPreferences({
                    ...preferences,
                    subtitleLanguage: event.target.value || null,
                  })
                }
              >
                <option value="">Desactivados</option>
                {remote.subtitles.map((track) => (
                  <option key={track.language} value={track.language}>
                    {new Intl.DisplayNames(['es'], { type: 'language' }).of(
                      track.language,
                    ) ?? track.language}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      <button
        disabled={!active}
        onClick={() => {
          if (remote) {
            void loadSources.current(true);
            return;
          }
          if (active) {
            engine.current?.load(active.url, active.format);
            setMessage('Fuente local recargada. Pulsa reproducir.');
          }
        }}
      >
        Reintentar fuente
      </button>
      <p>{message}</p>
      <label>
        Archivos multimedia autorizados{' '}
        <input
          type="file"
          multiple
          accept=".mp4,.webm,.m3u8,.ts,.m4s,.aac,.mp3"
          onChange={(event) =>
            void choose(Array.from(event.target.files ?? []))
          }
        />
      </label>
      <p>
        Para HLS selecciona juntos manifest y segmentos locales sin cifrar. No
        se aceptan enlaces externos dentro del manifest.
      </p>
      <h3>{active?.name ?? 'Sin fuente autorizada seleccionada'}</h3>
      <label>
        ID del episodio del catálogo para guardar progreso{' '}
        <input
          value={episodeId}
          disabled={
            !active || Boolean(remote || (index === 0 && context?.episodeId))
          }
          onChange={(event) => {
            if (active)
              setBindings({ ...bindings, [active.id]: event.target.value });
          }}
          placeholder="UUID del episodio (requiere sesión)"
        />
      </label>
      <video
        ref={video}
        controls
        playsInline
        preload="metadata"
        crossOrigin={remote ? 'anonymous' : undefined}
        aria-label="Vídeo"
        style={{ width: '100%', maxHeight: 520, background: '#111' }}
        onTimeUpdate={() => setPosition(video.current?.currentTime ?? 0)}
        onDurationChange={() =>
          setDuration(
            Number.isFinite(video.current?.duration)
              ? video.current!.duration
              : 0,
          )
        }
        onCanPlay={() => {
          if (autoplayPending.current && video.current) {
            autoplayPending.current = false;
            void video.current
              .play()
              .catch(() =>
                setMessage(
                  'Pulsa reproducir para continuar con el siguiente episodio',
                ),
              );
          }
        }}
        onWaiting={() => setMessage('Almacenando en búfer…')}
        onPlaying={() => setMessage('Reproduciendo')}
        onPause={() => setMessage('En pausa')}
        onError={() =>
          setMessage(
            'Formato no compatible, archivo dañado o fuente no disponible',
          )
        }
        onEnded={() => {
          if (!remote && auto && index + 1 < episodes.length) {
            autoplayPending.current = true;
            setIndex(index + 1);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === ' ') {
            event.preventDefault();
            play();
          }
          if (event.key === 'ArrowRight') seek(10);
          if (event.key === 'ArrowLeft') seek(-10);
        }}
      >
        {remoteSubtitle && (
          <track
            key={remoteSubtitle.url}
            kind="subtitles"
            src={remoteSubtitle.url}
            srcLang={remoteSubtitle.language}
            label={remoteSubtitle.language}
            default
          />
        )}
        {subtitle && !remoteSubtitle && (
          <track
            key={subtitle}
            kind="subtitles"
            src={subtitle}
            label="Subtítulo local"
            default
          />
        )}
      </video>
      <p>
        {Math.floor(position)} / {Math.floor(duration)} segundos
      </p>
      <button disabled={!active} onClick={play}>
        Reproducir / Pausar
      </button>
      <button disabled={!active} onClick={() => seek(-10)}>
        −10 s
      </button>
      <button disabled={!active} onClick={() => seek(10)}>
        +10 s
      </button>
      <button
        disabled={!active}
        onClick={() => {
          if (video.current) video.current.currentTime = 0;
        }}
      >
        Reiniciar
      </button>
      <button
        disabled={!active}
        onClick={() =>
          void video.current
            ?.requestFullscreen()
            .catch(() => setMessage('Pantalla completa no disponible'))
        }
      >
        Pantalla completa
      </button>
      <button
        disabled={!active || !document.pictureInPictureEnabled}
        onClick={() =>
          void video.current
            ?.requestPictureInPicture()
            .catch(() => setMessage('Picture-in-Picture no disponible'))
        }
      >
        Picture-in-Picture
      </button>
      <label>
        Volumen{' '}
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={preferences.volume}
          onChange={(event) => {
            setPreferences({
              ...preferences,
              volume: Number(event.target.value),
            });
          }}
        />
      </label>
      <button
        onClick={() => {
          setPreferences({ ...preferences, muted: !preferences.muted });
        }}
      >
        Silenciar
      </button>
      <label>
        Velocidad{' '}
        <select
          value={preferences.speed}
          onChange={(event) => {
            setPreferences({
              ...preferences,
              speed: Number(event.target.value),
            });
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((speed) => (
            <option key={speed}>{speed}</option>
          ))}
        </select>
      </label>
      <label>
        Calidad{' '}
        <select
          disabled={!qualities.length}
          defaultValue="-1"
          onChange={(event) =>
            engine.current?.quality(Number(event.target.value))
          }
        >
          <option value="-1">Automática / original</option>
          {qualities.map((q) => (
            <option key={q.index} value={q.index}>
              {q.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Audio{' '}
        <select
          disabled={!audio.length}
          onChange={(event) =>
            engine.current?.setAudio(Number(event.target.value))
          }
        >
          {audio.length ? (
            audio.map((a) => (
              <option key={a.index} value={a.index}>
                {a.label}
              </option>
            ))
          ) : (
            <option>Sin pistas alternativas informadas</option>
          )}
        </select>
      </label>
      <label>
        WebVTT local{' '}
        <input
          type="file"
          accept=".vtt,.srt"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file || file.size > 1024 * 1024) return;
            void file
              .text()
              .then((text) => {
                const vtt = subtitleToVtt(text);
                if (subtitleRef.current)
                  URL.revokeObjectURL(subtitleRef.current);
                const url = URL.createObjectURL(
                  new Blob([vtt], { type: 'text/vtt' }),
                );
                subtitleRef.current = url;
                setSubtitle(url);
              })
              .catch(() => setMessage('Subtítulo inválido'));
          }}
        />
      </label>
      <button
        disabled={!subtitle}
        onClick={() => {
          if (video.current)
            for (const track of video.current.textTracks)
              track.mode = track.mode === 'showing' ? 'disabled' : 'showing';
        }}
      >
        Activar / desactivar subtítulos
      </button>
      <button
        onClick={() =>
          void window.struchkaiAuth
            ?.run('player-set-preferences', {
              ...preferences,
              autoplayNext: auto,
              ...(preferencesVersion.current === undefined
                ? {}
                : { expectedVersion: preferencesVersion.current }),
            })
            .then((reply) => {
              if (
                reply.data &&
                typeof reply.data === 'object' &&
                'version' in reply.data &&
                typeof reply.data.version === 'number'
              )
                preferencesVersion.current = reply.data.version;
              setMessage(
                reply.error ??
                  (reply.data
                    ? 'Preferencias guardadas para este perfil'
                    : 'Inicia sesión para guardar preferencias'),
              );
            })
            .catch(() => setMessage('No se pudieron guardar preferencias'))
        }
      >
        Guardar preferencias
      </button>
      <label>
        Fuente disponible{' '}
        <select aria-label="Fuente de reproducción" disabled={!active}>
          <option>
            {active
              ? 'Archivo local autorizado'
              : 'Sin reproducción autorizada seleccionada'}
          </option>
        </select>
      </label>
      <label>
        Episodio{' '}
        <select
          disabled={!episodes.length}
          value={index}
          onChange={(event) => setIndex(Number(event.target.value))}
        >
          {episodes.map((episode, i) => (
            <option key={episode.id} value={i}>
              {episode.name}
            </option>
          ))}
        </select>
      </label>
      <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
        Anterior
      </button>
      <button
        disabled={index + 1 >= episodes.length}
        onClick={() => setIndex(index + 1)}
      >
        Siguiente
      </button>
      <label>
        <input
          type="checkbox"
          checked={auto}
          onChange={(event) => setAuto(event.target.checked)}
        />
        Siguiente automático
      </label>
      <button
        onClick={() => {
          void saveRef.current().finally(() => {
            engine.current?.destroy();
            cleanup.current();
            setEpisodes([]);
            setMessage('Reproductor cerrado');
          });
        }}
      >
        Cerrar reproductor
      </button>
    </section>
  );
}
