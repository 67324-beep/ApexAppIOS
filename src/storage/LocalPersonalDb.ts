// 100% Local-First Personal Storage (expo-sqlite compatible) + Full JSON Export/Import
// Lets you run the app for personal use at 0 EUR/month without needing a cloud backend.

export const LOCAL_SQLITE_MIGRATION = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS local_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  display_name TEXT NOT NULL DEFAULT 'Moi',
  max_hr_bpm INTEGER NOT NULL DEFAULT 190,
  resting_hr_baseline REAL NOT NULL DEFAULT 58.0,
  hrv_rmssd_baseline REAL NOT NULL DEFAULT 48.0,
  hrv_rmssd_sd REAL NOT NULL DEFAULT 11.0,
  rhr_sd REAL NOT NULL DEFAULT 3.0,
  sleep_baseline_minutes INTEGER NOT NULL DEFAULT 450,
  hr_offset_bpm INTEGER NOT NULL DEFAULT 0,
  spo2_offset_pct REAL NOT NULL DEFAULT 0.0,
  calibrated_nights INTEGER NOT NULL DEFAULT 7
);

CREATE TABLE IF NOT EXISTS local_ring_samples (
  recorded_at TEXT PRIMARY KEY,
  device_mac TEXT NOT NULL,
  heart_rate_bpm INTEGER,
  rr_interval_ms INTEGER,
  spo2_pct REAL,
  skin_temp_c REAL,
  motion_index INTEGER DEFAULT 0,
  ignored_manually INTEGER DEFAULT 0,
  raw_hex TEXT
);

CREATE TABLE IF NOT EXISTS local_daily_cycles (
  cycle_date TEXT PRIMARY KEY,
  recovery_score_pct INTEGER,
  recovery_state TEXT,
  hrv_avg_ms REAL,
  rhr_bpm REAL,
  resp_rate_rpm REAL,
  day_strain_score REAL DEFAULT 0.0,
  sleep_start_iso TEXT,
  sleep_end_iso TEXT,
  sleep_performance_pct INTEGER,
  journal_json TEXT DEFAULT '{}'
);
`;

export interface PersonalBackupBundle {
  exportedAt: string;
  version: string;
  profile: Record<string, unknown>;
  cycles: Record<string, unknown>[];
  samplesCount: number;
}
