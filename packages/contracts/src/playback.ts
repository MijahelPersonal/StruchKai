import { parseVersion } from './sync.js';
import { ContractError, parseUuid } from './index.js';
export interface PlaybackProgress {
  episodeId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed: boolean;
  updatedAt: string;
}
export interface PlayerPreferences {
  volume: number;
  muted: boolean;
  speed: number;
  subtitleLanguage: string | null;
  autoplayNext: boolean;
}
export interface PlaybackSource {
  id: string;
  provider: string;
  episodeId: string;
  title: string;
  url: string;
  format: 'mp4' | 'webm' | 'hls';
  access: 'user_file' | 'provider_granted';
  expiresAt: string | null;
  subtitles: Array<{
    id: string;
    language: string;
    label: string;
    url: string;
  }>;
}
export function parseProgress(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Progreso inválido');
  const value = input as Record<string, unknown>;
  if (
    Object.keys(value).some(
      (k) =>
        ![
          'episodeId',
          'eventId',
          'positionSeconds',
          'durationSeconds',
          'completed',
          'expectedVersion',
        ].includes(k),
    )
  )
    throw new ContractError('INVALID_PARAMETERS', 'Campo no admitido');
  const {
    positionSeconds: position,
    durationSeconds: duration,
    completed,
  } = value;
  if (
    typeof position !== 'number' ||
    !Number.isFinite(position) ||
    position < 0 ||
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 86400 ||
    position > duration ||
    typeof completed !== 'boolean'
  )
    throw new ContractError(
      'INVALID_PARAMETERS',
      'Duración o posición inválidas',
    );
  return {
    episodeId: parseUuid(value.episodeId),
    eventId: parseUuid(value.eventId),
    positionSeconds: Math.floor(position),
    durationSeconds: duration,
    completed,
    ...(value.expectedVersion === undefined
      ? {}
      : { expectedVersion: parseVersion(value.expectedVersion) }),
  };
}
export function parsePlayerPreferences(input: unknown): PlayerPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Preferencias inválidas');
  const p = input as Record<string, unknown>;
  if (
    Object.keys(p).some(
      (k) =>
        ![
          'volume',
          'muted',
          'speed',
          'subtitleLanguage',
          'autoplayNext',
        ].includes(k),
    ) ||
    typeof p.volume !== 'number' ||
    !Number.isFinite(p.volume) ||
    p.volume < 0 ||
    p.volume > 1 ||
    typeof p.muted !== 'boolean' ||
    typeof p.speed !== 'number' ||
    ![0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(p.speed) ||
    typeof p.autoplayNext !== 'boolean' ||
    !(
      p.subtitleLanguage === null ||
      (typeof p.subtitleLanguage === 'string' &&
        /^[a-z]{2}(-[a-z]{2})?$/.test(p.subtitleLanguage))
    )
  )
    throw new ContractError('INVALID_PARAMETERS', 'Preferencias inválidas');
  return p as unknown as PlayerPreferences;
}

export interface MediaWindowRequest {
  kind: 'player' | 'reader';
  remote?: true;
  title: string;
  episodeId?: string;
  chapterId?: string;
  number?: number;
  language?: string;
}
export function parseMediaWindowRequest(input: unknown): MediaWindowRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Ventana inválida');
  const v = input as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) =>
        ![
          'kind',
          'remote',
          'title',
          'episodeId',
          'chapterId',
          'number',
          'language',
        ].includes(k),
    ) ||
    (v.kind !== 'player' && v.kind !== 'reader') ||
    (v.remote !== undefined &&
      (v.remote !== true ||
        v.kind !== 'player' ||
        v.episodeId === undefined)) ||
    typeof v.title !== 'string' ||
    !v.title.trim() ||
    v.title.length > 200 ||
    Array.from(v.title).some((char) => char.charCodeAt(0) < 32) ||
    (v.number !== undefined &&
      (typeof v.number !== 'number' ||
        !Number.isFinite(v.number) ||
        v.number < 0)) ||
    (v.language !== undefined &&
      (typeof v.language !== 'string' ||
        !/^[a-z]{2}(-[a-z]{2})?$/.test(v.language)))
  )
    throw new ContractError('INVALID_PARAMETERS', 'Ventana inválida');
  return {
    kind: v.kind as MediaWindowRequest['kind'],
    title: v.title.trim(),
    ...(v.remote === true ? { remote: true as const } : {}),
    ...(v.chapterId === undefined ? {} : { chapterId: parseUuid(v.chapterId) }),
    ...(v.episodeId === undefined ? {} : { episodeId: parseUuid(v.episodeId) }),
    ...(v.number === undefined ? {} : { number: v.number as number }),
    ...(v.language === undefined ? {} : { language: v.language as string }),
  };
}
