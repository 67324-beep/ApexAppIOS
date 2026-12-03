// 100 % local storage (expo-sqlite). Nothing leaves the phone.
import * as SQLite from 'expo-sqlite';
import type { SleepNight, StepBucket, TimedValue } from '../ble/protocol';

export type SampleKind = 'hr' | 'hrv' | 'stress' | 'spo2' | 'temp';

const SCHEMA_VERSION = 1;
const KEEP_DAYS = 180;

const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS samples (
  kind  TEXT    NOT NULL,
  ts    INTEGER NOT NULL,
  value REAL    NOT NULL,
  PRIMARY KEY (kind, ts)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS steps (
  ts     INTEGER PRIMARY KEY,
  steps  INTEGER NOT NULL,
  meters INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sleep_nights (
  day       TEXT PRIMARY KEY,
  start_ts  INTEGER NOT NULL,
  end_ts    INTEGER NOT NULL,
  segments  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function db(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const d = await SQLite.openDatabaseAsync('apex.db');
      await d.execAsync(SCHEMA);
      await d.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      return d;
    })().catch((e) => {
      dbPromise = null; // allow a retry instead of caching the failure forever
      throw e;
    });
  }
  return dbPromise;
}

async function insertMany(sql: string, rows: (string | number)[][]): Promise<void> {
  if (!rows.length) return;
  const d = await db();
  await d.withTransactionAsync(async () => {
    const stmt = await d.prepareAsync(sql);
    try {
      for (const r of rows) await stmt.executeAsync(r);
    } finally {
      await stmt.finalizeAsync(); // always release the native statement
    }
  });
}

export const LocalDb = {
  async saveSamples(kind: SampleKind, values: TimedValue[]) {
    await insertMany(
      'INSERT OR REPLACE INTO samples (kind, ts, value) VALUES (?, ?, ?)',
      values.map((v) => [kind, v.ts, v.value]),
    );
  },

  async saveSteps(buckets: StepBucket[]) {
    await insertMany(
      'INSERT OR REPLACE INTO steps (ts, steps, meters) VALUES (?, ?, ?)',
      buckets.map((b) => [b.ts, b.steps, b.meters]),
    );
  },

  async saveSleep(nights: SleepNight[]) {
    await insertMany(
      'INSERT OR REPLACE INTO sleep_nights (day, start_ts, end_ts, segments) VALUES (?, ?, ?, ?)',
      nights.map((n) => [n.day, n.start, n.end, JSON.stringify(n.segments)]),
    );
  },

  async samples(kind: SampleKind, from: number, to: number = Date.now()): Promise<TimedValue[]> {
    const d = await db();
    return d.getAllAsync<TimedValue>(
      'SELECT ts, value FROM samples WHERE kind = ? AND ts BETWEEN ? AND ? ORDER BY ts',
      [kind, from, to],
    );
  },

  async steps(from: number, to: number = Date.now()): Promise<StepBucket[]> {
    const d = await db();
    return d.getAllAsync<StepBucket>('SELECT ts, steps, meters FROM steps WHERE ts BETWEEN ? AND ? ORDER BY ts', [
      from,
      to,
    ]);
  },

  async sleepNights(fromDay: string): Promise<SleepNight[]> {
    const d = await db();
    const rows = await d.getAllAsync<{ day: string; start_ts: number; end_ts: number; segments: string }>(
      'SELECT day, start_ts, end_ts, segments FROM sleep_nights WHERE day >= ? ORDER BY day',
      [fromDay],
    );
    return rows.flatMap((r) => {
      try {
        return [{ day: r.day, start: r.start_ts, end: r.end_ts, segments: JSON.parse(r.segments) }];
      } catch {
        return []; // a corrupted row must never break the screen
      }
    });
  },

  async get<T>(key: string, fallback: T): Promise<T> {
    try {
      const d = await db();
      const row = await d.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
      return row ? (JSON.parse(row.value) as T) : fallback;
    } catch {
      return fallback;
    }
  },

  async set(key: string, value: unknown) {
    const d = await db();
    await d.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  },

  async remove(key: string) {
    const d = await db();
    await d.runAsync('DELETE FROM kv WHERE key = ?', [key]);
  },

  /** Keeps the database small: drops raw data older than ~6 months. */
  async prune() {
    const d = await db();
    const limit = Date.now() - KEEP_DAYS * 86_400_000;
    const limitDay = new Date(limit).toISOString().slice(0, 10);
    await d.runAsync('DELETE FROM samples WHERE ts < ?', [limit]);
    await d.runAsync('DELETE FROM steps WHERE ts < ?', [limit]);
    await d.runAsync('DELETE FROM sleep_nights WHERE day < ?', [limitDay]);
  },
};
