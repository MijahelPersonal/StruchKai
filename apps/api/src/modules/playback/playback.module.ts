import { ProvidersModule } from '../providers/providers.module.js';
import { ExternalService } from '../providers/external.service.js';
import {
  ProgressStore,
  ProgressNotFound,
  SyncConflict,
} from '@struchkai/database';
import { SyncController } from './sync.controller.js';
import { ReaderController } from './reader.controller.js';
import {
  Module,
  Controller,
  Get,
  Put,
  Req,
  Body,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import {
  ContractError,
  parseProgress,
  parsePlayerPreferences,
  parseUuid,
  parseId,
} from '@struchkai/contracts';
import { IdentityModule } from '../identity/identity.module.js';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/playback')
class PlaybackController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
    private readonly external: ExternalService,
  ) {}
  private async profile(req: IncomingMessage) {
    return (await this.identity.selectedProfile(req)).profileId;
  }
  @Get('episodes/:slug') async episode(
    @Req() req: IncomingMessage,
    @Param('slug') slug: unknown,
  ) {
    await this.profile(req);
    const result = await this.database.connection!.pool.query(
      'SELECT e.id AS "episodeId",e.number::float8 AS number,e.season,e.title,a.title AS "animeTitle" FROM anime_episodes e JOIN anime a ON a.id=e.anime_id WHERE e.slug=$1',
      [parseId(slug)],
    );
    if (!result.rowCount)
      throw new ApiFailure(404, 'NOT_FOUND', 'Episodio no encontrado');
    return result.rows[0];
  }
  @Get('sources/:id') async sources(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
    @Query() query: Record<string, unknown>,
  ) {
    await this.profile(req);
    if (
      Object.keys(query).some((key) => key !== 'refresh') ||
      (query.refresh !== undefined && query.refresh !== 'true')
    )
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Consulta de fuentes inválida',
      );
    return this.external.directSources(parseUuid(id), query.refresh === 'true');
  }
  @Get('titles/:slug') async title(
    @Req() req: IncomingMessage,
    @Param('slug') slug: unknown,
  ) {
    await this.profile(req);
    const result = await this.database.connection!.pool.query(
      'SELECT p.slug AS provider,m.external_id AS id,m.namespace AS kind FROM provider_mappings m JOIN providers p ON p.id=m.provider_id JOIN anime a ON a.id=m.anime_id WHERE a.slug=$1 ORDER BY p.enabled DESC,p.slug LIMIT 1',
      [parseId(slug)],
    );
    if (!result.rowCount)
      throw new ApiFailure(404, 'NOT_FOUND', 'Ficha no encontrada');
    return result.rows[0];
  }
  @Get('progress/:id') async progress(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
    @Res() response: { json(value: unknown): void },
  ) {
    const profile = await this.profile(req);
    const result = await this.database.connection!.pool.query(
      'SELECT delivery_id AS "episodeId",position_seconds AS "positionSeconds",duration_seconds::float8 AS "durationSeconds",completed,version,updated_at AS "updatedAt" FROM watch_progress WHERE profile_id=$1 AND delivery_id=$2',
      [profile, parseUuid(id)],
    );
    response.json(result.rows[0] ?? null);
  }
  @Put('progress') async save(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      value = parseProgress(body);
    try {
      const receipt = await new ProgressStore(
        this.database.connection!.pool,
      ).saveWatch(profile, value);
      return value.expectedVersion === undefined ? { saved: true } : receipt;
    } catch (error) {
      if (error instanceof SyncConflict)
        throw new ApiFailure(
          409,
          'CONFLICT',
          'El progreso cambió en otro dispositivo o el evento fue reutilizado. Vuelve a consultar el progreso.',
        );
      if (error instanceof ProgressNotFound)
        throw new ApiFailure(404, 'NOT_FOUND', 'Episodio no encontrado');
      throw error;
    }
  }
  @Get('history') async history(@Req() req: IncomingMessage) {
    const profile = await this.profile(req);
    return (
      await this.database.connection!.pool.query(
        'SELECT p.delivery_id AS "episodeId",e.slug,e.title,e.number::float8 AS number,e.season,a.title AS "animeTitle",p.position_seconds AS "positionSeconds",p.duration_seconds::float8 AS "durationSeconds",p.completed,p.version,p.updated_at AS "updatedAt" FROM watch_progress p JOIN anime_episodes e ON e.id=p.delivery_id JOIN anime a ON a.id=e.anime_id WHERE p.profile_id=$1 ORDER BY p.updated_at DESC LIMIT 100',
        [profile],
      )
    ).rows;
  }
  @Get('preferences') async preferences(
    @Req() req: IncomingMessage,
    @Res() response: { json(value: unknown): void },
  ) {
    const profile = await this.profile(req);
    const result = await this.database.connection!.pool.query(
      "SELECT preferences->'player' AS player FROM user_profiles WHERE id=$1",
      [profile],
    );
    response.json(result.rows[0]?.player ?? null);
  }
  @Put('preferences') async setPreferences(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      value = parsePlayerPreferences(body);
    await this.database.connection!.pool.query(
      "UPDATE user_profiles SET preferences=jsonb_set(preferences,'{player}',$2::jsonb,true),preferences_version=preferences_version+1 WHERE id=$1",
      [profile, JSON.stringify(value)],
    );
    return value;
  }
}
@Module({
  imports: [IdentityModule, ProvidersModule],
  controllers: [PlaybackController, ReaderController, SyncController],
})
export class PlaybackModule {}
