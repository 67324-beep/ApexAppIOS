import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BigDataFramer,
  CMD,
  RingCommands,
  DaySeriesAssembler,
  HeartRateLogAssembler,
  StepsAssembler,
  base64ToBytes,
  buildFrame,
  bytesToBase64,
  friendlyRingLabel,
  isColmiR09Name,
  isValidFrame,
  localMidnight,
  parseSleep,
  parseSpo2,
  parseTemperature,
  parseUartEvent,
} from './protocol';

const frame = (bytes: number[]) => buildFrame(bytes[0], bytes.slice(1));

test('name detection', () => {
  assert.ok(isColmiR09Name('R09_A3F2'));
  assert.ok(isColmiR09Name('COLMI R09'));
  assert.ok(isColmiR09Name('colmi_r09 ring'));
  assert.ok(!isColmiR09Name('R02_1234'));
  assert.ok(!isColmiR09Name(null));
  assert.equal(friendlyRingLabel('R09_a3f2'), 'Bague R09 · A3F2');
  assert.equal(friendlyRingLabel('COLMI R09'), 'Bague R09');
});

test('frames are 16 bytes with 8-bit checksum', () => {
  const f = RingCommands.battery();
  assert.equal(f.length, 16);
  assert.equal(f[0], 0x03);
  assert.equal(f[15], 0x03);
  const hr = RingCommands.startLiveHeartRate();
  assert.equal(hr[15], (0x69 + 1 + 1) & 0xff);
  assert.ok(isValidFrame(hr));
  const bad = hr.slice();
  bad[15] ^= 1;
  assert.ok(!isValidFrame(bad));
  assert.throws(() => buildFrame(1, new Array(15).fill(0)));
});

test('set time uses BCD local time', () => {
  const f = RingCommands.setTime(new Date(2026, 11, 4, 23, 59, 7));
  assert.deepEqual(Array.from(f.subarray(0, 7)), [0x01, 0x26, 0x12, 0x04, 0x23, 0x59, 0x07]);
});

test('base64 round trip', () => {
  for (const len of [0, 1, 2, 3, 7, 16, 17]) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 0xff);
    const b64 = bytesToBase64(bytes);
    assert.equal(b64, Buffer.from(bytes).toString('base64'));
    assert.deepEqual(Array.from(base64ToBytes(b64)), Array.from(bytes));
  }
  assert.equal(base64ToBytes(null).length, 0);
});

test('uart events', () => {
  assert.deepEqual(parseUartEvent(frame([0x03, 64, 1])), { type: 'battery', level: 64, charging: true });
  assert.deepEqual(parseUartEvent(frame([0x73, 0x0c, 12, 0])), { type: 'battery', level: 12, charging: false });
  assert.deepEqual(parseUartEvent(frame([0x69, 0x01, 0x00, 72])), { type: 'live', bpm: 72 });
  assert.deepEqual(parseUartEvent(frame([0x69, 0x01, 0x01, 0])), { type: 'liveProblem', reason: 'not-worn' });
  assert.equal(parseUartEvent(frame([0x69, 0x01, 0x00, 0])), null);
  const caps = new Array(15).fill(0);
  caps[0] = 0x01;
  caps[1] = 1;
  caps[14] = 0x20;
  assert.deepEqual(parseUartEvent(frame(caps)), { type: 'capabilities', temperature: true, hrv: true });
  assert.deepEqual(parseUartEvent(frame([0x83])), { type: 'commandError', cmd: 0x03 });
  const corrupt = frame([0x03, 50, 0]);
  corrupt[15] = 0;
  assert.equal(parseUartEvent(corrupt), null);
});

test('heart-rate log assembly', () => {
  const now = new Date(2026, 11, 4, 12, 0);
  const midnight = localMidnight(0, now);
  const a = new HeartRateLogAssembler();
  a.begin(midnight);
  assert.equal(a.feed(frame([CMD.hrLog, 0, 3, 5])).done, false);
  assert.equal(a.feed(frame([CMD.hrLog, 1, 0, 0, 0, 0, 60, 0, 61, 250, 62, 0, 0, 0, 0])).done, false);
  const r = a.feed(frame([CMD.hrLog, 2, 70, 71, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), now.getTime());
  assert.ok(r.done);
  if (r.done) {
    assert.deepEqual(
      r.values.map((v) => [(v.ts - midnight.getTime()) / 60000, v.value]),
      [[0, 60], [10, 61], [20, 62], [45, 70], [50, 71]],
    );
  }
  a.begin(midnight);
  assert.deepEqual(a.feed(frame([CMD.hrLog, 0xff])), { done: true, values: [] });
});

test('steps assembly', () => {
  const s = new StepsAssembler();
  s.begin();
  assert.equal(s.feed(frame([CMD.steps, 0xf0, 0x05, 0x01])).done, false);
  s.feed(frame([CMD.steps, 0x26, 0x12, 0x04, 32, 0, 2, 0x10, 0, 0xe8, 0x03, 0x20, 0x03]));
  const r = s.feed(frame([CMD.steps, 0x26, 0x12, 0x04, 33, 1, 2, 0, 0, 100, 0, 70, 0]));
  assert.ok(r.done);
  if (r.done) {
    assert.equal(r.buckets.length, 2);
    assert.equal(r.buckets[0].steps, 1000);
    assert.equal(r.buckets[0].meters, 800);
    assert.equal(new Date(r.buckets[0].ts).getHours(), 8);
  }
});

test('hrv series: one byte per 30-min slot', () => {
  const now = new Date(2026, 11, 4, 23, 0);
  const a = new DaySeriesAssembler(CMD.hrvHistory, [8, 250]);
  a.begin(localMidnight(0, now));
  a.feed(frame([CMD.hrvHistory, 0, 5, 30]));
  a.feed(frame([CMD.hrvHistory, 1, 0, 45, 50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  a.feed(frame([CMD.hrvHistory, 2, ...new Array(13).fill(0)]));
  a.feed(frame([CMD.hrvHistory, 3, ...new Array(13).fill(0)]));
  const r = a.feed(frame([CMD.hrvHistory, 4, ...new Array(13).fill(0)]), now.getTime());
  assert.ok(r.done);
  if (r.done) assert.deepEqual(r.values.map((v) => v.value), [45, 50]);
});

test('big data framing, sleep crossing midnight', () => {
  const now = new Date(2026, 11, 4, 9, 0);
  // 23:30 → 07:00, light 60, deep 90, rem 30, awake 0 (ignored), light 270
  const body = [0x7e, 0x05, 0xa4, 0x01, 2, 60, 3, 90, 4, 30, 5, 0, 2, 255];
  const payload = [1, 0, body.length, ...body];
  const msg = [0xbc, 0x27, payload.length, 0, 0x12, 0x34, ...payload];
  const f = new BigDataFramer();
  assert.equal(f.feed(Uint8Array.from(msg.slice(0, 9))).length, 0);
  const out = f.feed(Uint8Array.from(msg.slice(9)));
  assert.equal(out.length, 1);
  const nights = parseSleep(out[0].payload, now);
  assert.equal(nights.length, 1);
  const n = nights[0];
  assert.equal(n.day, '2026-12-04');
  assert.equal(new Date(n.start).getDate(), 3);
  assert.equal(new Date(n.start).getHours(), 23);
  assert.equal(new Date(n.end).getHours(), 7);
  assert.deepEqual(n.segments.map((s) => s.stage), ['light', 'deep', 'rem', 'light']);
});

test('big data framer resyncs and survives garbage', () => {
  const f = new BigDataFramer();
  const out = f.feed(Uint8Array.from([1, 2, 3, 0xbc, 0x2a, 2, 0, 0, 0, 7, 8]));
  assert.equal(out.length, 1);
  assert.deepEqual(Array.from(out[0].payload), [7, 8]);
});

test('spo2 and temperature records', () => {
  const now = new Date(2026, 11, 4, 12, 0);
  const spo2 = [0, ...new Array(48).fill(0)];
  spo2[1 + 4] = 97; // 02:00
  spo2[1 + 5] = 40; // implausible → dropped
  const s = parseSpo2(Uint8Array.from(spo2), now);
  assert.deepEqual(s.map((v) => [new Date(v.ts).getHours(), v.value]), [[2, 97]]);

  const temp = [1, 30, ...new Array(48).fill(0)];
  temp[2 + 6] = 142; // 03:00 yesterday → 34.2 °C
  const t = parseTemperature(Uint8Array.from(temp), now);
  assert.equal(t.length, 1);
  assert.equal(t[0].value, 34.2);
  assert.equal(new Date(t[0].ts).getDate(), 3);
  assert.equal(parseTemperature(Uint8Array.from([1, 2, 3]), now).length, 0);
});
