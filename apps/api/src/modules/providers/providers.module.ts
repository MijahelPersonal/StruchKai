import { Controller, Get, Module, Param } from '@nestjs/common';
import { parseId } from '@struchkai/contracts';
import { ProviderRegistry, createRemoteProvider } from '@struchkai/providers';
import { coordinatedWire } from '@struchkai/database';
import { Database } from '../../database.module.js';
import { ExternalController } from './external.controller.js';
import { ExternalService } from './external.service.js';
import { ApiFailure } from '../../http.js';
import { animeFixtures, mangaFixtures } from '../catalog/fixtures.js';
function fixtureRegistry(database: Database) {
  const registry = new ProviderRegistry();
  const policy = {
    simulation: true,
    allowsCaching: true,
    allowsPolling: false,
    allowsPlayback: false,
    allowsRedistribution: false,
  };
  const titles = [...animeFixtures, ...mangaFixtures];
  registry.register({
    descriptor: {
      id: 'fixture-catalog',
      name: 'Catálogo simulado',
      version: '1.0.0',
      capabilities: ['metadata', 'episode_availability', 'manga'],
      languages: ['es'],
      status: 'available',
      usagePolicy: policy,
    },
    metadata: {
      search: async (query) =>
        titles.filter((title) =>
          title.title.toLowerCase().includes(query.toLowerCase()),
        ),
      getTitle: async (id) => titles.find((title) => title.id === id) ?? null,
    },
    episode_availability: {
      listEpisodes: async (id) =>
        animeFixtures.find((title) => title.id === id)?.episodes ?? [],
    },
    manga: {
      listChapters: async (id) =>
        mangaFixtures.find((title) => title.id === id)?.chapters ?? [],
    },
  });
  registry.register({
    descriptor: {
      id: 'fixture-offline',
      name: 'Fuente simulada fuera de servicio',
      version: '1.0.0',
      capabilities: [],
      languages: ['es'],
      status: 'unavailable',
      usagePolicy: policy,
    },
  });
  for (const provider of ['jikan', 'mangadex', 'kitsu', 'anilist'] as const)
    registry.register(
      createRemoteProvider(
        provider,
        database.connection
          ? {
              wire: coordinatedWire(
                database.connection,
                provider,
                provider === 'kitsu'
                  ? 1000
                  : provider === 'mangadex'
                    ? 400
                    : 2100,
                provider === 'kitsu' ? 50 : provider === 'mangadex' ? 100 : 25,
              ),
            }
          : {},
      ),
    );
  return registry;
}
@Controller('v1/providers')
class ProvidersController {
  constructor(private readonly registry: ProviderRegistry) {}
  @Get() list() {
    return this.registry.list();
  }
  @Get(':id') detail(@Param('id') id: unknown) {
    const adapter = this.registry.find(parseId(id));
    if (!adapter)
      throw new ApiFailure(404, 'NOT_FOUND', 'Proveedor no encontrado');
    if (adapter.descriptor.status === 'unavailable')
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'Proveedor no disponible',
      );
    return adapter.descriptor;
  }
}
@Module({
  controllers: [ProvidersController, ExternalController],
  providers: [
    {
      provide: ProviderRegistry,
      useFactory: fixtureRegistry,
      inject: [Database],
    },
    ExternalService,
  ],
  exports: [ExternalService],
})
export class ProvidersModule {}
