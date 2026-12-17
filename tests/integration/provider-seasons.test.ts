import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomInt } from 'node:crypto';
import {
  createDatabase,
  requireLocalAdminUrl,
  ExternalRepository,
} from '@struchkai/database';
import { createRemoteProvider, normalizeTVMaze } from '@struchkai/providers';
import type { ExternalRelease } from '@struchkai/contracts';
test(
  'PostgreSQL conserva dos episodios número uno en temporadas distintas',
  { skip: !process.env.STRUCHKAI_TEST_DATABASE_URL },
  async () => {
    const db = createDatabase(
      requireLocalAdminUrl('STRUCHKAI_TEST_DATABASE_URL'),
    );
    try {
      const repo = new ExternalRepository(db);
      await repo.provider(createRemoteProvider('tvmaze'));
      const id = randomInt(1000000, 2000000);
      const title = await repo.save(
        normalizeTVMaze({
          id,
          name: 'Fixture de temporadas',
          type: 'Animation',
          genres: ['Anime'],
        }),
      );
      const releases: ExternalRelease[] = [1, 2].map((season) => ({
        id: `tvmaze-episode-${id}${season}`,
        mediaId: title.id,
        number: 1,
        season,
        volume: null,
        title: 'Fixture T' + season,
        language: null,
        publishedAt: null,
        updatedAt: null,
        availability: 'unknown',
        playback: 'unavailable',
        externalUrl: null,
        credits: ['Fixture TVmaze'],
        source: { ...title.source, externalId: String(id) + season },
      }));
      await repo.releases(title, releases);
      await repo.releases(title, releases);
      const rows = await db.pool.query(
        'SELECT e.season,e.number::float8 AS number FROM anime_episodes e JOIN anime a ON a.id=e.anime_id WHERE a.slug=$1 ORDER BY season',
        [title.id],
      );
      assert.deepEqual(rows.rows, [
        { season: 1, number: 1 },
        { season: 2, number: 1 },
      ]);
    } finally {
      await db.pool.end();
    }
  },
);
