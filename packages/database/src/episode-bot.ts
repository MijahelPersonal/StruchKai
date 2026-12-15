import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { createDatabase } from './index.js';
import { ExternalRepository } from './external-repository.js';
import { coordinatedWire } from './provider-budget.js';
import {
  createRemoteProvider,
  ProviderError,
  type RemoteAdapter,
} from '@struchkai/providers';
import type { ExternalTitle } from '@struchkai/contracts';

type Connection = ReturnType<typeof createDatabase>;
export type EpisodeJob = {
  id: string;
  target_id: string;
  lease_token: string;
  attempts: number;
  mapping_id: string;
  external_id: string;
  cursor: string | null;
  baseline_complete: boolean;
  metadata: ExternalTitle;
};
const intervalSeconds = 1800;
export class EpisodeBot {
  private readonly repository: ExternalRepository;
  private readonly adapter: RemoteAdapter;
  constructor(
    private readonly connection: Connection,
    adapter?: RemoteAdapter,
  ) {
    this.repository = new ExternalRepository(connection);
    this.adapter =
      adapter ??
      createRemoteProvider('kitsu', {
        wire: coordinatedWire(connection, 'kitsu', 1000, 50),
      });
  }
  async schedule() {
    // An expired final attempt becomes terminal; no endless running jobs.
    await this.connection.pool.query(
      `WITH expired AS (UPDATE sync_jobs SET state='failed',lease_token=null,lease_until=null,last_error='lease_expired' WHERE state='running' AND lease_until<now() AND attempts>=5 RETURNING target_id) UPDATE sync_targets SET next_run_at=now()+interval '1 hour',last_error='lease_expired' WHERE id IN(SELECT target_id FROM expired)`,
    );
    await this.connection.pool.query(
      `UPDATE sync_jobs SET state='pending',lease_token=null,lease_until=null,run_after=now()+interval '60 seconds',last_error='lease_expired' WHERE state='running' AND lease_until<now() AND attempts<5`,
    );
    await this.connection.pool.query(
      `INSERT INTO sync_jobs(target_id,state,run_after) SELECT t.id,'pending',now() FROM sync_targets t JOIN provider_mappings m ON m.id=t.mapping_id JOIN providers p ON p.id=m.provider_id WHERE t.enabled AND t.next_run_at<=now() AND m.namespace='anime' AND p.slug='kitsu' AND p.enabled AND EXISTS(SELECT 1 FROM sync_subscriptions s WHERE s.target_id=t.id) AND NOT EXISTS(SELECT 1 FROM sync_jobs j WHERE j.target_id=t.id AND j.state IN('pending','running')) ON CONFLICT DO NOTHING`,
    );
  }
  async claim(): Promise<EpisodeJob | null> {
    const token = randomUUID();
    const { rows } = await this.connection.pool.query<EpisodeJob>(
      `WITH candidate AS (
      SELECT j.id FROM sync_jobs j JOIN sync_targets t ON t.id=j.target_id JOIN provider_mappings m ON m.id=t.mapping_id JOIN providers p ON p.id=m.provider_id
      WHERE j.state='pending' AND j.run_after<=now() AND t.enabled AND p.enabled AND p.slug='kitsu' AND m.namespace='anime' AND EXISTS(SELECT 1 FROM sync_subscriptions s WHERE s.target_id=t.id)
      ORDER BY j.run_after,j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1
    ), claimed AS (UPDATE sync_jobs j SET state='running',attempts=attempts+1,lease_token=$1,lease_until=now()+interval '90 seconds' FROM candidate c WHERE c.id=j.id RETURNING j.*)
    SELECT j.id,j.target_id,j.lease_token,j.attempts,t.mapping_id,t.cursor,t.baseline_complete,m.external_id,m.metadata FROM claimed j JOIN sync_targets t ON t.id=j.target_id JOIN provider_mappings m ON m.id=t.mapping_id`,
      [token],
    );
    return rows[0] ?? null;
  }
  async runOnce() {
    await this.schedule();
    const job = await this.claim();
    if (!job) {
      await this.deliver();
      return { state: 'idle' };
    }
    try {
      await this.execute(job);
      await this.deliver();
      return { state: 'completed', jobId: job.id };
    } catch (error) {
      const reason =
        error instanceof ProviderError ? error.reason : 'internal_error';
      const wait =
        error instanceof ProviderError && error.reason === 'rate_limited'
          ? Math.max(60, error.retryAfterSeconds)
          : Math.min(3600, 60 * 2 ** (job.attempts - 1));
      await this.fail(job, reason, wait);
      return { state: 'retry', jobId: job.id, reason };
    }
  }
  async fail(job: EpisodeJob, reason: string, wait: number) {
    await this.transaction(async (client) => {
      const result = await client.query(
        `UPDATE sync_jobs SET state=CASE WHEN attempts>=5 THEN 'failed' ELSE 'pending' END,run_after=now()+$3*interval '1 second',lease_until=null,lease_token=null,last_error=$4 WHERE id=$1 AND lease_token=$2 AND state='running' RETURNING state`,
        [job.id, job.lease_token, wait, reason],
      );
      if (result.rowCount)
        await client.query(
          `UPDATE sync_targets SET last_error=$2,next_run_at=now()+interval '1 hour' WHERE id=$1`,
          [job.target_id, reason],
        );
    });
  }
  async execute(job: EpisodeJob) {
    if (
      !this.adapter.settings?.enabled ||
      !this.adapter.descriptor.usagePolicy.allowsPolling
    )
      throw new ProviderError('policy');
    const pageNumber = job.cursor === null ? 1 : Number(job.cursor);
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 400)
      throw new ProviderError('invalid_response');
    const page = await this.adapter.episode_availability!.episodesPage!(
      job.external_id,
      { kind: 'anime', page: pageNumber, limit: 20, sort: 'relevance' },
      { signal: AbortSignal.timeout(10000), refresh: true },
    );
    // No false baseline or silent truncation at a local pagination limit.
    if (pageNumber >= 400 && (page.hasNextPage || page.warnings.length))
      throw new ProviderError('invalid_response');
    for (const release of page.items)
      if (
        release.source.provider !== 'kitsu' ||
        release.mediaId !== `kitsu-anime-${job.external_id}`
      )
        throw new ProviderError('invalid_response');
    await this.transaction(async (client) => {
      const held = await client.query(
        `SELECT j.id FROM sync_jobs j JOIN sync_targets t ON t.id=j.target_id WHERE j.id=$1 AND j.lease_token=$2 AND j.state='running' AND j.lease_until>now() AND t.enabled AND EXISTS(SELECT 1 FROM sync_subscriptions s WHERE s.target_id=t.id) FOR UPDATE OF j,t`,
        [job.id, job.lease_token],
      );
      if (!held.rowCount) return;
      await this.repository.releases(job.metadata, page.items);
      for (const release of page.items) {
        if (
          release.availability !== 'published' ||
          !release.publishedAt ||
          Date.parse(release.publishedAt) > Date.now()
        )
          continue;
        const published = await client.query<{ id: string }>(
          `UPDATE provider_releases SET observed_published=true WHERE mapping_id=$1 AND external_key=$2 AND NOT observed_published RETURNING id`,
          [job.mapping_id, release.source.externalId],
        );
        if (!published.rowCount || !job.baseline_complete) continue;
        const {
          rows: [event],
        } = await client.query<{ id: string }>(
          `INSERT INTO publication_events(release_id,dedupe_key) VALUES($1,$2) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
          [
            published.rows[0].id,
            `episode:kitsu:${job.external_id}:${release.source.externalId}`,
          ],
        );
        if (event)
          await client.query(
            `INSERT INTO event_outbox(event_id,available_at,payload) VALUES($1,now(),$2::jsonb) ON CONFLICT DO NOTHING`,
            [
              event.id,
              JSON.stringify({
                type: 'episode_published',
                title: job.metadata.title,
                mediaId: job.metadata.id,
                episode: release.number,
                episodeTitle: release.title,
                provider: 'kitsu',
                publishedAt: release.publishedAt,
                playback: 'unavailable',
              }),
            ],
          );
      }
      const next = page.hasNextPage ? String(pageNumber + 1) : null;
      await client.query(
        `UPDATE sync_targets SET cursor=$2,baseline_complete=baseline_complete OR $3,last_success_at=now(),last_error=null,next_run_at=now()+$4*interval '1 second' WHERE id=$1`,
        [
          job.target_id,
          next,
          !page.hasNextPage,
          page.hasNextPage ? 60 : intervalSeconds,
        ],
      );
      await client.query(
        `UPDATE sync_jobs SET state='completed',lease_token=null,lease_until=null,last_error=null WHERE id=$1 AND lease_token=$2`,
        [job.id, job.lease_token],
      );
    });
  }
  async deliver() {
    await this.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; event_id: string }>(
        `SELECT id,event_id FROM event_outbox WHERE processed_at IS NULL AND available_at<=now() ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 50`,
      );
      for (const row of rows) {
        await client.query(
          `INSERT INTO notifications(profile_id,event_id,channel)
          SELECT s.profile_id,e.id,'in_app' FROM publication_events e JOIN provider_releases r ON r.id=e.release_id JOIN sync_targets t ON t.mapping_id=r.mapping_id JOIN sync_subscriptions s ON s.target_id=t.id
          LEFT JOIN notification_preferences pref ON pref.profile_id=s.profile_id AND pref.channel='in_app'
          WHERE e.id=$1 AND s.created_at<=e.created_at AND coalesce(pref.enabled,true) ON CONFLICT DO NOTHING`,
          [row.event_id],
        );
        await client.query(
          'UPDATE event_outbox SET processed_at=now() WHERE id=$1',
          [row.id],
        );
      }
    });
  }
  private async transaction<T>(
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.connection.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await operation(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
