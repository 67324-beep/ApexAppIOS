/**
 * Health scoring built ONLY on what the Colmi R09 really records:
 *   heart rate every 5 min · HRV & stress every 30 min (firmware-dependent) · SpO2 ·
 *   skin temperature (firmware-dependent) · sleep stages · steps.
 * The ring has no respiratory-rate or beat-to-beat (RR) output, so nothing here uses them.
 * Every metric is optional: a missing input lowers confidence, it never produces a fake value.
 */
import { dayKey, localMidnight, type SleepNight, type SleepSegment, type StepBucket, type TimedValue } from '../ble/protocol';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RawData {
  hr: TimedValue[];
  hrv: TimedValue[];
  stress: TimedValue[];
  spo2: TimedValue[];
  temp: TimedValue[];
  steps: StepBucket[];
  sleep: SleepNight[];
}

export interface NightSummary {
  day: string;
  start: number;
  end: number;
  /** false when no sleep record exists and a default 1 h – 6 h window was used. */
  measured: boolean;
  segments: SleepSegment[];
  asleepMin: number;
  awakeMin: number;
  deepMin: number;
  remMin: number;
  lightMin: number;
  efficiencyPct: number | null;
  restingHr: number | null;
  hrv: number | null;
  spo2: number | null;
  temp: number | null;
}

interface Stat {
  mean: number;
  sd: number;
  n: number;
}

export interface Baseline {
  nights: number;
  hrv: Stat | null;
  rhr: Stat | null;
  temp: Stat | null;
  sleepNeedMin: number;
  usualWakeMin: number | null;
}

export type RecoveryState = 'green' | 'yellow' | 'red';

export interface Driver {
  label: string;
  effect: 'up' | 'down' | 'neutral';
  detail: string;
}

export type Recovery =
  | { kind: 'score'; score: number; state: RecoveryState; drivers: Driver[] }
  | { kind: 'learning'; nightsLeft: number }
  | { kind: 'no-data' };

export interface DaySummary {
  day: string;
  night: NightSummary | null;
  baseline: Baseline;
  recovery: Recovery;
  effort: { score: number; target: number | null; activeMinutes: number };
  steps: number;
  distanceKm: number;
  stressAvg: number | null;
  tempDelta: number | null;
  sleepNeedMin: number;
  bedtime: string | null;
  advice: string[];
}

// ---------------------------------------------------------------------------
// Small statistics helpers
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const round1 = (x: number) => Math.round(x * 10) / 10;

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function stat(xs: number[], minN: number): Stat | null {
  if (xs.length < minN) return null;
  const m = mean(xs);
  const sd = Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
  return { mean: m, sd, n: xs.length };
}

const within = (vs: TimedValue[], from: number, to: number) => vs.filter((v) => v.ts >= from && v.ts <= to);

/**
 * Removes isolated optical spikes (e.g. 62 → 165 → 60 bpm while still), a common artefact
 * of ring sensors. A point is dropped when it jumps > 35 bpm away from BOTH neighbours.
 */
export function cleanHeartRate(samples: TimedValue[]): TimedValue[] {
  return samples.filter((s, i) => {
    const prev = samples[i - 1];
    const next = samples[i + 1];
    if (!prev || !next) return true;
    const close = next.ts - prev.ts <= 20 * 60_000;
    return !(close && Math.abs(s.value - prev.value) > 35 && Math.abs(s.value - next.value) > 35);
  });
}

// ---------------------------------------------------------------------------
// Night
// ---------------------------------------------------------------------------

export function summarizeNight(day: string, record: SleepNight | undefined, data: RawData): NightSummary | null {
  let start: number;
  let end: number;
  let segments: SleepSegment[] = [];
  if (record) {
    ({ start, end, segments } = record);
  } else {
    const [y, m, d] = day.split('-').map(Number);
    start = new Date(y, m - 1, d, 1).getTime();
    end = new Date(y, m - 1, d, 6).getTime();
  }

  const hr = cleanHeartRate(within(data.hr, start, end)).map((v) => v.value);
  const hrv = within(data.hrv, start, end).map((v) => v.value);
  const spo2 = within(data.spo2, start, end).map((v) => v.value);
  const temp = within(data.temp, start, end).map((v) => v.value);
  if (!record && hr.length < 6) return null; // nothing worn that night

  const by = (stage: SleepSegment['stage']) => segments.filter((s) => s.stage === stage).reduce((a, s) => a + s.minutes, 0);
  const awakeMin = by('awake');
  const total = segments.reduce((a, s) => a + s.minutes, 0);
  const lowest = [...hr].sort((a, b) => a - b).slice(0, Math.max(3, Math.round(hr.length * 0.2)));

  return {
    day,
    start,
    end,
    measured: !!record,
    segments,
    asleepMin: total - awakeMin,
    awakeMin,
    deepMin: by('deep'),
    remMin: by('rem'),
    lightMin: by('light'),
    efficiencyPct: total > 0 ? Math.round(((total - awakeMin) / total) * 100) : null,
    restingHr: hr.length >= 3 ? Math.round(mean(lowest)) : null,
    hrv: hrv.length >= 2 ? Math.round(median(hrv)) : null,
    spo2: spo2.length >= 2 ? Math.round(mean(spo2)) : null,
    temp: temp.length >= 3 ? Math.round(median(temp) * 100) / 100 : null,
  };
}

// ---------------------------------------------------------------------------
// Personal baseline (rolling, from previous nights only)
// ---------------------------------------------------------------------------

export function buildBaseline(previous: NightSummary[]): Baseline {
  const recent = previous.slice(-30);
  const num = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  const measured = recent.filter((n) => n.measured && n.asleepMin > 180);
  const wakes = measured.slice(-7).map((n) => {
    const d = new Date(n.end);
    return d.getHours() * 60 + d.getMinutes();
  });
  const usualSleep = median(measured.slice(-14).map((n) => n.asleepMin));
  return {
    nights: recent.filter((n) => n.restingHr !== null).length,
    hrv: stat(num(recent.map((n) => n.hrv)), 4),
    rhr: stat(num(recent.map((n) => n.restingHr)), 4),
    temp: stat(num(recent.map((n) => n.temp)), 3),
    // Personal need: at least 7 h, otherwise what you usually manage on good nights.
    sleepNeedMin: Math.round(Math.max(420, Math.min(540, Number.isNaN(usualSleep) ? 450 : usualSleep))),
    usualWakeMin: wakes.length >= 3 ? Math.round(median(wakes)) : null,
  };
}

// ---------------------------------------------------------------------------
// Recovery (1–99)
// ---------------------------------------------------------------------------

export const MIN_NIGHTS_FOR_SCORE = 4;

export function computeRecovery(night: NightSummary | null, base: Baseline): Recovery {
  if (!night || night.restingHr === null) return { kind: 'no-data' };
  if (base.nights < MIN_NIGHTS_FOR_SCORE || !base.rhr) {
    return { kind: 'learning', nightsLeft: Math.max(1, MIN_NIGHTS_FOR_SCORE - base.nights) };
  }

  const drivers: Driver[] = [];
  const zRhr = (night.restingHr - base.rhr.mean) / Math.max(base.rhr.sd, 1.5);
  const zHrv = night.hrv !== null && base.hrv ? (night.hrv - base.hrv.mean) / Math.max(base.hrv.sd, 3) : null;
  const sleepPerf = night.measured ? Math.min(100, (night.asleepMin / base.sleepNeedMin) * 100) : null;
  const tempDelta = night.temp !== null && base.temp ? night.temp - base.temp.mean : null;

  let raw = 58;
  if (zHrv !== null) {
    raw += 20 * zHrv - 12 * zRhr;
    drivers.push({
      label: 'Variabilité cardiaque',
      effect: zHrv > 0.5 ? 'up' : zHrv < -0.5 ? 'down' : 'neutral',
      detail: zHrv > 0.5 ? 'Plus haute que d’habitude' : zHrv < -0.5 ? 'Plus basse que d’habitude' : 'Dans votre normale',
    });
  } else {
    raw += -16 * zRhr;
  }
  drivers.push({
    label: 'Pouls au repos',
    effect: zRhr < -0.5 ? 'up' : zRhr > 0.5 ? 'down' : 'neutral',
    detail: zRhr < -0.5 ? 'Plus bas que d’habitude' : zRhr > 0.5 ? 'Plus élevé que d’habitude' : 'Dans votre normale',
  });
  if (sleepPerf !== null) {
    raw += (zHrv !== null ? 0.3 : 0.4) * (sleepPerf - 85);
    drivers.push({
      label: 'Sommeil',
      effect: sleepPerf >= 90 ? 'up' : sleepPerf < 75 ? 'down' : 'neutral',
      detail: sleepPerf >= 90 ? 'Vous avez assez dormi' : sleepPerf < 75 ? 'Nuit trop courte' : 'Un peu juste',
    });
  }
  if (tempDelta !== null) {
    raw -= Math.min(15, Math.max(0, Math.abs(tempDelta) - 0.3) * 15);
    drivers.push({
      label: 'Température de la peau',
      effect: Math.abs(tempDelta) > 0.5 ? 'down' : 'neutral',
      detail: Math.abs(tempDelta) > 0.5 ? (tempDelta > 0 ? 'Plus chaude que d’habitude' : 'Plus fraîche que d’habitude') : 'Stable',
    });
  }

  const score = Math.max(1, Math.min(99, Math.round(raw)));
  const state: RecoveryState = score >= 67 ? 'green' : score >= 34 ? 'yellow' : 'red';
  return { kind: 'score', score, state, drivers };
}

// ---------------------------------------------------------------------------
// Effort (0–21) from the ring's heart-rate log
// ---------------------------------------------------------------------------

export function computeEffort(params: {
  hr: TimedValue[];
  restingHr: number;
  maxHr: number;
}): { score: number; activeMinutes: number } {
  const { restingHr, maxHr } = params;
  const reserve = Math.max(40, maxHr - restingHr);
  const hr = cleanHeartRate(params.hr);
  let load = 0;
  let activeMinutes = 0;
  hr.forEach((s, i) => {
    const gap = i + 1 < hr.length ? (hr[i + 1].ts - s.ts) / 60_000 : 5;
    const minutes = Math.min(10, Math.max(1, gap)); // one sample stands for its slot, never for a gap
    const intensity = Math.max(0, Math.min(1, (s.value - restingHr) / reserve));
    if (intensity >= 0.3) load += minutes * intensity * 0.64 * Math.exp(1.92 * intensity);
    if (intensity >= 0.5) activeMinutes += minutes;
  });
  return { score: round1(21 * (1 - Math.exp(-load / 70))), activeMinutes: Math.round(activeMinutes) };
}

export function effortLabel(score: number): string {
  if (score < 8) return 'Légère';
  if (score < 14) return 'Modérée';
  if (score < 18) return 'Élevée';
  return 'Très élevée';
}

/** Recommended effort for the day, from recovery (green ≈ 14–18, red ≈ 6–9). */
export const effortTarget = (recovery: number) => round1(6 + (recovery / 100) * 12);

// ---------------------------------------------------------------------------
// Sleep need & bedtime
// ---------------------------------------------------------------------------

export function computeSleepNeedMinutes(params: {
  baseNeedMin: number;
  effortToday: number;
  recentNights: NightSummary[];
}): number {
  const effortExtra = Math.round(Math.max(0, params.effortToday - 10) * 5);
  const debt = params.recentNights
    .filter((n) => n.measured)
    .slice(-3)
    .reduce((a, n) => a + Math.max(0, params.baseNeedMin - n.asleepMin), 0);
  const repay = Math.min(60, Math.round(debt / 3));
  return Math.min(600, params.baseNeedMin + effortExtra + repay);
}

export function suggestedBedtime(needMin: number, usualWakeMin: number | null): string | null {
  if (usualWakeMin === null) return null;
  const t = (((usualWakeMin - needMin - 15) % 1440) + 1440) % 1440; // 15 min to fall asleep
  const rounded = Math.round(t / 5) * 5;
  return `${Math.floor(rounded / 60) % 24}h${`${rounded % 60}`.padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Full day
// ---------------------------------------------------------------------------

export function buildDays(data: RawData, opts: { days: number; maxHr: number; now?: Date }): DaySummary[] {
  const now = opts.now ?? new Date();
  const sleepByDay = new Map<string, SleepNight>();
  for (const n of data.sleep) {
    const prev = sleepByDay.get(n.day);
    if (!prev || n.end - n.start > prev.end - prev.start) sleepByDay.set(n.day, n); // keep the main sleep
  }

  // Oldest history first so each day only uses previous nights for its baseline.
  const firstTs = Math.min(
    ...[data.hr[0]?.ts, data.sleep[0]?.start, now.getTime() - opts.days * DAY].filter((x): x is number => !!x),
  );
  const totalDays = Math.min(60, Math.ceil((now.getTime() - firstTs) / DAY) + 1);
  const nights: NightSummary[] = [];
  const out: DaySummary[] = [];

  for (let back = totalDays - 1; back >= 0; back--) {
    const midnight = localMidnight(back, now);
    const key = dayKey(midnight);
    const baseline = buildBaseline(nights);
    const night = summarizeNight(key, sleepByDay.get(key), data);
    if (night) nights.push(night);
    if (back >= opts.days) continue;

    const dayEnd = midnight.getTime() + DAY;
    const awakeHr = within(data.hr, night?.end ?? midnight.getTime(), dayEnd);
    const resting = baseline.rhr?.mean ?? night?.restingHr ?? 60;
    const effort = computeEffort({ hr: awakeHr, restingHr: resting, maxHr: opts.maxHr });
    const recovery = computeRecovery(night, baseline);
    const steps = data.steps.filter((b) => b.ts >= midnight.getTime() && b.ts < dayEnd);
    const stress = within(data.stress, midnight.getTime(), dayEnd).map((v) => v.value);
    const tempDelta = night?.temp != null && baseline.temp ? round1(night.temp - baseline.temp.mean) : null;
    const sleepNeedMin = computeSleepNeedMinutes({
      baseNeedMin: baseline.sleepNeedMin,
      effortToday: effort.score,
      recentNights: nights,
    });

    const summary: DaySummary = {
      day: key,
      night,
      baseline,
      recovery,
      effort: { ...effort, target: recovery.kind === 'score' ? effortTarget(recovery.score) : null },
      steps: steps.reduce((a, b) => a + b.steps, 0),
      distanceKm: round1(steps.reduce((a, b) => a + b.meters, 0) / 1000),
      stressAvg: stress.length >= 3 ? Math.round(mean(stress)) : null,
      tempDelta,
      sleepNeedMin,
      bedtime: suggestedBedtime(sleepNeedMin, baseline.usualWakeMin),
      advice: [],
    };
    summary.advice = buildAdvice(summary);
    out.push(summary);
  }
  return out;
}

/** Plain-language advice. Never a diagnosis. */
export function buildAdvice(d: DaySummary): string[] {
  const tips: string[] = [];
  if (d.recovery.kind === 'score') {
    if (d.recovery.state === 'green') tips.push('Votre corps a bien récupéré : c’est une bonne journée pour un effort soutenu.');
    if (d.recovery.state === 'yellow') tips.push('Récupération moyenne : bougez, mais sans forcer.');
    if (d.recovery.state === 'red') tips.push('Votre corps a besoin de repos : privilégiez la marche, l’hydratation et une nuit plus longue.');
  }
  if (d.tempDelta !== null && d.tempDelta >= 0.5) {
    tips.push(
      `Votre peau était plus chaude que d’habitude cette nuit (+${d.tempDelta.toFixed(1).replace('.', ',')} °C). ` +
        'Cela peut venir d’un repas tardif, d’alcool, de la fatigue ou d’un début de rhume : écoutez votre corps.',
    );
  }
  if (d.night?.measured && d.night.asleepMin < d.baseline.sleepNeedMin - 60) {
    tips.push('Nuit courte : un coucher plus tôt ce soir vous aidera à récupérer.');
  }
  if (d.night?.spo2 != null && d.night.spo2 < 92) {
    tips.push('L’oxygène mesuré cette nuit était plus bas que la normale. Si cela se répète, parlez-en à un médecin.');
  }
  return tips;
}
