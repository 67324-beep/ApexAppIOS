// Personal Ring Calibration, False HR Spike Scrubber & Sleep Window Re-Evaluator

export interface PersonalSensorCalibration {
  hrOffsetBpm: number;       // e.g. -3 bpm if cheap ring reads slightly high vs chest strap
  spo2OffsetPct: number;     // e.g. +1.0 %
  tempOffsetC: number;       // e.g. -0.2 °C
  hrvScaleFactor: number;    // default 1.0
  maxPlausibleRestJumpBpm: number; // default 35 bpm jump inside 60s when not in workout
}

export const DEFAULT_CALIBRATION: PersonalSensorCalibration = {
  hrOffsetBpm: 0,
  spo2OffsetPct: 0,
  tempOffsetC: 0,
  hrvScaleFactor: 1.0,
  maxPlausibleRestJumpBpm: 35,
};

export interface TimedHrSample {
  recordedAt: string; // ISO UTC
  bpm: number;
  motionIndex: number;
  isWorkoutActive: boolean;
  ignoredManually?: boolean;
}

/**
 * 1. Applies personal sensor offset and scrubs false PPG spikes common on $20 AliExpress rings
 * (e.g., sudden jump from 62 BPM to 165 BPM for a single 5-min reading while sitting still).
 */
export function scrubAndCalibrateHrSamples(
  samples: TimedHrSample[],
  cal: PersonalSensorCalibration = DEFAULT_CALIBRATION
): { cleaned: TimedHrSample[]; spikesRemovedCount: number } {
  let spikesRemovedCount = 0;
  const cleaned: TimedHrSample[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.ignoredManually) {
      spikesRemovedCount++;
      continue;
    }

    const calibratedBpm = Math.max(35, Math.min(230, Math.round(s.bpm + cal.hrOffsetBpm)));
    const prev = cleaned.length > 0 ? cleaned[cleaned.length - 1] : null;
    const next = i + 1 < samples.length ? samples[i + 1] : null;

    // Detect isolated optical artifact spike outside workouts
    if (!s.isWorkoutActive && prev && next) {
      const jumpFromPrev = calibratedBpm - prev.bpm;
      const dropToNext = calibratedBpm - (next.bpm + cal.hrOffsetBpm);
      if (
        jumpFromPrev > cal.maxPlausibleRestJumpBpm &&
        dropToNext > cal.maxPlausibleRestJumpBpm &&
        s.motionIndex < 15
      ) {
        spikesRemovedCount++;
        continue;
      }
    }

    cleaned.push({ ...s, bpm: calibratedBpm });
  }

  return { cleaned, spikesRemovedCount };
}

/**
 * 2. Recalculates nocturnal metrics when the user manually trims Sleep Start / Wake time
 * (Fixes the classic cheap ring bug where watching Netflix at 21:30 is counted as sleep).
 */
export function filterNocturnalWindow<T extends { recordedAt: string }>(
  samples: T[],
  sleepStartIso: string,
  wakeEndIso: string
): T[] {
  const startMs = new Date(sleepStartIso).getTime();
  const endMs = new Date(wakeEndIso).getTime();
  return samples.filter((s) => {
    const t = new Date(s.recordedAt).getTime();
    return t >= startMs && t <= endMs;
  });
}

/**
 * 3. Adaptive BLE Battery Saver Schedule for 15-18mAh Smart Rings
 */
export function getRecommendedBlePollingIntervalSeconds(params: {
  isWorkoutActive: boolean;
  localHour24: number;
  batteryPct: number;
}): { intervalSeconds: number; mode: 'live_workout' | 'nocturnal_hrv' | 'daytime_eco' | 'ultra_low_battery' } {
  if (params.batteryPct <= 12 && !params.isWorkoutActive) {
    return { intervalSeconds: 1800, mode: 'ultra_low_battery' }; // Every 30 mins when <12%
  }
  if (params.isWorkoutActive) {
    return { intervalSeconds: 1, mode: 'live_workout' }; // 1Hz real-time streaming
  }
  if (params.localHour24 >= 1 && params.localHour24 <= 6) {
    return { intervalSeconds: 300, mode: 'nocturnal_hrv' }; // 5-min high-precision nocturnal window
  }
  return { intervalSeconds: 900, mode: 'daytime_eco' }; // 15-min eco sync during daytime
}
