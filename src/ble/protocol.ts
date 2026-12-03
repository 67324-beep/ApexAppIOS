/**
 * Colmi R09 (QRing family) Bluetooth protocol — pure, side-effect-free helpers.
 *
 * Two GATT services are used:
 *  - "UART" service (6E40FFF0…): 16-byte command frames, last byte = 8-bit checksum.
 *  - "Big data" service (DE5BF728…): variable-length framed replies (sleep, SpO2, temperature).
 *
 * Protocol facts cross-checked against Gadgetbridge (ColmiR0x support, which matches
 * names "R09_*"), the community docs at colmi.puxtril.com and an independent R02 client.
 * Everything here is deliberately defensive: unknown / malformed packets are ignored,
 * never thrown, because firmware versions differ in what they send.
 */

// ---------------------------------------------------------------------------
// UUIDs & discovery
// ---------------------------------------------------------------------------

export const RING_UUIDS = {
  uartService: '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e',
  uartWrite: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  uartNotify: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  bigDataService: 'de5bf728-d711-4e47-af26-65e3012a5dc7',
  bigDataWrite: 'de5bf72a-d711-4e47-af26-65e3012a5dc7',
  bigDataNotify: 'de5bf729-d711-4e47-af26-65e3012a5dc7',
} as const;

const R09_NAME = /^(R09_|COLMI[\s_-]*R09)/i;

/** True when an advertised name belongs to a Colmi R09 ("R09_XXXX" or "COLMI R09…"). */
export function isColmiR09Name(name: string | null | undefined): boolean {
  return !!name && R09_NAME.test(name.trim());
}

/** Human label for a ring: "R09_A3F2" → "Bague R09 · A3F2". */
export function friendlyRingLabel(name: string | null | undefined): string {
  if (!name) return 'Bague R09';
  const suffix = name.trim().replace(R09_NAME, '').replace(/^[\s_-]+/, '');
  return suffix ? `Bague R09 · ${suffix.slice(-4).toUpperCase()}` : 'Bague R09';
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

export const CMD = {
  setTime: 0x01,
  battery: 0x03,
  hrLog: 0x15,
  hrLogPref: 0x16,
  spo2Pref: 0x2c,
  stressPref: 0x36,
  stressHistory: 0x37,
  hrvPref: 0x38,
  hrvHistory: 0x39,
  steps: 0x43,
  realtimeStart: 0x69,
  realtimeStop: 0x6a,
  push: 0x73,
  bigData: 0xbc,
} as const;

export const BIG_DATA = { temperature: 0x25, sleep: 0x27, spo2: 0x2a } as const;
export type BigDataKind = keyof typeof BIG_DATA;

const PREF_READ = 0x01;
const PREF_WRITE = 0x02;

/** Sum of the first 15 bytes, truncated to 8 bits. */
export function checksum8(bytes: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < 15 && i < bytes.length; i++) sum = (sum + (bytes[i] & 0xff)) & 0xff;
  return sum;
}

/** Builds a 16-byte UART frame: [cmd][payload ≤ 14 bytes, zero-padded][checksum]. */
export function buildFrame(cmd: number, payload: number[] = []): Uint8Array {
  if (payload.length > 14) throw new RangeError('payload too long');
  const frame = new Uint8Array(16);
  frame[0] = cmd & 0xff;
  payload.forEach((b, i) => {
    frame[i + 1] = b & 0xff;
  });
  frame[15] = checksum8(frame);
  return frame;
}

/** A frame is trusted only if it is exactly 16 bytes and its checksum matches. */
export function isValidFrame(bytes: Uint8Array): boolean {
  return bytes.length === 16 && bytes[15] === checksum8(bytes);
}

const bcd = (v: number) => (((Math.floor(v / 10) % 10) << 4) | (v % 10)) & 0xff;
const fromBcd = (b: number) => (b >> 4) * 10 + (b & 0x0f);

const u32le = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

/** Local midnight `daysAgo` days before `now`. */
export function localMidnight(daysAgo = 0, now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
}

/** The ring has no time zone: it wants local wall-clock seconds as if they were UTC. */
function localWallClockSeconds(d: Date): number {
  return Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 1000);
}

export const RingCommands = {
  /** Set clock (BCD yy mm dd hh mm ss, local time). The reply also announces capabilities. */
  setTime(now: Date = new Date()): Uint8Array {
    return buildFrame(CMD.setTime, [
      bcd(now.getFullYear() % 100),
      bcd(now.getMonth() + 1),
      bcd(now.getDate()),
      bcd(now.getHours()),
      bcd(now.getMinutes()),
      bcd(now.getSeconds()),
    ]);
  },
  battery: () => buildFrame(CMD.battery),
  /** All-day heart-rate logging every `minutes` (5…60). */
  enableHrLogging: (minutes = 5) =>
    buildFrame(CMD.hrLogPref, [PREF_WRITE, 0x01, Math.max(5, Math.min(60, Math.round(minutes / 5) * 5))]),
  enableSpo2Logging: () => buildFrame(CMD.spo2Pref, [PREF_WRITE, 0x01]),
  enableStressLogging: () => buildFrame(CMD.stressPref, [PREF_WRITE, 0x01]),
  enableHrvLogging: () => buildFrame(CMD.hrvPref, [PREF_WRITE, 0x01]),
  readHrLogging: () => buildFrame(CMD.hrLogPref, [PREF_READ]),
  /** Heart-rate log of one day: [0x15, local midnight as uint32 LE]. */
  hrLog: (dayMidnight: Date) => buildFrame(CMD.hrLog, u32le(localWallClockSeconds(dayMidnight))),
  steps: (daysAgo: number) => buildFrame(CMD.steps, [daysAgo & 0xff, 0x0f, 0x00, 0x5f, 0x01]),
  hrvHistory: (daysAgo: number) => buildFrame(CMD.hrvHistory, [daysAgo & 0xff]),
  stressHistory: (daysAgo: number) => buildFrame(CMD.stressHistory, [daysAgo & 0xff]),
  startLiveHeartRate: () => buildFrame(CMD.realtimeStart, [0x01, 0x01]),
  continueLiveHeartRate: () => buildFrame(CMD.realtimeStart, [0x01, 0x03]),
  stopLiveHeartRate: () => buildFrame(CMD.realtimeStop, [0x01, 0x00, 0x00]),
  /** Big-data read request, written to the big-data characteristic (7 bytes, not 16). */
  bigData: (kind: BigDataKind) => new Uint8Array([CMD.bigData, BIG_DATA[kind], 0x01, 0x00, 0xff, 0x00, 0xff]),
};

// ---------------------------------------------------------------------------
// Base64 (react-native-ble-plx exchanges characteristic values as base64)
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_INDEX[B64[i]] = i;

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string | null | undefined): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    buffer = (buffer << 6) | B64_INDEX[ch];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

// ---------------------------------------------------------------------------
// Simple UART events
// ---------------------------------------------------------------------------

export type RingEvent =
  | { type: 'battery'; level: number; charging: boolean }
  | { type: 'capabilities'; temperature: boolean; hrv: boolean }
  | { type: 'live'; bpm: number }
  | { type: 'liveProblem'; reason: 'not-worn' | 'no-signal' }
  | { type: 'newData' }
  | { type: 'commandError'; cmd: number };

/** Decodes the "one packet, one meaning" UART frames. History packets go to the assemblers. */
export function parseUartEvent(p: Uint8Array): RingEvent | null {
  if (!isValidFrame(p)) return null;
  const cmd = p[0];
  if (cmd & 0x80) return { type: 'commandError', cmd: cmd & 0x7f };

  switch (cmd) {
    case CMD.battery:
      if (p[1] > 100) return null;
      return { type: 'battery', level: p[1], charging: p[2] === 1 };
    case CMD.setTime:
      // Byte 1: skin temperature supported; byte 14 bit 5: HRV supported (hints only).
      return { type: 'capabilities', temperature: p[1] === 1, hrv: (p[14] & 0x20) !== 0 };
    case CMD.realtimeStart: {
      if (p[1] !== 0x01) return null; // only heart-rate streams are used
      if (p[2] === 1) return { type: 'liveProblem', reason: 'not-worn' };
      if (p[2] !== 0) return { type: 'liveProblem', reason: 'no-signal' };
      const bpm = p[3];
      return bpm >= 30 && bpm <= 220 ? { type: 'live', bpm } : null;
    }
    case CMD.push:
      if (p[1] === 0x0c && p[2] <= 100) return { type: 'battery', level: p[2], charging: p[3] === 1 };
      if ([0x01, 0x03, 0x04, 0x05].includes(p[1])) return { type: 'newData' };
      return null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Multi-packet history assemblers (UART)
// ---------------------------------------------------------------------------

export interface TimedValue {
  ts: number; // epoch ms
  value: number;
}

export type HistoryResult = { done: true; values: TimedValue[] } | { done: false };
const PENDING: HistoryResult = { done: false };

/**
 * Heart-rate log (0x15). Packets:
 *   [1]=0xFF no data · [1]=0 header ([2] packet count, [3] interval minutes)
 *   [1]=1 bytes 6..14 = first 9 readings · [1]≥2 bytes 2..14 = 13 readings each.
 * 0 means "no reading".
 */
export class HeartRateLogAssembler {
  private midnight = 0;
  private count = 0;
  private interval = 5;
  private raw: number[] = [];
  private started = false;

  begin(dayMidnight: Date) {
    this.midnight = dayMidnight.getTime();
    this.count = 0;
    this.interval = 5;
    this.raw = [];
    this.started = false;
  }

  feed(p: Uint8Array, now = Date.now()): HistoryResult {
    if (!isValidFrame(p) || p[0] !== CMD.hrLog) return PENDING;
    const idx = p[1];
    if (idx === 0xff) return { done: true, values: [] };
    if (idx === 0) {
      this.count = p[2];
      this.interval = p[3] >= 1 && p[3] <= 60 ? p[3] : 5;
      this.raw = [];
      this.started = true;
      return this.count <= 1 ? { done: true, values: [] } : PENDING;
    }
    if (!this.started) return PENDING;
    this.raw.push(...Array.from(idx === 1 ? p.subarray(6, 15) : p.subarray(2, 15)));
    return idx >= this.count - 1 ? { done: true, values: this.finish(now) } : PENDING;
  }

  /** Whatever arrived so far (used when the last packet is lost). */
  partial(now = Date.now()): TimedValue[] {
    return this.started ? this.finish(now) : [];
  }

  private finish(now: number): TimedValue[] {
    const step = this.interval * 60_000;
    const slots = Math.floor(1440 / this.interval);
    const out: TimedValue[] = [];
    this.raw.slice(0, slots).forEach((bpm, i) => {
      const ts = this.midnight + i * step;
      if (bpm >= 30 && bpm <= 220 && ts <= now) out.push({ ts, value: bpm });
    });
    return out;
  }
}

export interface StepBucket {
  ts: number; // start of the 15-min slot
  steps: number;
  meters: number;
}

export type StepsResult = { done: true; buckets: StepBucket[] } | { done: false };

/**
 * Steps (0x43). [1]=0xFF no data · [1]=0xF0 header · rows: [1..3] BCD date,
 * [4] quarter-hour slot (0–95), [5] row index, [6] row count, [9..10] steps LE, [11..12] meters LE.
 */
export class StepsAssembler {
  private rows: StepBucket[] = [];
  private started = false;

  begin() {
    this.rows = [];
    this.started = false;
  }

  feed(p: Uint8Array): StepsResult {
    if (!isValidFrame(p) || p[0] !== CMD.steps) return { done: false };
    if (p[1] === 0xff && !this.started) return { done: true, buckets: [] };
    if (p[1] === 0xf0) {
      this.started = true;
      this.rows = [];
      return { done: false };
    }
    this.started = true;
    const day = new Date(2000 + fromBcd(p[1]), fromBcd(p[2]) - 1, fromBcd(p[3]));
    if (p[4] < 96 && !Number.isNaN(day.getTime())) {
      this.rows.push({
        ts: day.getTime() + p[4] * 15 * 60_000,
        steps: p[9] | (p[10] << 8),
        meters: p[11] | (p[12] << 8),
      });
    }
    return p[5] >= p[6] - 1 ? { done: true, buckets: this.rows } : { done: false };
  }

  partial(): StepBucket[] {
    return this.rows;
  }
}

/**
 * HRV (0x39) and stress (0x37) day series. Packets:
 *   [1]=0xFF no data · [1]=0 header ([2] packet count, [3] interval minutes)
 *   [1]≥1 bytes 2..14 appended to a stream whose first byte echoes the day offset.
 * Firmwares differ on value width (1 byte vs 2 bytes little-endian): detected from length.
 */
export class DaySeriesAssembler {
  private midnight = 0;
  private count = 0;
  private interval = 30;
  private stream: number[] = [];
  private started = false;

  constructor(
    private readonly cmd: number,
    private readonly range: [number, number],
  ) {}

  begin(dayMidnight: Date) {
    this.midnight = dayMidnight.getTime();
    this.count = 0;
    this.interval = 30;
    this.stream = [];
    this.started = false;
  }

  feed(p: Uint8Array, now = Date.now()): HistoryResult {
    if (!isValidFrame(p) || p[0] !== this.cmd) return PENDING;
    const idx = p[1];
    if (idx === 0xff) return { done: true, values: [] };
    if (idx === 0) {
      this.count = p[2];
      this.interval = p[3] >= 5 && p[3] <= 120 ? p[3] : 30;
      this.stream = [];
      this.started = true;
      return this.count <= 1 ? { done: true, values: [] } : PENDING;
    }
    if (!this.started) return PENDING;
    this.stream.push(...Array.from(p.subarray(2, 15)));
    return idx >= this.count - 1 ? { done: true, values: this.finish(now) } : PENDING;
  }

  partial(now = Date.now()): TimedValue[] {
    return this.started ? this.finish(now) : [];
  }

  private finish(now: number): TimedValue[] {
    const data = this.stream.slice(1); // byte 0 echoes the requested day
    const slots = Math.floor(1440 / this.interval);
    const wide = data.length >= slots * 2;
    const values: number[] = [];
    if (wide) for (let i = 0; i + 1 < data.length; i += 2) values.push(data[i] | (data[i + 1] << 8));
    else values.push(...data);

    const [min, max] = this.range;
    const out: TimedValue[] = [];
    values.slice(0, slots).forEach((v, i) => {
      const ts = this.midnight + i * this.interval * 60_000;
      if (v >= min && v <= max && ts <= now) out.push({ ts, value: v });
    });
    return out;
  }
}

// ---------------------------------------------------------------------------
// Big data (sleep, SpO2, skin temperature)
// ---------------------------------------------------------------------------

export interface BigDataMessage {
  kind: number;
  payload: Uint8Array;
}

/** Re-assembles big-data replies: [0xBC][type][len LE][crc16 LE][payload…], possibly split / chained. */
export class BigDataFramer {
  private buf: number[] = [];
  private static readonly MAX = 16 * 1024;

  reset() {
    this.buf = [];
  }

  feed(chunk: Uint8Array): BigDataMessage[] {
    this.buf.push(...Array.from(chunk));
    if (this.buf.length > BigDataFramer.MAX) this.buf = []; // never grow without bound
    const out: BigDataMessage[] = [];
    while (this.buf.length >= 6) {
      if (this.buf[0] !== CMD.bigData) {
        this.buf.shift(); // resynchronise on the next magic byte
        continue;
      }
      const len = this.buf[2] | (this.buf[3] << 8);
      if (this.buf.length < 6 + len) break;
      out.push({ kind: this.buf[1], payload: Uint8Array.from(this.buf.slice(6, 6 + len)) });
      this.buf.splice(0, 6 + len);
    }
    return out;
  }
}

export type SleepStage = 'light' | 'deep' | 'rem' | 'awake';
const STAGES: Record<number, SleepStage> = { 2: 'light', 3: 'deep', 4: 'rem', 5: 'awake' };

export interface SleepSegment {
  stage: SleepStage;
  start: number;
  minutes: number;
}

export interface SleepNight {
  /** Local date (YYYY-MM-DD) of the morning the night ended. */
  day: string;
  start: number;
  end: number;
  segments: SleepSegment[];
}

export function dayKey(d: Date | number): string {
  const x = new Date(d);
  const m = `${x.getMonth() + 1}`.padStart(2, '0');
  const dd = `${x.getDate()}`.padStart(2, '0');
  return `${x.getFullYear()}-${m}-${dd}`;
}

/** Sleep payload: [nDays] then per day [daysAgo][len][startMin LE][endMin LE][(stage, minutes)…]. */
export function parseSleep(payload: Uint8Array, now: Date = new Date()): SleepNight[] {
  const nights: SleepNight[] = [];
  let i = 1;
  while (i + 2 < payload.length) {
    const daysAgo = payload[i];
    const len = payload[i + 1];
    const body = payload.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    if (len < 4 || body.length < len || daysAgo > 30) continue;

    const startMin = body[0] | (body[1] << 8);
    const endMin = body[2] | (body[3] << 8);
    if (startMin >= 1440 || endMin >= 1440) continue;
    const wakeDay = localMidnight(daysAgo, now);
    const startDay = endMin < startMin ? localMidnight(daysAgo + 1, now) : wakeDay;
    const start = startDay.getTime() + startMin * 60_000;
    const end = wakeDay.getTime() + endMin * 60_000;

    const segments: SleepSegment[] = [];
    let at = start;
    for (let j = 4; j + 1 < body.length; j += 2) {
      const stage = STAGES[body[j]];
      const minutes = body[j + 1];
      if (!stage || minutes === 0) continue;
      segments.push({ stage, start: at, minutes });
      at += minutes * 60_000;
    }
    if (segments.length && end > start) nights.push({ day: dayKey(wakeDay), start, end, segments });
  }
  return nights;
}

/** SpO2: fixed 49-byte day records [daysAgo][48 half-hour slots]. */
export function parseSpo2(payload: Uint8Array, now: Date = new Date()): TimedValue[] {
  return parseSlotRecords(payload, 49, 1, now, (raw) => (raw >= 80 && raw <= 100 ? raw : null), () => 30);
}

/** Skin temperature: fixed 50-byte day records [daysAgo][interval][48 slots]; °C = raw / 10 + 20. */
export function parseTemperature(payload: Uint8Array, now: Date = new Date()): TimedValue[] {
  return parseSlotRecords(
    payload,
    50,
    2,
    now,
    (raw) => {
      const c = raw / 10 + 20;
      return raw > 0 && c >= 25 && c <= 42 ? Math.round(c * 10) / 10 : null;
    },
    (rec) => (rec[1] >= 5 && rec[1] <= 120 ? rec[1] : 30),
  );
}

function parseSlotRecords(
  payload: Uint8Array,
  recordLen: number,
  headerLen: number,
  now: Date,
  decode: (raw: number) => number | null,
  intervalOf: (record: Uint8Array) => number,
): TimedValue[] {
  const out: TimedValue[] = [];
  for (let off = 0; off + recordLen <= payload.length; off += recordLen) {
    const rec = payload.subarray(off, off + recordLen);
    if (rec[0] > 30) continue;
    const midnight = localMidnight(rec[0], now).getTime();
    const interval = intervalOf(rec);
    for (let s = headerLen; s < recordLen; s++) {
      const v = decode(rec[s]);
      const ts = midnight + (s - headerLen) * interval * 60_000;
      if (v !== null && ts <= now.getTime()) out.push({ ts, value: v });
    }
  }
  return out;
}
