import { Controller, Get, Patch, Param, Body, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { parseId, parseVersion, ContractError } from '@struchkai/contracts';
import { ProviderRegistry, type ProviderAdapter } from '@struchkai/providers';
import { ExternalRepository } from '@struchkai/database';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/admin/providers')
export class ProviderControlsController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
    private readonly registry: ProviderRegistry,
  ) {}
  private async admin(req: IncomingMessage) {
    const actor = await this.identity.authenticate(req);
    if (!actor.admin)
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        'Permiso administrativo requerido',
      );
    return actor;
  }
  @Get() async list(@Req() req: IncomingMessage) {
    await this.admin(req);
    const records = await this.database.connection!.pool.query<{
      slug: string;
      operator_disabled: boolean;
      control_version: number;
    }>('SELECT slug,operator_disabled,control_version FROM providers');
    return this.registry.list().flatMap((d) => {
      const a = this.registry.find(d.id)!,
        r = records.rows.find((v) => v.slug === d.id);
      return a.settings
        ? [
            {
              id: d.id,
              version: d.version,
              capabilities: d.capabilities,
              configuredEnabled: a.settings.enabled,
              enabled: a.settings.enabled && !r?.operator_disabled,
              controlVersion: r?.control_version ?? 0,
              reason: a.settings.reason ?? null,
            },
          ]
        : [];
    });
  }
  @Patch(':id') async update(
    @Req() req: IncomingMessage,
    @Param('id') value: unknown,
    @Body() body: unknown,
  ) {
    const actor = await this.admin(req),
      id = parseId(value),
      adapter = this.registry.find(id) as ProviderAdapter | undefined;
    if (!adapter?.settings)
      throw new ApiFailure(404, 'NOT_FOUND', 'Adaptador externo no encontrado');
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new ContractError('INVALID_PARAMETERS', 'Configuración inválida');
    const b = body as Record<string, unknown>;
    if (
      Object.keys(b).some((k) => !['enabled', 'expectedVersion'].includes(k)) ||
      typeof b.enabled !== 'boolean'
    )
      throw new ContractError('INVALID_PARAMETERS', 'Configuración inválida');
    const version = parseVersion(b.expectedVersion);
    if (b.enabled && !adapter.settings.enabled)
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        adapter.settings.reason ??
          'El adaptador requiere configuración o autorización externa',
      );
    await new ExternalRepository(this.database.connection).provider(adapter);
    const client = await this.database.connection!.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        'UPDATE providers SET operator_disabled=$2,enabled=$3,control_version=control_version+1,control_updated_at=now() WHERE slug=$1 AND control_version=$4 RETURNING slug AS id,enabled,control_version AS version',
        [id, !b.enabled, b.enabled && adapter.settings.enabled, version],
      );
      if (!result.rowCount)
        throw new ApiFailure(
          409,
          'CONFLICT',
          'La configuración del proveedor cambió',
        );
      await client.query(
        "INSERT INTO audit_logs(actor_id,action,outcome) VALUES($1,$2,'success')",
        [
          actor.userId,
          'provider_' + (b.enabled ? 'enabled:' : 'disabled:') + id,
        ],
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
}
