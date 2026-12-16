import type { Pool, PoolClient } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import type { SyncReceipt } from '@struchkai/contracts';
export class SyncConflict extends Error {
  constructor(readonly reason: 'version' | 'event') {
    super(reason);
  }
}
export class ProgressNotFound extends Error {}
export class ProgressStore {
  constructor(private readonly pool: Pool) {}
  private async transaction<T>(
    profile: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['struchkai-progress:' + profile],
      );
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
  async saveWatch(
    profile: string,
    v: {
      episodeId: string;
      eventId: string;
      positionSeconds: number;
      durationSeconds: number;
      completed: boolean;
      expectedVersion?: number;
    },
  ): Promise<SyncReceipt> {
    return this.transaction(profile, async (client) => {
      const hash = createHash('sha256')
        .update(
          JSON.stringify([
            v.episodeId,
            v.positionSeconds,
            v.durationSeconds,
            v.completed,
          ]),
        )
        .digest('hex');
      const old = await client.query<{
        payload_hash: string;
        result_version: number;
      }>(
        'SELECT payload_hash,result_version FROM watch_history WHERE profile_id=$1 AND client_event_id=$2',
        [profile, v.eventId],
      );
      if (old.rows[0]) {
        if (
          v.expectedVersion !== undefined &&
          old.rows[0].payload_hash !== hash
        )
          throw new SyncConflict('event');
        return {
          saved: true,
          version: old.rows[0].result_version,
          replayed: true,
        };
      }
      if (
        !(
          await client.query('SELECT id FROM anime_episodes WHERE id=$1', [
            v.episodeId,
          ])
        ).rowCount
      )
        throw new ProgressNotFound();
      const current = await client.query<{ version: number }>(
        'SELECT version FROM watch_progress WHERE profile_id=$1 AND delivery_id=$2',
        [profile, v.episodeId],
      );
      const version = current.rows[0]?.version ?? 0;
      if (v.expectedVersion !== undefined && v.expectedVersion !== version)
        throw new SyncConflict('version');
      await client.query(
        'INSERT INTO watch_history(profile_id,client_event_id,delivery_id,position_seconds,duration_seconds,completed,result_version,payload_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          profile,
          v.eventId,
          v.episodeId,
          v.positionSeconds,
          v.durationSeconds,
          v.completed,
          version + 1,
          hash,
        ],
      );
      await client.query(
        'INSERT INTO watch_progress(profile_id,delivery_id,position_seconds,duration_seconds,completed,version) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(profile_id,delivery_id) DO UPDATE SET position_seconds=excluded.position_seconds,duration_seconds=excluded.duration_seconds,completed=excluded.completed,version=excluded.version,updated_at=now()',
        [
          profile,
          v.episodeId,
          v.positionSeconds,
          v.durationSeconds,
          v.completed,
          version + 1,
        ],
      );
      return { saved: true, version: version + 1, replayed: false };
    });
  }
  async saveReading(
    profile: string,
    canonical: string,
    v: {
      chapterId: string;
      page: number;
      eventId?: string;
      expectedVersion?: number;
    },
  ): Promise<SyncReceipt> {
    return this.transaction(profile, async (client) => {
      const eventId = v.eventId ?? randomUUID(),
        hash = createHash('sha256')
          .update(JSON.stringify([canonical, v.chapterId, v.page]))
          .digest('hex');
      const old = await client.query<{
        payload_hash: string;
        result_version: number;
      }>(
        'SELECT payload_hash,result_version FROM reading_history WHERE profile_id=$1 AND client_event_id=$2',
        [profile, eventId],
      );
      if (old.rows[0]) {
        if (
          v.expectedVersion !== undefined &&
          old.rows[0].payload_hash !== hash
        )
          throw new SyncConflict('event');
        return {
          saved: true,
          version: old.rows[0].result_version,
          replayed: true,
        };
      }
      const current = await client.query<{ version: number }>(
        'SELECT version FROM reading_progress WHERE profile_id=$1 AND delivery_id=$2',
        [profile, canonical],
      );
      const version = current.rows[0]?.version ?? 0;
      if (v.expectedVersion !== undefined && v.expectedVersion !== version)
        throw new SyncConflict('version');
      await client.query(
        'INSERT INTO reading_history(profile_id,client_event_id,delivery_id,page,result_version,payload_hash) VALUES($1,$2,$3,$4,$5,$6)',
        [profile, eventId, canonical, v.page, version + 1, hash],
      );
      await client.query(
        'INSERT INTO reading_progress(profile_id,delivery_id,page,version,external_chapter_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(profile_id,delivery_id) DO UPDATE SET page=excluded.page,version=excluded.version,external_chapter_id=excluded.external_chapter_id,updated_at=now()',
        [profile, canonical, v.page, version + 1, v.chapterId],
      );
      return { saved: true, version: version + 1, replayed: false };
    });
  }
}
