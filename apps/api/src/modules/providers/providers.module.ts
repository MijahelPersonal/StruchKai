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
  for (const provider of [
    'jikan',
    'mangadex',
    'kitsu',
    'anilist',
    'tvmaze',
    'mangaupdates',
    'ann',
    'morevna',
  ] as const)
    registry.register(
      createRemoteProvider(
        provider,
        database.connection
          ? {
              wire: coordinatedWire(
                database.connection,
                provider,
                provider === 'tvmaze' || provider === 'mangaupdates'
                  ? 1100
                  : provider === 'kitsu'
                    ? 1000
                    : provider === 'mangadex'
                      ? 400
                      : 2100,
                provider === 'tvmaze' || provider === 'mangaupdates'
                  ? 30
                  : provider === 'kitsu'
                    ? 50
                    : provider === 'mangadex'
                      ? 100
                      : 25,
              ),
            }
          : {},
      ),
    );
  return registry;
}
@Controller('v1/providers')
class ProvidersController {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly external: ExternalService,
  ) {}
  @Get() async list() {
    return Promise.all(
      this.registry.list().map(async (descriptor) => {
        const adapter = this.registry.find(descriptor.id)!;
        if (!adapter.settings) return descriptor;
        const state = await this.external.runtimeAvailability(descriptor.id);
        return {
          ...descriptor,
          status: state.enabled ? descriptor.status : 'unavailable',
        };
      }),
    );
  }
  @Get(':id') async detail(@Param('id') id: unknown) {
    const adapter = this.registry.find(parseId(id));
    if (!adapter)
      throw new ApiFailure(404, 'NOT_FOUND', 'Proveedor no encontrado');
    if (
      adapter.settings &&
      !(await this.external.runtimeAvailability(adapter.descriptor.id)).enabled
    )
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        'Proveedor deshabilitado',
      );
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
  exports: [ExternalService, ProviderRegistry],
})
export class ProvidersModule {}
