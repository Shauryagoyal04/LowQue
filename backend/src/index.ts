import 'dotenv/config';
import { buildApp } from './app.js';
import { now } from './clock.js';
import { settleDue } from './settle.js';

// Render (and most hosts) inject PORT and need us on 0.0.0.0.
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';

const app = await buildApp({ logger: true });
app.log.info(`database: ${app.db.label}`);
if (app.db.kind === 'pglite' && process.env.NODE_ENV === 'production') {
  app.log.warn('Running on PGlite in production: data lives on local disk (ephemeral on Render free).');
}

// Background settlement every 30s while the process is awake. Correctness does not depend on it:
// every API request settles lazily first (the Render free instance sleeps when idle).
let settling = false;
const timer = setInterval(async () => {
  if (settling) return;
  settling = true;
  try {
    const settled = await settleDue(app.db, now());
    if (settled.length) app.log.info({ settled }, 'settled rounds');
  } catch (e) {
    app.log.error(e, 'settlement failed');
  } finally {
    settling = false;
  }
}, 30_000);
timer.unref();

if (process.env.FAKE_NOW) app.log.warn(`FAKE_NOW is set: clock fixed at ${now().toISOString()}`);

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`${signal}: shutting down`);
  clearInterval(timer);
  try {
    await app.close(); // stops accepting connections, waits for in-flight requests, closes the DB pool
    process.exit(0);
  } catch (e) {
    app.log.error(e, 'error during shutdown');
    process.exit(1);
  }
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port, host });
