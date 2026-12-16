import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase, requireLocalAdminUrl } from '@struchkai/database';
import { createRemoteProvider, normalizeMangaDex } from '@struchkai/providers';

import { ExternalRepository } from '../../apps/api/src/modules/providers/external.repository.ts';
import type { Database } from '../../apps/api/src/database.module.ts';
import type { IdentityService } from '../../apps/api/src/modules/identity/identity.service.ts';
import type { IncomingMessage } from 'node:http';
test(
  'Lectura persiste páginas canónicas y aísla perfiles en PostgreSQL',
  { skip: !process.env.STRUCHKAI_TEST_DATABASE_URL },
  async () => {
    const owner = createDatabase(
      requireLocalAdminUrl('STRUCHKAI_TEST_DATABASE_URL'),
    );
    const db = createDatabase(
      process.env.STRUCHKAI_TEST_APP_URL ??
        requireLocalAdminUrl('STRUCHKAI_TEST_DATABASE_URL'),
    );
    try {
      await owner.pool.query(
        await readFile('infra/postgres-reader-grants.sql', 'utf8'),
      );
      const profiles = await owner.pool.query(
        'SELECT id FROM user_profiles ORDER BY id LIMIT 2',
      );
      assert.equal(profiles.rows.length, 2);
      let profileId = profiles.rows[0].id as string;
      const repository = new ExternalRepository(db);
      await repository.provider(createRemoteProvider('mangadex'));
      const title = await repository.save(
        normalizeMangaDex({
          id: randomUUID(),
          attributes: {
            title: { en: 'Reader test' },
            status: 'ongoing',
            tags: [],
          },
        }),
      );
      const chapterId = randomUUID();
      await repository.releases(title, [
        {
          id: 'mangadex-chapter-' + chapterId,
          mediaId: title.id,
          number: 1,
          volume: null,
          title: 'Fixture',
          language: 'en',
          publishedAt: null,
          updatedAt: null,
          availability: 'published',
          playback: 'unavailable',
          externalUrl: null,
          credits: ['Fixture group'],
          source: {
            provider: 'mangadex',
            externalId: chapterId,
            url: 'https://mangadex.org/chapter/' + chapterId,
            fetchedAt: new Date().toISOString(),
          },
        },
      ]);
      const identity = {
        authenticate: async () => ({ userId: 'fixture' }),
        profile: async () => ({ profileId }),
      } as unknown as IdentityService;
      const moduleUrl = new URL(
        '../../apps/api/dist/modules/playback/reader.controller.js',
        import.meta.url,
      ).href;
      const { ReaderController } = (await import(moduleUrl)) as {
        ReaderController: new (
          identity: IdentityService,
          database: Database,
        ) => {
          save(req: IncomingMessage, body: unknown): Promise<unknown>;
          history(
            req: IncomingMessage,
          ): Promise<Array<{ chapterId: string; page: number }>>;
        };
      };
      const controller = new ReaderController(identity, {
          connection: db,
        } as unknown as Database),
        req = {} as IncomingMessage;
      assert.deepEqual(await controller.save(req, { chapterId, page: 4 }), {
        saved: true,
      });
      const get = () =>
        db.pool.query(
          'SELECT profile_id,page FROM reading_progress WHERE delivery_id=(SELECT chapter_id FROM provider_releases WHERE external_key=$1)',
          [chapterId],
        );
      assert.equal((await get()).rows[0].page, 4);
      assert.equal(
        (await controller.history(req)).find((r) => r.chapterId === chapterId)
          ?.page,
        4,
      );
      profileId = profiles.rows[1].id;
      assert.equal(
        (await controller.history(req)).some((r) => r.chapterId === chapterId),
        false,
      );
      await controller.save(req, { chapterId, page: 1 });
      assert.equal(
        (await controller.history(req)).find((r) => r.chapterId === chapterId)
          ?.page,
        1,
      );
      const rows = (await get()).rows;
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map((r) => r.page).sort(), [1, 4]);
      await assert.rejects(controller.save(req, { chapterId, page: -1 }));
      await assert.rejects(
        controller.save(req, { chapterId, page: 1, profileId: 'forged' }),
      );
    } finally {
      await db.pool.end();
      await owner.pool.end();
    }
  },
);
