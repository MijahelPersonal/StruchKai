import { OperationsController } from './operations.controller.js';
import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ProvidersModule } from '../providers/providers.module.js';
import { ProviderControlsController } from './provider-controls.controller.js';
@Module({
  imports: [IdentityModule, ProvidersModule],
  controllers: [ProviderControlsController, OperationsController],
})
export class AdministrationModule {}
