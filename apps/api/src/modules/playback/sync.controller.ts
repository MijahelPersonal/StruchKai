import { Controller, Get, Put, Body, Param, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import {
  parseProgress,
  parseReadingProgress,
  parseUuid,
  parseVersion,
  parsePlayerPreferences,
  ContractError,
} from '@struchkai/contracts';
import {
  ProgressStore,
  ProgressNotFound,
  SyncConflict,
} from '@struchkai/database';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/sync')
export class SyncController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
  ) {}
  private async profile(req: IncomingMessage) {
    return (await this.identity.selectedProfile(req)).profileId;
  }
  private async canonical(id: string) {
    const r = await this.database.connection!.pool.query<{ id: string }>(
      "SELECT r.chapter_id AS id FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers p ON p.id=m.provider_id WHERE p.slug='mangadex' AND r.external_key=$1 AND r.chapter_id IS NOT NULL LIMIT 1",
      [id],
    );
    if (!r.rowCount)
      throw new ApiFailure(404, 'NOT_FOUND', 'Capítulo no encontrado');
    return r.rows[0].id;
  }
  @Get('watch/:id') async watch(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
  ) {
    const profile = await this.profile(req);
    const r = await this.database.connection!.pool.query<{
      version: number;
      positionSeconds: number;
      durationSeconds: number;
      completed: boolean;
      updatedAt: Date;
    }>(
      'SELECT version,position_seconds AS "positionSeconds",duration_seconds::float8 AS "durationSeconds",completed,updated_at AS "updatedAt" FROM watch_progress WHERE profile_id=$1 AND delivery_id=$2',
      [profile, parseUuid(id)],
    );
    const v = r.rows[0];
    return { version: v?.version ?? 0, value: v ?? null };
  }
  @Put('watch') async saveWatch(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      value = parseProgress(body);
    if (value.expectedVersion === undefined)
      throw new ContractError('INVALID_PARAMETERS', 'Versión requerida');
    try {
      return await new ProgressStore(this.database.connection!.pool).saveWatch(
        profile,
        value,
      );
    } catch (e) {
      this.failure(e);
    }
  }
  @Get('reading/:id') async reading(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
  ) {
    const profile = await this.profile(req),
      canonical = await this.canonical(parseUuid(id));
    const r = await this.database.connection!.pool.query<{
      version: number;
      page: number;
      chapterId: string;
      updatedAt: Date;
    }>(
      'SELECT version,page,external_chapter_id AS "chapterId",updated_at AS "updatedAt" FROM reading_progress WHERE profile_id=$1 AND delivery_id=$2',
      [profile, canonical],
    );
    const v = r.rows[0];
    return { version: v?.version ?? 0, value: v ?? null };
  }
  @Put('reading') async saveReading(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      v = parseReadingProgress(body, true),
      canonical = await this.canonical(v.chapterId);
    try {
      return await new ProgressStore(
        this.database.connection!.pool,
      ).saveReading(profile, canonical, v);
    } catch (e) {
      this.failure(e);
    }
  }
  @Get('preferences') async preferences(@Req() req: IncomingMessage) {
    const profile = await this.profile(req);
    const r = await this.database.connection!.pool.query<{
      version: number;
      value: unknown;
    }>(
      "SELECT preferences_version AS version,preferences->'player' AS value FROM user_profiles WHERE id=$1",
      [profile],
    );
    return r.rows[0];
  }
  @Put('preferences') async savePreferences(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new ContractError('INVALID_PARAMETERS', 'Preferencias inválidas');
    const v = body as Record<string, unknown>;
    if (Object.keys(v).some((k) => !['expectedVersion', 'value'].includes(k)))
      throw new ContractError('INVALID_PARAMETERS', 'Campo no admitido');
    const version = parseVersion(v.expectedVersion),
      preferences = parsePlayerPreferences(v.value);
    const r = await this.database.connection!.pool.query<{ version: number }>(
      "UPDATE user_profiles SET preferences=jsonb_set(preferences,'{player}',$2::jsonb,true),preferences_version=preferences_version+1 WHERE id=$1 AND preferences_version=$3 RETURNING preferences_version AS version",
      [profile, JSON.stringify(preferences), version],
    );
    if (!r.rowCount)
      throw new ApiFailure(
        409,
        'CONFLICT',
        'Las preferencias cambiaron en otro dispositivo',
      );
    return { saved: true, version: r.rows[0].version };
  }
  private failure(error: unknown): never {
    if (error instanceof SyncConflict)
      throw new ApiFailure(
        409,
        'CONFLICT',
        error.reason === 'event'
          ? 'El identificador de evento ya fue usado con otros datos'
          : 'El estado cambió en otro dispositivo. Consulta la versión actual',
      );
    if (error instanceof ProgressNotFound)
      throw new ApiFailure(404, 'NOT_FOUND', 'Episodio no encontrado');
    throw error;
  }
}
