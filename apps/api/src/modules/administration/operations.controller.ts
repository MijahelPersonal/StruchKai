import { Controller, Get, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/admin/operations')
export class OperationsController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
  ) {}
  @Get() async state(@Req() req: IncomingMessage) {
    if (!(await this.identity.authenticate(req)).admin)
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        'Permiso administrativo requerido',
      );
    await this.database.check();
    const queues = await this.database.connection!.pool.query<{
      state: string;
      count: number;
    }>('SELECT state,count(*)::int AS count FROM sync_jobs GROUP BY state');
    const blocks = await this.database.connection!.pool.query<{
      count: number;
    }>(
      'SELECT count(*)::int AS count FROM provider_budgets WHERE blocked_until>now()',
    );
    return {
      database: 'available',
      queues: queues.rows,
      providerCooldowns: blocks.rows[0].count,
      workerLiveness: 'not_observed',
    };
  }
}
