import { ContractError, parseExternalId } from './index.js';
export interface EpisodeSubscription {
  id: string;
  provider: 'kitsu';
  externalId: string;
  title: string;
  baselineComplete: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextRunAt: string;
  jobState: string | null;
}
export interface EpisodeNotification {
  id: string;
  createdAt: string;
  readAt: string | null;
  payload: {
    type: 'episode_published';
    title: string;
    mediaId: string;
    episode: number | null;
    episodeTitle: string | null;
    provider: 'kitsu';
    publishedAt: string;
    playback: 'unavailable';
  };
}
export function parseEpisodeSubscription(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Seguimiento inválido');
  const body = input as Record<string, unknown>;
  if (
    Object.keys(body).some(
      (key) => !['provider', 'externalId'].includes(key),
    ) ||
    body.provider !== 'kitsu'
  )
    throw new ContractError(
      'INVALID_PARAMETERS',
      'El bot de episodios admite únicamente Kitsu',
    );
  return {
    provider: 'kitsu' as const,
    externalId: parseExternalId('kitsu', body.externalId),
  };
}
export function parseUuid(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    throw new ContractError('INVALID_PARAMETERS', 'Identificador inválido');
  return value;
}
