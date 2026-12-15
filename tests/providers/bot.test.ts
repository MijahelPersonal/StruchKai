import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import {
  createDatabase,
  requireLocalAdminUrl,
  ExternalRepository,
  EpisodeBot,
  EpisodeSubscriptions,
  reserveProviderRequest,
} from '@struchkai/database';
import { createRemoteProvider, normalizeKitsu } from '@struchkai/providers';
test(
  'Bot: baseline, publicación nueva, deduplicación, aislamiento y cuotas compartidas',
  { skip: !process.env.STRUCHKAI_TEST_DATABASE_URL, timeout: 20000 },
  async () => {
    const url = requireLocalAdminUrl('STRUCHKAI_TEST_DATABASE_URL');
    execFileSync(
      process.execPath,
      ['packages/database/dist/migrate.js', 'apply'],
      { env: { ...process.env, STRUCHKAI_MIGRATION_URL: url }, stdio: 'pipe' },
    );
    const c = createDatabase(url);
    try {
      await c.pool.query(
        await readFile('infra/postgres-bot-grants.sql', 'utf8'),
      );
      const repo = new ExternalRepository(c),
        adapter = createRemoteProvider('kitsu', {
          minimumIntervalMs: 0,
          wire: async () => ({ status: 200, headers: {}, body: {} }),
        });
      await repo.provider(adapter);
      const id = String(Math.floor(Math.random() * 900000000) + 10000000);
      const title = normalizeKitsu(
        {
          id,
          attributes: { canonicalTitle: 'Bot fixture', status: 'current' },
        },
        'anime',
      );
      await repo.save(title);
      const user = randomUUID(),
        profile = randomUUID();
      await c.pool.query(
        'INSERT INTO users(id,issuer,subject) VALUES($1,$2,$3)',
        [user, 'fixture:bot', user],
      );
      await c.pool.query(
        'INSERT INTO user_profiles(id,user_id,slug,display_name) VALUES($1,$2,$3,$4)',
        [profile, user, 'profile-' + profile, 'Bot fixture'],
      );
      const subs = new EpisodeSubscriptions(c),
        target = await subs.subscribe(profile, id);
      let count = 1;
      adapter.episode_availability!.episodesPage = async () => ({
        items: Array.from({ length: count }, (_, i) => ({
          id: `kitsu-episode-${id}-${i + 1}`,
          mediaId: `kitsu-anime-${id}`,
          number: i + 1,
          volume: null,
          title: 'Episode',
          language: null,
          publishedAt: '2020-01-01T00:00:00.000Z',
          updatedAt: null,
          availability: 'published' as const,
          playback: 'unavailable' as const,
          externalUrl: null,
          credits: [],
          source: {
            provider: 'kitsu',
            externalId: id + '-' + (i + 1),
            url: 'https://kitsu.app',
            fetchedAt: new Date().toISOString(),
          },
        })),
        page: 1,
        limit: 20,
        total: count,
        hasNextPage: false,
        warnings: [],
      });
      const bot = new EpisodeBot(c, adapter);
      await bot.runOnce();
      assert.equal((await subs.notifications(profile)).items.length, 0);
      count = 2;
      await c.pool.query(
        'UPDATE sync_targets SET next_run_at=now() WHERE id=$1',
        [target.id],
      );
      await bot.runOnce();
      assert.equal((await subs.notifications(profile)).items.length, 1);
      await bot.deliver();
      assert.equal((await subs.notifications(profile)).items.length, 1);
      const notification = (await subs.notifications(profile)).items[0];
      assert.equal(await subs.read(randomUUID(), notification.id), false);
      assert.equal(await subs.read(profile, notification.id), true);
      await c.pool.query(
        'UPDATE sync_targets SET next_run_at=now() WHERE id=$1',
        [target.id],
      );
      await bot.schedule();
      const claims = await Promise.all([bot.claim(), bot.claim()]);
      assert.equal(claims.filter(Boolean).length, 1);
      assert.equal(await subs.unsubscribe(randomUUID(), target.id), false);
      assert.equal(await subs.unsubscribe(profile, target.id), true);
      const slug = 'test-' + randomUUID();
      const budgets = await Promise.allSettled([
        reserveProviderRequest(c, slug, 1000, 50),
        reserveProviderRequest(c, slug, 1000, 50),
      ]);
      assert.equal(budgets.filter((v) => v.status === 'fulfilled').length, 1);
    } finally {
      await c.pool.end();
    }
  },
);
