import 'dotenv/config';
import { buildApp } from './app.js';
import { now } from './clock.js';
import { settleDue } from './settle.js';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';

const app = await buildApp({ logger: true });

// Background settlement every 30s (requests also settle lazily).
const timer = setInterval(() => {
  try {
    const settled = settleDue(app.db, now());
    if (settled.length) app.log.info({ settled }, 'settled rounds');
  } catch (e) {
    app.log.error(e, 'settlement failed');
  }
}, 30_000);
timer.unref();

if (process.env.FAKE_NOW) app.log.warn(`FAKE_NOW is set: clock fixed at ${now().toISOString()}`);

const shutdown = async () => {
  clearInterval(timer);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port, host });
