import { useCallback, useEffect, useState } from 'react';
import { buildDays, type DaySummary, type RawData } from '../engine/physiology';
import { LocalDb } from '../storage/LocalPersonalDb';
import { dayKey } from '../ble/protocol';

const HISTORY_DAYS = 45; // enough for a 30-night personal baseline + 14 days of trends

export interface Profile {
  age: number;
}

export const DEFAULT_PROFILE: Profile = { age: 35 };

/** Tanaka formula, more accurate than "220 − age" for adults. */
export const maxHeartRate = (age: number) => Math.round(208 - 0.7 * age);

export function useProfile() {
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  useEffect(() => {
    let alive = true;
    LocalDb.get<Profile>('profile', DEFAULT_PROFILE).then((p) => alive && setProfile({ ...DEFAULT_PROFILE, ...p }));
    return () => {
      alive = false;
    };
  }, []);
  const update = useCallback((p: Profile) => {
    setProfile(p);
    LocalDb.set('profile', p).catch(() => {});
  }, []);
  return [profile, update] as const;
}

/** Loads stored ring data and turns it into daily summaries (most recent last). */
export function useHealth(dataVersion: number, age: number) {
  const [days, setDays] = useState<DaySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true; // ignore results that arrive after unmount / a newer load
    (async () => {
      try {
        const from = Date.now() - HISTORY_DAYS * 86_400_000;
        const [hr, hrv, stress, spo2, temp, steps, sleep] = await Promise.all([
          LocalDb.samples('hr', from),
          LocalDb.samples('hrv', from),
          LocalDb.samples('stress', from),
          LocalDb.samples('spo2', from),
          LocalDb.samples('temp', from),
          LocalDb.steps(from),
          LocalDb.sleepNights(dayKey(from)),
        ]);
        const data: RawData = { hr, hrv, stress, spo2, temp, steps, sleep };
        const result = buildDays(data, { days: 14, maxHr: maxHeartRate(age) });
        if (alive) {
          setDays(result);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [dataVersion, age]);

  return { days, today: days[days.length - 1] ?? null, loading, failed };
}
