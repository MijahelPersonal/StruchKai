import { createDatabase, EpisodeBot } from '@struchkai/database';
import { setTimeout as pause } from 'node:timers/promises';
if (!process.env.STRUCHKAI_DATABASE_URL)
  throw new Error('Configura STRUCHKAI_DATABASE_URL');
const connection = createDatabase(process.env.STRUCHKAI_DATABASE_URL);
const bot = new EpisodeBot(connection);
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => controller.abort());
try {
  do {
    try {
      console.info(JSON.stringify(await bot.runOnce()));
    } catch {
      console.error(
        'Worker: PostgreSQL o esquema no disponible; reintento en 10 segundos',
      );
      if (process.argv.includes('--once')) process.exitCode = 1;
    }
    if (process.argv.includes('--once')) break;
    await pause(10000, undefined, { signal: controller.signal }).catch(
      () => undefined,
    );
  } while (!controller.signal.aborted);
} finally {
  await connection.pool.end();
}
