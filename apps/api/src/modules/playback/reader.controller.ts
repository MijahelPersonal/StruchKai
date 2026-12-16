import { Controller, Get, Put, Param, Req, Body } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { parseUuid, ContractError } from '@struchkai/contracts';
import { createRemoteProvider } from '@struchkai/providers';
import { IdentityService } from '../identity/identity.service.js';
import { Database } from '../../database.module.js';
import { ApiFailure } from '../../http.js';
@Controller('v1/reader')
export class ReaderController {
  private readonly reader = createRemoteProvider('mangadex').manga!.reader!;
  constructor(
    private readonly identity: IdentityService,
    private readonly database: Database,
  ) {}
  private async profile(req: IncomingMessage) {
    return (
      await this.identity.profile(
        (await this.identity.authenticate(req)).userId,
      )
    ).profileId;
  }
  private async canonical(id: string) {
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
      `SELECT r.external_key AS "chapterId",a.title,e.number::float8 AS number,r.language,p.page FROM reading_progress p JOIN manga_chapters e ON e.id=p.delivery_id JOIN manga a ON a.id=e.manga_id JOIN LATERAL (SELECT r.external_key,r.language FROM provider_releases r JOIN provider_mappings m ON m.id=r.mapping_id JOIN providers s ON s.id=m.provider_id WHERE r.chapter_id=e.id AND s.slug='mangadex' AND s.enabled ORDER BY r.fetched_at DESC LIMIT 1) r ON true WHERE p.profile_id=$1 ORDER BY p.created_at DESC,p.delivery_id LIMIT 50`,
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
    try {
      const chapter = await this.reader.chapter(id);
      const progress = await this.database.connection!.pool.query(
        'SELECT page FROM reading_progress WHERE profile_id=$1 AND delivery_id=$2',
        [profile, canonical],
      );
      return {
        chapterId: id,
        pageCount: chapter.pages.length,
        credits: chapter.credits,
        language: chapter.language,
        externalUrl: chapter.externalUrl,
        page: progress.rows[0]?.page ?? 0,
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
    const profile = await this.profile(req);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new ContractError('INVALID_PARAMETERS', 'Progreso inválido');
    const v = body as Record<string, unknown>,
      id = parseUuid(v.chapterId);
    if (
      Object.keys(v).some((k) => !['chapterId', 'page'].includes(k)) ||
      !Number.isInteger(v.page) ||
      Number(v.page) < 0 ||
      Number(v.page) > 499
    )
      throw new ContractError('INVALID_PARAMETERS', 'Página inválida');
    const canonical = await this.canonical(id);
    await this.database.connection!.pool.query(
      'INSERT INTO reading_progress(profile_id,delivery_id,page) VALUES($1,$2,$3) ON CONFLICT(profile_id,delivery_id) DO UPDATE SET page=excluded.page',
      [profile, canonical, v.page],
    );
    return { saved: true };
  }
}
