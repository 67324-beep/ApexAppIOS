export type RingProtocolDriver = 'colmi_uart' | 'jcwear_fff0' | 'standard_gatt';

export interface BiometricRingPacket {
  recordedAt: string;
  heartRateBpm?: number;
  rrIntervalMs?: number;
  spo2Pct?: number;
  skinTempC?: number;
  stepsDelta?: number;
  sleepStage?: 'awake' | 'light' | 'rem' | 'deep';
  batteryPct?: number;
  rawHex: string;
}

export const BLE_UUIDS = {
  COLMI_SERVICE: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  COLMI_TX_WRITE: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  COLMI_RX_NOTIFY: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',

  FFF0_SERVICE: '0000fff0-0000-1000-8000-00805f9b34fb',
  FFF0_WRITE: '0000fff6-0000-1000-8000-00805f9b34fb',
  FFF0_NOTIFY: '0000fff7-0000-1000-8000-00805f9b34fb',

  GATT_HR_SERVICE: '0000180d-0000-1000-8000-00805f9b34fb',
  GATT_HR_MEASUREMENT: '00002a37-0000-1000-8000-00805f9b34fb',
  GATT_BATTERY_SERVICE: '0000180f-0000-1000-8000-00805f9b34fb',
  GATT_BATTERY_LEVEL: '00002a19-0000-1000-8000-00805f9b34fb',
};

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++] ?? 0;
    const hasB2 = i < bytes.length;
    const b2 = hasB2 ? bytes[i++] : 0;
    const hasB3 = i < bytes.length;
    const b3 = hasB3 ? bytes[i++] : 0;

    const triplet = (b1 << 16) | (b2 << 8) | b3;
    result += B64_CHARS[(triplet >> 18) & 0x3f];
    result += B64_CHARS[(triplet >> 12) & 0x3f];
    result += hasB2 ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    result += hasB3 ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return result;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const out: number[] = [];
  let i = 0;
  while (i < clean.length) {
    const c1 = B64_CHARS.indexOf(clean[i++]);
    const c2 = B64_CHARS.indexOf(clean[i++]);
    const c3 = B64_CHARS.indexOf(clean[i++]);
    const c4 = B64_CHARS.indexOf(clean[i++]);

    const triplet = (c1 << 18) | (c2 << 12) | ((c3 & 0x3f) << 6) | (c4 & 0x3f);
    out.push((triplet >> 16) & 0xff);
    if (c3 !== -1 && clean[i - 2] !== '=') out.push((triplet >> 8) & 0xff);
    if (c4 !== -1 && clean[i - 1] !== '=') out.push(triplet & 0xff);
  }
  return new Uint8Array(out);
}

export function buildColmiFrame(cmd: number, payload: number[] = []): Uint8Array {
  const frame = new Uint8Array(16);
  frame[0] = cmd & 0xff;
  for (let i = 0; i < Math.min(payload.length, 14); i++) {
    frame[i + 1] = payload[i] & 0xff;
  }
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    sum = (sum + frame[i]) & 0xff;
  }
  frame[15] = sum;
  return frame;
}

export const COLMI_COMMANDS = {
  readBattery: () => bytesToBase64(buildColmiFrame(0x03)),
  startLiveHr: () => bytesToBase64(buildColmiFrame(0x69, [0x01, 0x01])),
  stopLiveHr: () => bytesToBase64(buildColmiFrame(0x6a, [0x01, 0x00])),
  startLiveSpo2: () => bytesToBase64(buildColmiFrame(0x69, [0x03, 0x01])),
  stopLiveSpo2: () => bytesToBase64(buildColmiFrame(0x6a, [0x03, 0x00])),
  requestHistoryHr: (dayOffset: number = 0) => bytesToBase64(buildColmiFrame(0x15, [dayOffset])),
  requestSleepAndSteps: (dayOffset: number = 0) => bytesToBase64(buildColmiFrame(0x43, [dayOffset])),
};

export function parseRingNotification(
  driver: RingProtocolDriver,
  bytes: Uint8Array,
  timestampIso: string = new Date().toISOString()
): BiometricRingPacket {
  const rawHex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');

  if (driver === 'colmi_uart' && bytes.length >= 16) {
    const cmd = bytes[0];
    if (cmd === 0x03) {
      return { recordedAt: timestampIso, batteryPct: bytes[1], rawHex };
    }
    if (cmd === 0x69 || cmd === 0x15) {
      const subType = bytes[1];
      const value = bytes[3];
      if (subType === 0x01 && value >= 35 && value <= 230) {
        const rrIntervalMs = Math.round(60000 / value);
        return { recordedAt: timestampIso, heartRateBpm: value, rrIntervalMs, rawHex };
      }
      if (subType === 0x03 && value >= 70 && value <= 100) {
        return { recordedAt: timestampIso, spo2Pct: value, rawHex };
      }
    }
  }

  if (driver === 'standard_gatt' && bytes.length >= 2) {
    const flags = bytes[0];
    const isUint16Hr = (flags & 0x01) !== 0;
    const hasRrIntervals = (flags & 0x10) !== 0;
    let offset = 1;
    const heartRateBpm = isUint16Hr ? bytes[offset] | (bytes[offset + 1] << 8) : bytes[offset];
    offset += isUint16Hr ? 2 : 1;
    if ((flags & 0x08) !== 0) offset += 2;

    let rrIntervalMs: number | undefined;
    if (hasRrIntervals && offset + 1 < bytes.length) {
      const rawRr = bytes[offset] | (bytes[offset + 1] << 8);
      rrIntervalMs = Math.round((rawRr / 1024) * 1000);
    } else if (heartRateBpm >= 35 && heartRateBpm <= 230) {
      rrIntervalMs = Math.round(60000 / heartRateBpm);
    }
    return { recordedAt: timestampIso, heartRateBpm, rrIntervalMs, rawHex };
  }

  return { recordedAt: timestampIso, rawHex };
}
