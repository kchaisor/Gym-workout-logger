import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { MemoryGymRepository } from './db/memoryRepository.js';
import { PgGymRepository } from './db/pgRepository.js';
import type { GymRepository } from './db/repository.js';
import { dispatchOutbox } from './outbox.js';

const DISPATCH_EVERY_MS = 30_000;
/** Resolves to <repo>/dist from dist-server/server. */
const STATIC_DIR = fileURLToPath(new URL('../../dist', import.meta.url));

const config = readConfig(process.env);

async function openRepository(): Promise<GymRepository> {
  if (config.databaseUrl) return PgGymRepository.connect({ connectionString: config.databaseUrl });
  if (config.production) {
    throw new Error('DATABASE_URL is not set: refusing to keep workouts in memory in production');
  }
  console.warn('DATABASE_URL is not set: workouts are kept in memory and lost on restart');
  return new MemoryGymRepository();
}

const repo = await openRepository();
const server = createApp({ repo, ...config, staticDir: STATIC_DIR });
let timer: NodeJS.Timeout | undefined;
let stopping = false;

/** Runs again only after the previous pass finishes, so passes never overlap. */
async function dispatchLoop(): Promise<void> {
  try {
    const result = await dispatchOutbox(repo, {
      webhookUrl: config.liftwrightWebhookUrl,
      webhookSecret: config.liftwrightWebhookSecret,
    });
    if (result.skipped) {
      console.log(`Liftwright events stay queued: ${result.reason}`);
      return;
    }
    if (result.attempted > 0) console.log('Liftwright dispatch:', result);
  } catch (error) {
    console.error('Liftwright dispatch failed:', error);
  }
  if (!stopping) timer = setTimeout(() => void dispatchLoop(), DISPATCH_EVERY_MS);
}

function stop(): void {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  server.close(() => void repo.close());
  server.closeIdleConnections();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

server.listen(config.port, () => {
  console.log(`Gym Workout Logger on port ${config.port}, storage: ${repo.storage}`);
  void dispatchLoop();
});
