import { Controller, Get, Post, Patch, Param, Body, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { parseUuid, ContractError } from '@struchkai/contracts';
import { IdentityService } from './identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/profiles')
export class ProfilesController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
  ) {}
  @Get() async list(@Req() req: IncomingMessage) {
    const actor = await this.identity.authenticate(req);
    return (
      await this.database.connection!.pool.query(
        'SELECT id,slug,display_name AS "displayName",avatar_url AS "avatarUrl" FROM user_profiles WHERE user_id=$1 ORDER BY created_at,id',
        [actor.userId],
      )
    ).rows;
  }
  private name(body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new ContractError('INVALID_PARAMETERS', 'Perfil inválido');
    const b = body as Record<string, unknown>;
    if (
      Object.keys(b).some((k) => k !== 'displayName') ||
      typeof b.displayName !== 'string' ||
      !b.displayName.trim() ||
      b.displayName.length > 80
    )
      throw new ContractError(
        'INVALID_PARAMETERS',
        'Nombre de perfil inválido',
      );
    return b.displayName.trim();
  }
  @Post() async create(@Req() req: IncomingMessage, @Body() body: unknown) {
    const actor = await this.identity.authenticate(req),
      name = this.name(body),
      client = await this.database.connection!.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['profiles:' + actor.userId],
      );
      const n = await client.query<{ count: string }>(
        'SELECT count(*) FROM user_profiles WHERE user_id=$1',
        [actor.userId],
      );
      if (Number(n.rows[0].count) >= 10)
        throw new ApiFailure(
          409,
          'CONFLICT',
          'Máximo diez perfiles por cuenta',
        );
      const r = await client.query(
        'INSERT INTO user_profiles(user_id,slug,display_name) VALUES($1,$2,$3) RETURNING id,slug,display_name AS "displayName"',
        [actor.userId, 'profile-' + randomUUID(), name],
      );
      await client.query('COMMIT');
      return r.rows[0];
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
  @Patch(':id') async update(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
    @Body() body: unknown,
  ) {
    const actor = await this.identity.authenticate(req),
      name = this.name(body);
    const r = await this.database.connection!.pool.query(
      'UPDATE user_profiles SET display_name=$3 WHERE id=$1 AND user_id=$2 RETURNING id,slug,display_name AS "displayName"',
      [parseUuid(id), actor.userId, name],
    );
    if (!r.rowCount)
      throw new ApiFailure(404, 'NOT_FOUND', 'Perfil no encontrado');
    return r.rows[0];
  }
}
