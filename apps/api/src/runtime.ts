import { isIP } from 'node:net';
export function runtimeConfig(env: Record<string, string | undefined>) {
  const environment = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(environment))
    throw new Error('NODE_ENV inválido');
  const host = env.STRUCHKAI_API_HOST ?? '127.0.0.1',
    port = Number(env.STRUCHKAI_API_PORT ?? env.API_PORT ?? '3100');
  if (!isIP(host) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('Dirección o puerto de API inválido');
  if (environment === 'production') {
    if (
      !env.STRUCHKAI_API_HOST ||
      !env.STRUCHKAI_DATABASE_URL ||
      !env.STRUCHKAI_OIDC_ISSUER ||
      !env.STRUCHKAI_OIDC_AUDIENCE ||
      !(env.STRUCHKAI_OIDC_CLIENT_IDS || env.STRUCHKAI_OIDC_CLIENT_ID)
    )
      throw new Error('Configuración de producción incompleta');
    if (
      env.STRUCHKAI_DEMO_PROFILES === 'true' ||
      env.STRUCHKAI_STORAGE === 'memory'
    )
      throw new Error('Datos de prueba bloqueados en producción');
    try {
      const issuer = new URL(env.STRUCHKAI_OIDC_ISSUER);
      if (
        issuer.protocol !== 'https:' ||
        issuer.username ||
        issuer.password ||
        issuer.search ||
        issuer.hash
      )
        throw Error();
      const db = new URL(env.STRUCHKAI_DATABASE_URL);
      if (!['postgres:', 'postgresql:'].includes(db.protocol)) throw Error();
    } catch {
      throw new Error('URLs de producción inválidas');
    }
  }
  const origins = (env.STRUCHKAI_CORS_ORIGINS ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        !(
          url.protocol === 'https:' ||
          (environment !== 'production' &&
            url.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        )
      )
        throw Error();
    } catch {
      throw new Error('Origen CORS inválido');
    }
  }
  const trustProxy = env.STRUCHKAI_TRUST_PROXY;
  if (trustProxy && trustProxy !== 'loopback' && !isIP(trustProxy))
    throw new Error('Proxy de confianza inválido');
  return { environment, host, port, origins, trustProxy };
}
