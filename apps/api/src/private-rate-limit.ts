import { createHash } from 'node:crypto';
export class PrivateRateLimit {
  private readonly buckets = new Map<
    string,
    { until: number; count: number }
  >();
  private readonly now: () => number;
  private readonly maxKeys: number;
  constructor(now = Date.now, maxKeys = 4096) {
    this.now = now;
    this.maxKeys = maxKeys;
  }
  take(address: string, authorization?: string) {
    const now = this.now();
    if (this.buckets.size >= this.maxKeys)
      for (const [key, b] of this.buckets)
        if (b.until <= now) this.buckets.delete(key);
    const token =
      authorization && authorization.length <= 16384
        ? createHash('sha256').update(authorization).digest('hex')
        : 'anonymous';
    const counters = [
      ['ip:' + address, 600],
      ['client:' + address + ':' + token, 300],
    ] as const;
    for (const [key, limit] of counters) {
      let b = this.buckets.get(key);
      if (!b || b.until <= now) {
        if (!b && this.buckets.size >= this.maxKeys)
          return { allowed: false, retryAfter: 60 };
        b = { until: now + 60000, count: 0 };
        this.buckets.set(key, b);
      }
      if (++b.count > limit)
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((b.until - now) / 1000)),
        };
    }
    return { allowed: true, retryAfter: 0 };
  }
}
