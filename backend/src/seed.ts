// Seed fake players and ~14 past revealed rounds. Re-runnable: wipes all data first.
//   npm run seed                 (uses DATABASE_URL; unset = PGlite in ./data/pglite)
//   npm run seed -- --force      (required when NODE_ENV=production: it WIPES the database)
import 'dotenv/config';
import { now } from './clock.js';
import { all, openDb, wipe, type DB } from './db.js';
import { createPlayer, recordPick } from './game.js';
import { settleDue } from './settle.js';
import { CATALOG, type Avatar } from './shop.js';
import { addDays, lastRevealedRoundIdAt, opensAt, phaseAt, roundIdAt } from './time.js';

const PLAYER_COUNT = 40;
const ROUNDS = 14;
const NO_WINNER_ROUNDS_AGO = 5; // one round with no unique number

// Deterministic PRNG so the seeded data looks the same each run.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(1111);
const randInt = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const choice = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

// Humans crowd the small numbers (and 7, 13, 11...).
const WEIGHTS: [number, number][] = [
  [1, 34], [2, 26], [3, 28], [4, 18], [5, 20], [6, 13], [7, 26], [8, 11], [9, 10], [10, 12],
  [11, 6], [12, 5], [13, 8], [14, 4], [15, 4], [16, 3], [17, 4], [18, 3], [19, 3], [20, 3],
];
for (let n = 21; n <= 50; n++) WEIGHTS.push([n, n % 10 === 0 || n === 42 ? 2 : 0.7]);
const TOTAL_W = WEIGHTS.reduce((s, [, w]) => s + w, 0);

function humanNumber(): number {
  if (rand() < 0.05) return randInt(51, 500);
  let r = rand() * TOTAL_W;
  for (const [n, w] of WEIGHTS) {
    r -= w;
    if (r < 0) return n;
  }
  return 1;
}

function randomAvatar(): { avatar: Avatar; paid: string[] } {
  const bySlot = (slot: string) => CATALOG.filter((i) => i.slot === slot);
  const avatar = {} as Avatar;
  const paid: string[] = [];
  for (const slot of ['bg', 'face', 'hat', 'eyes'] as const) {
    const items = bySlot(slot);
    const free = items.filter((i) => i.price === 0);
    const item = rand() < 0.25 ? choice(items) : choice(free);
    avatar[slot] = item.value;
    if (item.price > 0) paid.push(item.id);
  }
  return { avatar, paid };
}

export async function seed(db: DB, at: Date = now()): Promise<{ players: number; rounds: string[]; openPicks: number }> {
  await wipe(db);
  const createdAt = new Date(at.getTime() - (ROUNDS + 2) * 86_400_000);

  const players: { id: string; loyalty: number }[] = [];
  for (let i = 0; i < PLAYER_COUNT; i++) {
    const { avatar, paid } = randomAvatar();
    const p = await createPlayer(db, createdAt, { googleSub: `seed:${i}`, email: `seed${i}@example.com`, avatar });
    for (const item of paid) {
      await db.query('INSERT INTO owned_items (player_id, item_id, created_at) VALUES ($1, $2, $3)', [p.id, item, createdAt.toISOString()]);
    }
    players.push({ id: p.id, loyalty: 0.45 + rand() * 0.5 });
  }

  const last = lastRevealedRoundIdAt(at);
  const rounds = Array.from({ length: ROUNDS }, (_, i) => addDays(last, i - (ROUNDS - 1)));

  for (const roundId of rounds) {
    const pickers = players.filter((p) => rand() < p.loyalty);
    const numbers = pickers.map(() => humanNumber());

    if (roundId === addDays(last, -NO_WINNER_ROUNDS_AGO)) {
      // Make every number shared: move singletons onto the most crowded number.
      const counts = () => numbers.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<number, number>());
      let c = counts();
      const crowded = [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
      numbers.forEach((n, i) => {
        if (c.get(n) === 1) numbers[i] = crowded;
      });
      c = counts();
      if ([...c.values()].some((v) => v === 1)) throw new Error('seed: no-winner round still has a unique number');
    }

    const start = opensAt(roundId).getTime();
    for (const [i, p] of pickers.entries()) {
      const t = new Date(start + randInt(5, 23 * 60 - 20) * 60_000);
      await recordPick(db, p.id, roundId, numbers[i], t);
    }
  }

  await settleDue(db, at);

  // A banner message from the latest winner.
  await db.query('UPDATE rounds SET banner_message = $1 WHERE id = $2 AND winning_number IS NOT NULL', ['first try, no notes', last]);

  // Some picks in the currently open round so "N playing" is non-zero.
  let openPicks = 0;
  if (phaseAt(at) === 'open') {
    const openId = roundIdAt(at);
    const start = opensAt(openId).getTime();
    for (const p of players.slice(0, 18)) {
      const t = new Date(Math.min(at.getTime(), start + randInt(1, 600) * 60_000));
      await recordPick(db, p.id, openId, humanNumber(), t);
      openPicks++;
    }
  }

  return { players: players.length, rounds, openPicks };
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('seed.ts');
if (isMain) {
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('Refusing to seed: NODE_ENV=production and seeding WIPES all data. Re-run with --force if you really mean it.');
    process.exit(1);
  }
  const db = await openDb();
  try {
    const res = await seed(db);
    const summary = await all(db, 'SELECT id, players, unique_count AS uniques, winning_number AS winner FROM rounds ORDER BY id');
    console.log(`Seeded ${db.label}: ${res.players} players, ${res.rounds.length} rounds, ${res.openPicks} open-round picks`);
    console.table(summary);
  } finally {
    await db.close();
  }
}
