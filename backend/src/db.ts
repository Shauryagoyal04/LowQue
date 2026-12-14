import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

// Each entry upgrades the schema by one version (PRAGMA user_version).
const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE players (
    id              TEXT PRIMARY KEY,
    display_name    TEXT NOT NULL,
    display_name_lc TEXT NOT NULL UNIQUE,
    google_sub      TEXT UNIQUE,
    email           TEXT,
    avatar_bg       TEXT NOT NULL DEFAULT 'lime',
    avatar_face     TEXT NOT NULL DEFAULT 'yellow',
    avatar_hat      TEXT NOT NULL DEFAULT 'none',
    avatar_eyes     TEXT NOT NULL DEFAULT 'dot',
    streak          INTEGER NOT NULL DEFAULT 0,
    last_pick_round TEXT,
    created_at      TEXT NOT NULL
  );

  CREATE TABLE sessions (
    id         TEXT PRIMARY KEY,
    player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );
  CREATE INDEX sessions_player ON sessions(player_id);

  -- player_id becomes NULL when a pick is orphaned by an account merge conflict
  -- in an already-settled round (kept so historical counts stay correct).
  CREATE TABLE picks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id     TEXT NOT NULL,
    player_id    TEXT REFERENCES players(id) ON DELETE SET NULL,
    number       INTEGER NOT NULL,
    streak       INTEGER NOT NULL DEFAULT 1,
    streak_bonus INTEGER NOT NULL DEFAULT 0,
    tier         INTEGER,
    coins        INTEGER NOT NULL DEFAULT 0,
    rank         INTEGER,
    created_at   TEXT NOT NULL,
    UNIQUE (round_id, player_id)
  );
  CREATE INDEX picks_round_number ON picks(round_id, number);
  CREATE INDEX picks_player ON picks(player_id);

  CREATE TABLE coin_tx (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    amount     INTEGER NOT NULL,
    reason     TEXT NOT NULL CHECK (reason IN ('win_tier1','win_tier2','win_tier3','streak','purchase','merge')),
    round_id   TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX coin_tx_player ON coin_tx(player_id);

  -- One row per settled round. Banner state for the round's winner lives here too.
  CREATE TABLE rounds (
    id               TEXT PRIMARY KEY,
    settled_at       TEXT NOT NULL,
    players          INTEGER NOT NULL,
    unique_count     INTEGER NOT NULL,
    winning_number   INTEGER,
    winner_pick_id   INTEGER REFERENCES picks(id),
    banner_message   TEXT,
    message_hidden   INTEGER NOT NULL DEFAULT 0,
    banner_hidden    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE owned_items (
    player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    item_id    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (player_id, item_id)
  );
  `,
];

export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function openDb(dbPath: string = process.env.DATABASE_PATH || './data/lowque.db'): DB {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

/** Delete all game data (used by the seed script). */
export function wipe(db: DB): void {
  db.transaction(() => {
    db.exec(`
      DELETE FROM rounds;
      DELETE FROM coin_tx;
      DELETE FROM owned_items;
      DELETE FROM picks;
      DELETE FROM sessions;
      DELETE FROM players;
      DELETE FROM sqlite_sequence;
    `);
  })();
}
