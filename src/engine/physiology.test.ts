import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, localMidnight, type SleepNight, type TimedValue } from '../ble/protocol';
import {
  buildDays,
  cleanHeartRate,
  computeEffort,
  computeRecovery,
  suggestedBedtime,
  type Baseline,
  type NightSummary,
  type RawData,
} from './physiology';

const MIN = 60_000;
const now = new Date(2026, 11, 4, 12, 0);

function fakeData(nights: number, opts: { lastHrv?: number; lastRhr?: number; withTemp?: boolean } = {}): RawData {
  const data: RawData = { hr: [], hrv: [], stress: [], spo2: [], temp: [], steps: [], sleep: [] };
  for (let back = nights - 1; back >= 0; back--) {
    const wake = localMidnight(back, now);
    const start = wake.getTime() - 60 * MIN; // 23:00
    const end = wake.getTime() + 7 * 60 * MIN; // 07:00
    const last = back === 0;
    const night: SleepNight = {
      day: dayKey(wake),
      start,
      end,
      segments: [
        { stage: 'light', start, minutes: 200 },
        { stage: 'deep', start: start + 200 * MIN, minutes: 100 },
        { stage: 'rem', start: start + 300 * MIN, minutes: 150 },
        { stage: 'awake', start: start + 450 * MIN, minutes: 30 },
      ],
    };
    data.sleep.push(night);
    for (let t = start; t <= end; t += 5 * MIN) {
      data.hr.push({ ts: t, value: (last && opts.lastRhr) || 55 + (back % 3) });
    }
    for (let t = start; t <= end; t += 30 * MIN) {
      data.hrv.push({ ts: t, value: (last && opts.lastHrv) || 50 + (back % 4) * 2 });
      if (opts.withTemp) data.temp.push({ ts: t, value: last ? 35.2 : 34.5 + (back % 2) * 0.1 });
    }
  }
  return data;
}

test('spike removal keeps real changes', () => {
  const s: TimedValue[] = [60, 62, 165, 61, 63, 120, 125, 130].map((v, i) => ({ ts: i * 5 * MIN, value: v }));
  assert.deepEqual(cleanHeartRate(s).map((x) => x.value), [60, 62, 61, 63, 120, 125, 130]);
});

test('learning phase before 4 nights, then a score', () => {
  const few = buildDays(fakeData(3), { days: 1, maxHr: 190, now });
  assert.equal(few[0].recovery.kind, 'learning');

  const good = buildDays(fakeData(12, { lastHrv: 70, lastRhr: 52 }), { days: 1, maxHr: 190, now })[0];
  const bad = buildDays(fakeData(12, { lastHrv: 35, lastRhr: 64 }), { days: 1, maxHr: 190, now })[0];
  assert.equal(good.recovery.kind, 'score');
  assert.equal(bad.recovery.kind, 'score');
  if (good.recovery.kind === 'score' && bad.recovery.kind === 'score') {
    assert.equal(good.recovery.state, 'green');
    assert.equal(bad.recovery.state, 'red');
    assert.ok(good.effort.target! > bad.effort.target!);
  }
});

test('missing HRV and temperature never break the score', () => {
  const d = fakeData(10);
  d.hrv = [];
  const day = buildDays(d, { days: 1, maxHr: 190, now })[0];
  assert.equal(day.recovery.kind, 'score');
  assert.equal(day.tempDelta, null);
  assert.equal(day.night?.hrv, null);
});

test('elevated night temperature is reported and lowers recovery', () => {
  const day = buildDays(fakeData(10, { withTemp: true }), { days: 1, maxHr: 190, now })[0];
  assert.ok(day.tempDelta !== null && day.tempDelta >= 0.5);
  assert.ok(day.advice.some((a) => a.includes('plus chaude')));
});

test('no data at all → no-data, no crash', () => {
  const empty: RawData = { hr: [], hrv: [], stress: [], spo2: [], temp: [], steps: [], sleep: [] };
  const days = buildDays(empty, { days: 7, maxHr: 190, now });
  assert.equal(days.length, 7);
  assert.ok(days.every((d) => d.recovery.kind === 'no-data' && d.effort.score === 0));
});

test('effort: sitting all day is low, a run is high', () => {
  const day = (bpm: number, minutes: number) =>
    Array.from({ length: minutes / 5 }, (_, i) => ({ ts: i * 5 * MIN, value: bpm }));
  const sitting = computeEffort({ hr: day(75, 600), restingHr: 58, maxHr: 190 });
  const run = computeEffort({ hr: [...day(75, 300), ...day(160, 60).map((s) => ({ ...s, ts: s.ts + 300 * MIN }))], restingHr: 58, maxHr: 190 });
  assert.equal(sitting.score, 0);
  assert.ok(run.score >= 12, `run effort ${run.score}`);
  assert.ok(run.activeMinutes >= 55);
});

test('recovery without baseline sd does not divide by zero', () => {
  const base: Baseline = {
    nights: 5,
    hrv: { mean: 50, sd: 0, n: 5 },
    rhr: { mean: 55, sd: 0, n: 5 },
    temp: null,
    sleepNeedMin: 450,
    usualWakeMin: 420,
  };
  const night = { restingHr: 55, hrv: 50, measured: true, asleepMin: 450, temp: null } as NightSummary;
  const r = computeRecovery(night, base);
  assert.equal(r.kind, 'score');
  if (r.kind === 'score') assert.ok(Number.isFinite(r.score));
});

test('bedtime suggestion wraps around midnight', () => {
  assert.equal(suggestedBedtime(480, 7 * 60), '22h45');
  assert.equal(suggestedBedtime(480, 30), '16h15');
  assert.equal(suggestedBedtime(480, null), null);
});
