import type { createDatabase } from './index.js';
import { ProviderError, secureWire, type Wire } from '@struchkai/providers';
import { setTimeout as pause } from 'node:timers/promises';

type Connection = ReturnType<typeof createDatabase>;
export async function reserveProviderRequest(
  connection: Connection,
  slug: string,
  intervalMs: number,
  perMinute: number,
): Promise<void> {
  const client = await connection.pool.connect();
  try {
    await client.query('BEGIN');
    const policy = await client.query<{ enabled: boolean }>(
      'SELECT enabled FROM providers WHERE slug=$1',
      [slug],
    );
    if (policy.rows[0] && !policy.rows[0].enabled)
      throw new ProviderError('policy');
    await client.query(
      'INSERT INTO provider_budgets(slug) VALUES($1) ON CONFLICT DO NOTHING',
      [slug],
    );
    const {
      rows: [row],
    } = await client.query<{ wait: number; requests: number; fresh: boolean }>(
      "SELECT greatest(0,extract(epoch FROM(greatest(next_request_at,blocked_until)-clock_timestamp()))*1000)::int AS wait,requests,window_start <= clock_timestamp()-interval '60 seconds' AS fresh FROM provider_budgets WHERE slug=$1 FOR UPDATE",
      [slug],
    );
    if (row.wait > 0 || (!row.fresh && row.requests >= perMinute))
      throw new ProviderError(
        'rate_limited',
        Math.max(
          1,
          Math.ceil(row.wait / 1000),
          !row.fresh && row.requests >= perMinute ? 60 : 0,
        ),
      );
    await client.query(
      "UPDATE provider_budgets SET next_request_at=clock_timestamp()+$2*interval '1 millisecond',window_start=CASE WHEN $3 THEN clock_timestamp() ELSE window_start END,requests=CASE WHEN $3 THEN 1 ELSE requests+1 END WHERE slug=$1",
      [slug, intervalMs, row.fresh],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
export function coordinatedWire(
  connection: Connection,
  slug: string,
  intervalMs: number,
  perMinute: number,
  wire: Wire = secureWire,
): Wire {
  return async (url, body, signal) => {
    signal.throwIfAborted();
    // Local pacing starts before DNS/SQL; the shared clock can be a few ms
    // later. Wait outside the transaction instead of reporting a false outage.
    const deadline = Date.now() + 4000;
    for (let attempt = 0; ; attempt++) {
      try {
        await reserveProviderRequest(connection, slug, intervalMs, perMinute);
        break;
      } catch (e) {
        if (
          !(e instanceof ProviderError) ||
          e.reason !== 'rate_limited' ||
          attempt >= 2 ||
          e.retryAfterSeconds <= 0 ||
          Date.now() + e.retryAfterSeconds * 1000 > deadline
        )
          throw e;
        await pause(e.retryAfterSeconds * 1000, undefined, { signal });
      }
    }
    const result = await wire(url, body, signal);
    if (result.status === 429 || result.status === 503) {
      const header = result.headers['retry-after'];
      const seconds =
        header && /^\d+$/.test(header)
          ? Number(header)
          : header
            ? Math.ceil((Date.parse(header) - Date.now()) / 1000)
            : result.status === 503
              ? 3
              : 60;
      await connection.pool.query(
        "UPDATE provider_budgets SET blocked_until=greatest(blocked_until,clock_timestamp()+$2*interval '1 second') WHERE slug=$1",
        [slug, Math.max(1, Number.isFinite(seconds) ? seconds : 60)],
      );
    }
    return result;
  };
}
