import type { createDatabase } from './index.js';
import type {
  EpisodeSubscription,
  EpisodeNotification,
} from '@struchkai/contracts';
export class SubscriptionLimitError extends Error {}
export class EpisodeSubscriptions {
  constructor(private readonly connection: ReturnType<typeof createDatabase>) {}
  async subscribe(profileId: string, externalId: string) {
    const client = await this.connection.pool.connect();
    try {
      await client.query('BEGIN');
      // Global capacity is serialized with subscription changes, not outbound requests.
      await client.query('SELECT pg_advisory_xact_lock(946239153)');
      const {
        rows: [mapping],
      } = await client.query<{ id: string }>(
        `SELECT m.id FROM provider_mappings m JOIN providers p ON p.id=m.provider_id WHERE p.slug='kitsu' AND p.enabled AND m.namespace='anime' AND m.external_id=$1`,
        [externalId],
      );
      if (!mapping) throw new Error('Obra no importada');
      const {
        rows: [count],
      } = await client.query<{ n: number }>(
        'SELECT count(*)::int n FROM sync_subscriptions WHERE profile_id=$1',
        [profileId],
      );
      const {
        rows: [existing],
      } = await client.query<{ id: string }>(
        `SELECT t.id FROM sync_targets t JOIN sync_subscriptions s ON s.target_id=t.id WHERE t.mapping_id=$1 AND s.profile_id=$2`,
        [mapping.id, profileId],
      );
      if (!existing && count.n >= 50)
        throw new SubscriptionLimitError(
          'Máximo de 50 seguimientos por perfil',
        );
      const {
        rows: [capacity],
      } = await client.query<{ n: number }>(
        `SELECT count(*)::int n FROM sync_targets WHERE enabled AND mapping_id<>$1`,
        [mapping.id],
      );
      if (!existing && capacity.n >= 100)
        throw new SubscriptionLimitError(
          'El bot alcanzó su capacidad de 100 series activas',
        );
      const {
        rows: [target],
      } = await client.query<{ id: string }>(
        `INSERT INTO sync_targets(mapping_id,next_run_at,enabled) VALUES($1,now(),true) ON CONFLICT(mapping_id) DO UPDATE SET enabled=true RETURNING id`,
        [mapping.id],
      );
      await client.query(
        `INSERT INTO sync_subscriptions(target_id,profile_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,
        [target.id, profileId],
      );
      await client.query('COMMIT');
      return { id: target.id };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async unsubscribe(profileId: string, targetId: string) {
    const client = await this.connection.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(946239153)');
      const result = await client.query(
        'DELETE FROM sync_subscriptions WHERE profile_id=$1 AND target_id=$2 RETURNING target_id',
        [profileId, targetId],
      );
      if (result.rowCount)
        await client.query(
          'UPDATE sync_targets SET enabled=false WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM sync_subscriptions WHERE target_id=$1)',
          [targetId],
        );
      await client.query('COMMIT');
      return Boolean(result.rowCount);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async list(profileId: string): Promise<EpisodeSubscription[]> {
    const result = await this.connection.pool.query<EpisodeSubscription>(
      `SELECT t.id,'kitsu' AS provider,m.external_id AS "externalId",m.metadata->>'title' AS title,t.baseline_complete AS "baselineComplete",t.last_success_at::text AS "lastSuccessAt",t.last_error AS "lastError",t.next_run_at::text AS "nextRunAt",(SELECT j.state FROM sync_jobs j WHERE j.target_id=t.id ORDER BY j.created_at DESC LIMIT 1) AS "jobState" FROM sync_subscriptions s JOIN sync_targets t ON t.id=s.target_id JOIN provider_mappings m ON m.id=t.mapping_id WHERE s.profile_id=$1 ORDER BY s.created_at DESC LIMIT 50`,
      [profileId],
    );
    return result.rows;
  }
  async notifications(profileId: string, page = 1) {
    const result = await this.connection.pool.query<EpisodeNotification>(
      `SELECT n.id,n.created_at::text AS "createdAt",n.read_at::text AS "readAt",o.payload FROM notifications n JOIN event_outbox o ON o.event_id=n.event_id WHERE n.profile_id=$1 AND n.channel='in_app' ORDER BY n.created_at DESC,n.id LIMIT 20 OFFSET $2`,
      [profileId, (page - 1) * 20],
    );
    return { items: result.rows, page, limit: 20 };
  }
  async read(profileId: string, id: string) {
    const result = await this.connection.pool.query(
      'UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND profile_id=$2 RETURNING id',
      [id, profileId],
    );
    return Boolean(result.rowCount);
  }
}
