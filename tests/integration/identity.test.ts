import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { requireLocalAdminUrl, createDatabase } from '@struchkai/database';
test(
  'OIDC valida tokens y aísla perfiles, favoritos, administración y sesiones',
  { skip: !process.env.STRUCHKAI_TEST_DATABASE_URL, timeout: 20000 },
  async (t) => {
    const url = requireLocalAdminUrl('STRUCHKAI_TEST_DATABASE_URL');
    const setup = createDatabase(url);
    try {
      await setup.pool.query(
        await readFile(
          new URL('../../infra/postgres-playback-grants.sql', import.meta.url),
          'utf8',
        ),
      );
    } finally {
      await setup.pool.end();
    }
    const pair = await generateKeyPair('RS256', { extractable: true });
    const key = {
      ...(await exportJWK(pair.publicKey)),
      kid: 'test',
      alg: 'RS256',
    };
    let keysAvailable = false;
    const server = createServer((_req, res) => {
      if (!keysAvailable) {
        res.writeHead(503).end();
        return;
      }
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ keys: [key] }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const issuer = 'http://127.0.0.1:' + address.port + '/realms/test';
    const entry = fileURLToPath(
      new URL('../../apps/api/dist/main.js', import.meta.url),
    );
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        STRUCHKAI_DEMO_PROFILES: 'false',
        STRUCHKAI_DATABASE_URL: process.env.STRUCHKAI_TEST_APP_URL || url,
        STRUCHKAI_API_PORT: '0',
        STRUCHKAI_OIDC_ISSUER: issuer,
        STRUCHKAI_OIDC_AUDIENCE: 'struchkai-api',
        STRUCHKAI_OIDC_CLIENT_ID: 'struchkai-desktop',
        STRUCHKAI_OIDC_CLIENT_IDS: 'struchkai-desktop,struchkai-android',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const closed = once(child, 'close');
    t.after(async () => {
      child.kill();
      await closed;
    });
    const reader = createInterface({ input: child.stdout });
    const [line] = await Promise.race([
      once(reader, 'line', { signal: AbortSignal.timeout(8000) }),
      closed.then(() => {
        throw new Error('La API no inició');
      }),
    ]);
    const base = line.slice('API local en '.length);
    async function token(
      subject: string,
      sid: string,
      verified = true,
      aud = 'struchkai-api',
      tokenIssuer = issuer,
      expires: string | number = '5m',
      authorizedParty = 'struchkai-desktop',
    ) {
      return new SignJWT({
        sid,
        email: subject + '@example.test',
        email_verified: verified,
        typ: 'Bearer',
        azp: authorizedParty,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(tokenIssuer)
        .setAudience(aud)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime(expires)
        .sign(pair.privateKey);
    }
    const call = (
      route: string,
      bearer?: string,
      method = 'GET',
      body?: unknown,
    ) =>
      fetch(base + '/v1/' + route, {
        method,
        signal: AbortSignal.timeout(5000),
        headers: {
          ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const a = await token('alex', 'session-a'),
      other = await token('alex', 'session-b'),
      b = await token('rio', 'session-c');
    assert.equal((await call('account')).status, 401);
    assert.equal((await call('account', 'garbage')).status, 401);
    assert.equal((await call('account', a)).status, 503);
    keysAvailable = true;
    const invalidTokens = [
      await token(
        'alex',
        'bad-issuer',
        true,
        'struchkai-api',
        issuer + '-other',
      ),
      await token(
        'alex',
        'expired',
        true,
        'struchkai-api',
        issuer,
        Math.floor(Date.now() / 1000) - 5,
      ),
      await token(
        'alex',
        'bad-client',
        true,
        'struchkai-api',
        issuer,
        '5m',
        'other-client',
      ),
      a.slice(0, a.lastIndexOf('.') + 1) + 'invalid-signature',
    ];
    for (const invalid of invalidTokens) {
      const response = await call('account', invalid);
      assert.equal(response.status, 401);
      assert.deepEqual(Object.keys(await response.json()).sort(), [
        'code',
        'message',
        'requestId',
      ]);
    }
    assert.equal(
      (await call('account', await token('alex', 's', true, 'wrong'))).status,
      401,
    );
    assert.equal(
      (await call('account', await token('alex', 's', false))).status,
      403,
    );
    assert.equal(
      (
        await call(
          'account',
          await token(
            'alex',
            'android-session',
            true,
            'struchkai-api',
            issuer,
            '5m',
            'struchkai-android',
          ),
        )
      ).status,
      200,
    );
    const result = await call('account', a);
    assert.equal(result.status, 200);
    const account = await result.json();
    assert.equal((await call('account', other)).status, 200);
    assert.equal(
      (
        await call('account', a, 'PATCH', {
          displayName: 'Cuenta A',
          avatarUrl: null,
          locale: 'es',
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await call('account', other)).json()).displayName,
      'Cuenta A',
    );
    assert.equal((await call('admin/access', a)).status, 403);
    assert.equal((await call('library/demo-alex')).status, 401);
    const library = 'library/' + account.slug;
    assert.equal((await call(library + '/favorites', b)).status, 403);
    assert.equal(
      (await call(library + '/anime/atlas-del-viento', a, 'PUT')).status,
      200,
    );
    assert.equal(
      (
        await call(library + '/anime/atlas-del-viento', a, 'PATCH', {
          favorite: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await call(library + '/favorites', a)).json()).total,
      1,
    );
    // Real PostgreSQL and authenticated HTTP: resolve the canonical episode instead of trusting a renderer UUID.
    const detail = await (await call('anime/atlas-del-viento')).json();
    const resolved = await call(
      'playback/episodes/' + detail.episodes[0].id,
      a,
    );
    assert.equal(resolved.status, 200);
    const episode = await resolved.json();
    const progress = {
      episodeId: episode.episodeId,
      eventId: randomUUID(),
      positionSeconds: 12,
      durationSeconds: 60,
      completed: false,
    };
    assert.equal(
      (await call('playback/progress', a, 'PUT', progress)).status,
      200,
    );
    assert.equal(
      (
        await call('playback/progress', a, 'PUT', {
          ...progress,
          positionSeconds: 25,
        })
      ).status,
      200,
    );
    const persisted = await (
      await call('playback/progress/' + episode.episodeId, a)
    ).json();
    assert.equal(
      persisted.positionSeconds,
      12,
      'A repeated event must not overwrite progress',
    );
    assert.equal(
      await (await call('playback/progress/' + episode.episodeId, b)).json(),
      null,
      'Profiles cannot read another profile progress',
    );
    assert.equal(
      (await (await call('playback/history', a)).json())[0].episodeId,
      episode.episodeId,
    );
    assert.deepEqual(await (await call('playback/history', b)).json(), []);
    assert.equal(
      (
        await call('playback/progress', a, 'PUT', {
          ...progress,
          eventId: randomUUID(),
          profileId: 'forged',
        })
      ).status,
      400,
    );
    assert.equal(
      (await call('playback/progress', undefined, 'PUT', progress)).status,
      401,
    );
    const preferences = {
      volume: 0.5,
      muted: false,
      speed: 1.25,
      subtitleLanguage: 'es',
      autoplayNext: true,
    };
    assert.equal(await (await call('playback/preferences', b)).json(), null);
    assert.equal(
      (await call('playback/preferences', a, 'PUT', preferences)).status,
      200,
    );
    assert.deepEqual(
      await (await call('playback/preferences', a)).json(),
      preferences,
    );
    assert.equal(await (await call('playback/preferences', b)).json(), null);
    assert.equal(
      (
        await call('playback/preferences', a, 'PUT', {
          ...preferences,
          volume: 2,
        })
      ).status,
      400,
    );
    const specification = await (await call('openapi.json')).json();
    assert.ok(specification.paths['/v1/playback/progress'].put.requestBody);
    assert.equal(
      specification.components.securitySchemes.bearerAuth.scheme,
      'bearer',
    );
    // Two clients use the same version; exactly one write wins, and retries are idempotent.
    const snapshot = await (
      await call('sync/watch/' + episode.episodeId, a)
    ).json();
    const deviceA = {
      ...progress,
      eventId: randomUUID(),
      positionSeconds: 30,
      expectedVersion: snapshot.version,
    };
    const deviceB = {
      ...progress,
      eventId: randomUUID(),
      positionSeconds: 35,
      expectedVersion: snapshot.version,
    };
    const simultaneous = await Promise.all([
      call('sync/watch', a, 'PUT', deviceA),
      call('sync/watch', a, 'PUT', deviceB),
    ]);
    assert.deepEqual(simultaneous.map((r) => r.status).sort(), [200, 409]);
    const winner = simultaneous[0].status === 200 ? deviceA : deviceB;
    assert.equal(
      (await (await call('sync/watch', a, 'PUT', winner)).json()).replayed,
      true,
    );
    assert.equal(
      (await call('sync/watch', a, 'PUT', { ...winner, positionSeconds: 40 }))
        .status,
      409,
    );
    assert.equal(
      (await (await call('sync/watch/' + episode.episodeId, a)).json()).version,
      snapshot.version + 1,
    );
    assert.equal(
      (await call('sync/watch', a, 'PUT', progress)).status,
      400,
      'New clients must send a version',
    );
    const prefSnapshot = await (await call('sync/preferences', a)).json();
    assert.equal(
      (
        await call('sync/preferences', a, 'PUT', {
          expectedVersion: prefSnapshot.version,
          value: preferences,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call('sync/preferences', a, 'PUT', {
          expectedVersion: prefSnapshot.version,
          value: preferences,
        })
      ).status,
      409,
    );
    const profiles = await (await call('profiles', a)).json();
    assert.ok(profiles.length >= 1);
    const created = await call('profiles', a, 'POST', {
      displayName: 'Segundo perfil',
    });
    assert.equal(created.status, 201);
    const extra = await created.json();
    const selected = (token: string, id: string) =>
      fetch(base + '/v1/sync/watch/' + episode.episodeId, {
        headers: {
          authorization: 'Bearer ' + token,
          'X-StruchKai-Profile': id,
        },
      });
    assert.equal((await (await selected(a, extra.id)).json()).value, null);
    assert.equal(
      (await selected(b, extra.id)).status,
      403,
      'Other accounts cannot select this profile',
    );
    assert.equal(
      (
        await call('profiles', a, 'POST', {
          displayName: 'Inválido',
          role: 'admin',
        })
      ).status,
      400,
    );
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(base + '/health/ready')).status, 200);
    assert.equal((await call('admin/providers', b)).status, 403);
    assert.equal((await call('admin/operations', b)).status, 403);
    const owner = createDatabase(url);
    try {
      await owner.pool.query(
        "INSERT INTO user_roles(user_id,role_id) SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.issuer=$1 AND u.subject='alex' AND r.code='admin' ON CONFLICT DO NOTHING",
        [issuer],
      );
      const controls = await (await call('admin/providers', a)).json();
      const source = controls.find((v: { id: string }) => v.id === 'mangadex');
      assert.ok(source?.enabled);
      const update = { enabled: false, expectedVersion: source.controlVersion };
      assert.equal(
        (await call('admin/providers/mangadex', b, 'PATCH', update)).status,
        403,
      );
      assert.equal(
        (await call('admin/providers/mangadex', a, 'PATCH', update)).status,
        200,
      );
      assert.equal(
        (await call('admin/providers/mangadex', a, 'PATCH', update)).status,
        409,
      );
      const state = await (
        await call('external/providers/mangadex/availability')
      ).json();
      assert.equal(state.enabled, false);
      assert.equal((await call('providers/mangadex')).status, 403);
      assert.equal(
        (await (await call('providers')).json()).find(
          (v: { id: string }) => v.id === 'mangadex',
        ).status,
        'unavailable',
      );
      // Guard must run before any provider network request or cached chapter/page delivery.
      assert.equal(
        (await call('external/mangadex/manga/search?q=sample')).status,
        403,
      );
      assert.equal((await call('admin/operations', a)).status, 200);
      const { ExternalRepository, reserveProviderRequest } =
        await import('@struchkai/database');
      const { createRemoteProvider } = await import('@struchkai/providers');
      await new ExternalRepository(owner).provider(
        createRemoteProvider('mangadex'),
      );
      assert.equal(
        (
          await owner.pool.query(
            "SELECT enabled FROM providers WHERE slug='mangadex'",
          )
        ).rows[0].enabled,
        false,
        'Metadata refresh cannot reenable a disabled source',
      );
      await assert.rejects(reserveProviderRequest(owner, 'mangadex', 400, 100));
      assert.equal(
        (
          await call('admin/providers/mangadex', a, 'PATCH', {
            enabled: true,
            expectedVersion: source.controlVersion + 1,
          })
        ).status,
        200,
      );
      const latest = await (await call('admin/providers', a)).json();
      const m = latest.find((v: { id: string }) => v.id === 'mangadex');
      assert.equal(
        (
          await call('admin/providers/mangadex', a, 'PATCH', {
            priority: 10,
            expectedVersion: m.controlVersion,
          })
        ).status,
        200,
      );
      assert.equal(
        (await (await call('admin/providers', a)).json()).find(
          (v: { id: string }) => v.id === 'mangadex',
        ).priority,
        10,
      );
      assert.equal(
        (
          await call('admin/providers/mangadex', a, 'PATCH', {
            priority: -1,
            expectedVersion: m.controlVersion + 1,
          })
        ).status,
        400,
      );
      const blocked = controls.find((v: { id: string }) => v.id === 'anilist');
      assert.equal(
        (
          await call('admin/providers/anilist', a, 'PATCH', {
            enabled: true,
            expectedVersion: blocked.controlVersion,
          })
        ).status,
        403,
      );
    } finally {
      await owner.pool.query(
        "UPDATE providers SET operator_disabled=false,enabled=true,priority=100 WHERE slug='mangadex'",
      );
      await owner.pool.query(
        "DELETE FROM user_roles WHERE user_id IN(SELECT id FROM users WHERE issuer=$1 AND subject='alex')",
        [issuer],
      );
      await owner.pool.end();
    }
    const sessions = (await (
      await call('account/sessions', a)
    ).json()) as Array<{ id: string; current: boolean }>;
    const remote = sessions.find((session) => !session.current);
    assert.ok(remote);
    assert.equal(
      (await call('account/sessions/' + remote.id, b, 'DELETE')).status,
      404,
    );
    assert.equal(
      (await call('account/sessions/' + remote.id, a, 'DELETE')).status,
      204,
    );
    assert.equal((await call('account', other)).status, 401);
    assert.equal(
      (await call('account/sessions/current', a, 'DELETE')).status,
      204,
    );
    assert.equal((await call('account', a)).status, 401);
    assert.equal((await call('anime')).status, 200);
    assert.equal((await call('providers')).status, 200);
  },
);
