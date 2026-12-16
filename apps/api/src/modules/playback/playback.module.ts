import { ReaderController } from './reader.controller.js';
import {
  Module,
  Controller,
  Get,
  Put,
  Req,
  Body,
  Param,
  Res,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import {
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
  ) {}
  private async profile(req: IncomingMessage) {
    const actor = await this.identity.authenticate(req);
    return (await this.identity.profile(actor.userId)).profileId;
  }
  @Get('episodes/:slug') async episode(
    @Req() req: IncomingMessage,
    @Param('slug') slug: unknown,
  ) {
    await this.profile(req);
    const result = await this.database.connection!.pool.query(
      'SELECT e.id AS "episodeId",e.number::float8 AS number,e.title,a.title AS "animeTitle" FROM anime_episodes e JOIN anime a ON a.id=e.anime_id WHERE e.slug=$1',
      [parseId(slug)],
    );
    if (!result.rowCount)
      throw new ApiFailure(404, 'NOT_FOUND', 'Episodio no encontrado');
    return result.rows[0];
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
      'SELECT delivery_id AS "episodeId",position_seconds AS "positionSeconds",duration_seconds::float8 AS "durationSeconds",completed,updated_at AS "updatedAt" FROM watch_progress WHERE profile_id=$1 AND delivery_id=$2',
      [profile, parseUuid(id)],
    );
    response.json(result.rows[0] ?? null);
  }
  @Put('progress') async save(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      value = parseProgress(body),
      client = await this.database.connection!.pool.connect();
    try {
      await client.query('BEGIN');
      const episode = await client.query(
        'SELECT id FROM anime_episodes WHERE id=$1',
        [value.episodeId],
      );
      if (!episode.rowCount)
        throw new ApiFailure(404, 'NOT_FOUND', 'Episodio no encontrado');
      const event = await client.query(
        'INSERT INTO watch_history(profile_id,client_event_id,delivery_id,position_seconds,duration_seconds,completed) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(profile_id,client_event_id) DO NOTHING RETURNING id',
        [
          profile,
          value.eventId,
          value.episodeId,
          value.positionSeconds,
          value.durationSeconds,
          value.completed,
        ],
      );
      if (event.rowCount)
        await client.query(
          'INSERT INTO watch_progress(profile_id,delivery_id,position_seconds,duration_seconds,completed) VALUES($1,$2,$3,$4,$5) ON CONFLICT(profile_id,delivery_id) DO UPDATE SET position_seconds=excluded.position_seconds,duration_seconds=excluded.duration_seconds,completed=excluded.completed,updated_at=now()',
          [
            profile,
            value.episodeId,
            value.positionSeconds,
            value.durationSeconds,
            value.completed,
          ],
        );
      await client.query('COMMIT');
      return { saved: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  @Get('history') async history(@Req() req: IncomingMessage) {
    const profile = await this.profile(req);
    return (
      await this.database.connection!.pool.query(
        'SELECT p.delivery_id AS "episodeId",e.slug,e.title,e.number::float8 AS number,a.title AS "animeTitle",p.position_seconds AS "positionSeconds",p.duration_seconds::float8 AS "durationSeconds",p.completed,p.updated_at AS "updatedAt" FROM watch_progress p JOIN anime_episodes e ON e.id=p.delivery_id JOIN anime a ON a.id=e.anime_id WHERE p.profile_id=$1 ORDER BY p.updated_at DESC LIMIT 100',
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
      "UPDATE user_profiles SET preferences=jsonb_set(preferences,'{player}',$2::jsonb,true) WHERE id=$1",
      [profile, JSON.stringify(value)],
    );
    return value;
  }
}
@Module({
  imports: [IdentityModule],
  controllers: [PlaybackController, ReaderController],
})
export class PlaybackModule {}
