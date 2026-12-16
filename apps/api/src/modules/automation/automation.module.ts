import {
  Module,
  Controller,
  Get,
  Post,
  Delete,
  Patch,
  Req,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import {
  EpisodeSubscriptions,
  SubscriptionLimitError,
} from '@struchkai/database';
import {
  parseEpisodeSubscription,
  parseUuid,
  ContractError,
} from '@struchkai/contracts';
import { IdentityModule } from '../identity/identity.module.js';
import { IdentityService } from '../identity/identity.service.js';
import { ProvidersModule } from '../providers/providers.module.js';
import { ExternalService } from '../providers/external.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';

@Controller('v1/automation')
class AutomationController {
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
    private readonly external: ExternalService,
  ) {}
  private async account(req: IncomingMessage) {
    const actor = await this.identity.authenticate(req);
    const profile = await this.identity.selectedProfile(req, actor);
    if (!this.database.connection)
      throw new ApiFailure(503, 'INTERNAL_ERROR', 'PostgreSQL requerido');
    return {
      profileId: profile.profileId,
      subscriptions: new EpisodeSubscriptions(this.database.connection),
    };
  }
  @Get('subscriptions') async list(@Req() req: IncomingMessage) {
    const account = await this.account(req);
    return account.subscriptions.list(account.profileId);
  }
  @Post('subscriptions') async subscribe(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const account = await this.account(req),
      value = parseEpisodeSubscription(body);
    await this.external.detail('kitsu', 'anime', value.externalId);
    try {
      return await account.subscriptions.subscribe(
        account.profileId,
        value.externalId,
      );
    } catch (error) {
      if (error instanceof SubscriptionLimitError)
        throw new ApiFailure(409, 'OPERATION_NOT_ALLOWED', error.message);
      throw error;
    }
  }
  @Delete('subscriptions/:id') async unsubscribe(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
  ) {
    const account = await this.account(req);
    if (
      !(await account.subscriptions.unsubscribe(
        account.profileId,
        parseUuid(id),
      ))
    )
      throw new ApiFailure(404, 'NOT_FOUND', 'Seguimiento no encontrado');
    return { removed: true };
  }
  @Get('notifications') async notifications(
    @Req() req: IncomingMessage,
    @Query('page') page: unknown,
  ) {
    const account = await this.account(req);
    if (
      page !== undefined &&
      (typeof page !== 'string' ||
        !/^\d+$/.test(page) ||
        Number(page) < 1 ||
        Number(page) > 1000)
    )
      throw new ContractError('INVALID_PAGINATION', 'Página inválida');
    return account.subscriptions.notifications(
      account.profileId,
      page === undefined ? 1 : Number(page),
    );
  }
  @Patch('notifications/:id/read') async read(
    @Req() req: IncomingMessage,
    @Param('id') id: unknown,
  ) {
    const account = await this.account(req);
    if (!(await account.subscriptions.read(account.profileId, parseUuid(id))))
      throw new ApiFailure(404, 'NOT_FOUND', 'Notificación no encontrada');
    return { read: true };
  }
}
@Module({
  imports: [IdentityModule, ProvidersModule],
  controllers: [AutomationController],
})
export class AutomationModule {}
