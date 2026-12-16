import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtimeConfig } from '../../apps/api/src/runtime.ts';
import { PrivateRateLimit } from '../../apps/api/src/private-rate-limit.ts';
test('Entornos explícitos, CORS exacto y proxy restringido', () => {
  assert.equal(runtimeConfig({}).host, '127.0.0.1');
  assert.throws(() => runtimeConfig({ NODE_ENV: 'production' }));
  const prod = {
    NODE_ENV: 'production',
    STRUCHKAI_API_HOST: '0.0.0.0',
    STRUCHKAI_DATABASE_URL: 'postgresql://app:example@db.internal/example',
    STRUCHKAI_OIDC_ISSUER: 'https://identity.example.invalid/realms/app',
    STRUCHKAI_OIDC_AUDIENCE: 'api',
    STRUCHKAI_OIDC_CLIENT_IDS: 'desktop,android',
  };
  assert.equal(runtimeConfig(prod).environment, 'production');
  for (const change of [
    { STRUCHKAI_DEMO_PROFILES: 'true' },
    { STRUCHKAI_STORAGE: 'memory' },
    { STRUCHKAI_OIDC_ISSUER: 'http://localhost/realm' },
    { STRUCHKAI_TRUST_PROXY: 'true' },
    { STRUCHKAI_CORS_ORIGINS: '*' },
    { STRUCHKAI_CORS_ORIGINS: 'https://app.example.invalid/path' },
    { STRUCHKAI_CORS_ORIGINS: 'http://localhost' },
  ])
    assert.throws(() => runtimeConfig({ ...prod, ...change }));
  assert.deepEqual(
    runtimeConfig({
      ...prod,
      STRUCHKAI_CORS_ORIGINS: 'https://app.example.invalid',
    }).origins,
    ['https://app.example.invalid'],
  );
  assert.equal(
    runtimeConfig({ STRUCHKAI_TRUST_PROXY: 'loopback' }).trustProxy,
    'loopback',
  );
});
test('Rate limit separa clientes, limita IP y memoria y recupera ventanas', () => {
  let now = 0;
  const limiter = new PrivateRateLimit(() => now);
  for (let i = 0; i < 300; i++)
    assert.equal(limiter.take('device-a', 'opaque-a').allowed, true);
  assert.equal(limiter.take('device-a', 'opaque-a').allowed, false);
  assert.equal(limiter.take('device-b', 'opaque-b').allowed, true);
  for (let i = 0; i < 299; i++) limiter.take('device-a', 'opaque-b');
  assert.equal(
    limiter.take('device-a', 'opaque-c').allowed,
    false,
    'Rotating tokens cannot bypass the IP cap',
  );
  now = 60001;
  assert.equal(limiter.take('device-a', 'opaque-a').allowed, true);
  const bounded = new PrivateRateLimit(() => now, 2);
  assert.equal(bounded.take('one', 'token').allowed, true);
  assert.equal(bounded.take('two', 'token').allowed, false);
  now += 60001;
  assert.equal(bounded.take('two', 'token').allowed, true);
});
