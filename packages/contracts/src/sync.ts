import { ContractError, parseUuid } from './index.js';
export interface SyncSnapshot<T> {
  version: number;
  value: T | null;
}
export interface SyncReceipt {
  saved: true;
  version: number;
  replayed: boolean;
}
export function parseVersion(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 2147483646
  )
    throw new ContractError('INVALID_PARAMETERS', 'Versión inválida');
  return value;
}
export function parseReadingProgress(input: unknown, strict = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ContractError('INVALID_PARAMETERS', 'Progreso inválido');
  const v = input as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) => !['chapterId', 'page', 'eventId', 'expectedVersion'].includes(k),
    ) ||
    !Number.isInteger(v.page) ||
    Number(v.page) < 0 ||
    Number(v.page) > 499
  )
    throw new ContractError('INVALID_PARAMETERS', 'Página inválida');
  if (strict && (v.eventId === undefined || v.expectedVersion === undefined))
    throw new ContractError(
      'INVALID_PARAMETERS',
      'Evento y versión requeridos',
    );
  return {
    chapterId: parseUuid(v.chapterId),
    page: v.page as number,
    ...(v.eventId === undefined ? {} : { eventId: parseUuid(v.eventId) }),
    ...(v.expectedVersion === undefined
      ? {}
      : { expectedVersion: parseVersion(v.expectedVersion) }),
  };
}
