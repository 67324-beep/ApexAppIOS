// Physiological Scoring Engine: HRV (RMSSD), Recovery (0-100%), Day Strain (0-21), Sleep Coach

export interface BaselineStats {
  hrvMeanMs: number;
  hrvSdMs: number;
  rhrMeanBpm: number;
  rhrSdBpm: number;
  respRateMeanRpm: number;
  sleepBaselineMins: number;
  calibratedNights: number;
}

/**
 * 1. Computes clean Nocturnal HRV (RMSSD in ms) after rejecting motion artifacts & ectopic beats.
 * Rejects R-R outside [300ms, 2000ms] or consecutive jumps > 20%.
 */
export function computeFilteredRmssd(rrIntervalsMs: number[]): number | null {
  const valid = rrIntervalsMs.filter((rr) => rr >= 300 && rr <= 2000);
  if (valid.length < 10) return null;

  const squaredDiffs: number[] = [];
  for (let i = 0; i < valid.length - 1; i++) {
    const rr1 = valid[i];
    const rr2 = valid[i + 1];
    const relJump = Math.abs(rr2 - rr1) / rr1;
    if (relJump <= 0.20) {
      squaredDiffs.push((rr2 - rr1) ** 2);
    }
  }
  if (squaredDiffs.length < 5) return null;
  const meanSq = squaredDiffs.reduce((acc, v) => acc + v, 0) / squaredDiffs.length;
  return Number(Math.sqrt(meanSq).toFixed(2));
}

/**
 * 2. Computes Daily Recovery Score (1-99%) and color state (green | yellow | red | calibrating)
 */
export function computeRecoveryScore(params: {
  hrvMs: number;
  rhrBpm: number;
  respRateRpm: number;
  sleepPerformancePct: number;
  baseline: BaselineStats;
}): { scorePct: number; state: 'calibrating' | 'green' | 'yellow' | 'red'; optimalStrainTarget: number } {
  const { hrvMs, rhrBpm, respRateRpm, sleepPerformancePct, baseline } = params;

  if (baseline.calibratedNights < 4) {
    return { scorePct: 50, state: 'calibrating', optimalStrainTarget: 10.5 };
  }

  const zHrv = (hrvMs - baseline.hrvMeanMs) / Math.max(baseline.hrvSdMs, 3);
  const zRhr = (rhrBpm - baseline.rhrMeanBpm) / Math.max(baseline.rhrSdBpm, 1.5);
  const zResp = (respRateRpm - baseline.respRateMeanRpm) / 1.2;

  const rawScore = 55 + 22 * zHrv - 12 * zRhr - 4 * zResp + 0.25 * (sleepPerformancePct - 85);
  const scorePct = Math.max(1, Math.min(99, Math.round(rawScore)));

  const state = scorePct >= 67 ? 'green' : scorePct >= 34 ? 'yellow' : 'red';
  // Map Recovery (1-99%) to Recommended Daily Strain (6.0 to 17.5)
  const optimalStrainTarget = Number((6.0 + (scorePct / 100) * 11.5).toFixed(1));

  return { scorePct, state, optimalStrainTarget };
}

/**
 * 3. Computes Day or Activity Strain on a 0.0 - 21.0 logarithmic cardiovascular load scale.
 */
export function computeLogarithmicStrain(params: {
  hrSamples: { bpm: number; durationSeconds: number }[];
  restingHrBpm: number;
  maxHrBpm: number;
}): { strain: number; zonesMinutes: [number, number, number, number, number] } {
  const { hrSamples, restingHrBpm, maxHrBpm } = params;
  const hrReserve = Math.max(40, maxHrBpm - restingHrBpm);

  let weightedImpulse = 0;
  const zonesSeconds: [number, number, number, number, number] = [0, 0, 0, 0, 0];

  for (const sample of hrSamples) {
    const pctMax = sample.bpm / maxHrBpm;
    const hrr = Math.max(0, Math.min(1, (sample.bpm - restingHrBpm) / hrReserve));

    // Categorize into HR Zones 1-5 (50-60%, 60-70%, 70-80%, 80-90%, 90-100% Max HR)
    if (pctMax >= 0.90) zonesSeconds[4] += sample.durationSeconds;
    else if (pctMax >= 0.80) zonesSeconds[3] += sample.durationSeconds;
    else if (pctMax >= 0.70) zonesSeconds[2] += sample.durationSeconds;
    else if (pctMax >= 0.60) zonesSeconds[1] += sample.durationSeconds;
    else if (pctMax >= 0.50) zonesSeconds[0] += sample.durationSeconds;

    if (hrr > 0.20) {
      const minutes = sample.durationSeconds / 60;
      weightedImpulse += minutes * Math.exp(4.2 * hrr);
    }
  }

  const rawStrain = 4.35 * Math.log(1 + weightedImpulse / 18.0);
  const strain = Number(Math.min(20.9, Math.max(0.0, rawStrain)).toFixed(1));
  const zonesMinutes = zonesSeconds.map((s) => Number((s / 60).toFixed(1))) as [
    number,
    number,
    number,
    number,
    number
  ];

  return { strain, zonesMinutes };
}

/**
 * 4. Computes tonight's Sleep Need (in minutes) from base need, today's Strain, and prior Sleep Debt.
 */
export function computeTonightSleepNeedMinutes(params: {
  baseNeedMins: number;
  todayStrain: number;
  priorSleepDebtMins: number;
  napMinsToday: number;
}): number {
  const strainSupplementMins = Math.round(Math.max(0, params.todayStrain - 8) * 4.5);
  const debtRepaymentMins = Math.round(params.priorSleepDebtMins * 0.5);
  return Math.max(300, params.baseNeedMins + strainSupplementMins + debtRepaymentMins - params.napMinsToday);
}
