import {
  ProgressStore,
  SyncConflict,
  coordinatedWire,
} from '@struchkai/database';
import { Controller, Get, Put, Param, Req, Body } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import {
  parseUuid,
  parseReadingProgress,
  ContractError,
} from '@struchkai/contracts';
import { createRemoteProvider, type ChapterReader } from '@struchkai/providers';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/reader')
export class ReaderController {
  private readonly reader: ChapterReader;
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
  ) {
    this.reader = createRemoteProvider(
      'mangadex',
      database.connection
        ? { wire: coordinatedWire(database.connection, 'mangadex', 400, 100) }
        : {},
    ).manga!.reader!;
  }
  private async enabled() {
    const r = await this.database.connection!.pool.query<{ enabled: boolean }>(
      'SELECT enabled FROM providers WHERE slug=$1',
      ['mangadex'],
    );
    if (r.rows[0] && !r.rows[0].enabled)
      throw new ApiFailure(
        403,
        'OPERATION_NOT_ALLOWED',
        'MangaDex está deshabilitado por administración',
      );
  }
  private async profile(req: IncomingMessage) {
    return (await this.identity.selectedProfile(req)).profileId;
  }
  async canonical(id: string) {
    const result = await this.database.connection!.pool.query(
      "SELECT r.chapter_id AS id FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers p ON p.id=m.provider_id WHERE p.slug='mangadex' AND r.external_key=$1 AND r.chapter_id IS NOT NULL LIMIT 1",
      [id],
    );
    if (!result.rowCount)
      throw new ApiFailure(
        404,
        'NOT_FOUND',
        'Consulta primero los capítulos desde la ficha MangaDex',
      );
    return result.rows[0].id as string;
  }
  @Get('history') async history(@Req() req: IncomingMessage) {
    const profile = await this.profile(req);
    const result = await this.database.connection!.pool.query(
      `SELECT r.external_key AS "chapterId",a.title,e.number::float8 AS number,r.language,p.page,p.version,p.updated_at AS "updatedAt" FROM reading_progress p JOIN manga_chapters e ON e.id=p.delivery_id JOIN manga a ON a.id=e.manga_id JOIN LATERAL (SELECT r.external_key,r.language FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers s ON s.id=m.provider_id WHERE r.chapter_id=e.id AND s.slug='mangadex' AND (p.external_chapter_id IS NULL OR r.external_key=p.external_chapter_id::text) ORDER BY r.fetched_at DESC LIMIT 1) r ON true WHERE p.profile_id=$1 ORDER BY p.updated_at DESC,p.delivery_id LIMIT 50`,
      [profile],
    );
    return result.rows;
  }
  @Get('chapters/:id') async chapter(
    @Req() req: IncomingMessage,
    @Param('id') value: unknown,
  ) {
    const profile = await this.profile(req),
      id = parseUuid(value),
      canonical = await this.canonical(id);
    await this.enabled();
    try {
      const chapter = await this.reader.chapter(id);
      const progress = await this.database.connection!.pool.query(
        'SELECT page,version FROM reading_progress WHERE profile_id=$1 AND delivery_id=$2',
        [profile, canonical],
      );
      return {
        chapterId: id,
        pageCount: chapter.pages.length,
        credits: chapter.credits,
        language: chapter.language,
        externalUrl: chapter.externalUrl,
        page: progress.rows[0]?.page ?? 0,
        version: progress.rows[0]?.version ?? 0,
      };
    } catch {
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'MangaDex no pudo entregar este capítulo. Reintenta más tarde.',
      );
    }
  }
  @Get('chapters/:id/pages/:page') async page(
    @Req() req: IncomingMessage,
    @Param('id') value: unknown,
    @Param('page') index: string,
  ) {
    await this.profile(req);
    const id = parseUuid(value);
    await this.canonical(id);
    await this.enabled();
    if (!/^[0-9]{1,3}$/.test(index))
      throw new ContractError('INVALID_PARAMETERS', 'Página inválida');
    try {
      const image = await this.reader.page(id, Number(index));
      return {
        image:
          'data:' +
          image.contentType +
          ';base64,' +
          image.bytes.toString('base64'),
      };
    } catch {
      throw new ApiFailure(
        503,
        'PROVIDER_UNAVAILABLE',
        'Página no disponible. Reintenta sin cambiar de proveedor automáticamente.',
      );
    }
  }
  @Put('progress') async save(
    @Req() req: IncomingMessage,
    @Body() body: unknown,
  ) {
    const profile = await this.profile(req),
      value = parseReadingProgress(body),
      canonical = await this.canonical(value.chapterId);
    try {
      const receipt = await new ProgressStore(
        this.database.connection!.pool,
      ).saveReading(profile, canonical, value);
      return value.expectedVersion === undefined ? { saved: true } : receipt;
    } catch (error) {
      if (error instanceof SyncConflict)
        throw new ApiFailure(
          409,
          'CONFLICT',
          'La lectura cambió en otro dispositivo o el evento fue reutilizado. Consulta el progreso antes de guardar.',
        );
      throw error;
    }
  }
}
