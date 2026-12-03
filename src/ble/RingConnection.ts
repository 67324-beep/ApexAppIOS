/**
 * Connection to the Colmi R09: pairing scan, silent auto-reconnect, serialized commands
 * with timeouts, and history sync into the local database.
 *
 * Design rules:
 *  - Nothing here throws to the UI. Every failure ends in a calm, human status.
 *  - Every subscription / timer is tracked and released on disconnect (no leaks).
 *  - A measurement the ring does not send (firmware-dependent) is simply absent, never invented.
 */
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { BleManager, State, type Subscription } from 'react-native-ble-plx';
import { LocalDb, type SampleKind } from '../storage/LocalPersonalDb';
import {
  BIG_DATA,
  BigDataFramer,
  CMD,
  RingCommands,
  DaySeriesAssembler,
  HeartRateLogAssembler,
  RING_UUIDS,
  StepsAssembler,
  base64ToBytes,
  bytesToBase64,
  friendlyRingLabel,
  isColmiR09Name,
  localMidnight,
  parseSleep,
  parseSpo2,
  parseTemperature,
  parseUartEvent,
  type BigDataKind,
  type BigDataMessage,
  type RingEvent,
  type TimedValue,
} from './protocol';

// ---------------------------------------------------------------------------
// Public state
// ---------------------------------------------------------------------------

export type LinkState =
  | 'starting'
  | 'bluetooth-off'
  | 'no-permission'
  | 'not-paired'
  | 'searching'
  | 'connecting'
  | 'connected';

export type Availability = 'unknown' | 'yes' | 'no';
export type OptionalMetric = 'hrv' | 'stress' | 'spo2' | 'temperature' | 'sleep';

export interface FoundRing {
  id: string;
  name: string | null;
  label: string;
  signal: 'proche' | 'à portée' | 'éloignée';
}

export interface RingSnapshot {
  link: LinkState;
  ringLabel: string | null;
  battery: number | null;
  charging: boolean;
  syncing: boolean;
  syncStep: string | null;
  lastSyncAt: number | null;
  /** Bumped every time new data is stored, so screens know to reload. */
  dataVersion: number;
  scanning: boolean;
  found: FoundRing[];
  live: { state: 'idle' | 'measuring' | 'done' | 'not-worn' | 'failed'; bpm: number | null };
  available: Record<OptionalMetric, Availability>;
  notice: string | null;
}

const INITIAL: RingSnapshot = {
  link: 'starting',
  ringLabel: null,
  battery: null,
  charging: false,
  syncing: false,
  syncStep: null,
  lastSyncAt: null,
  dataVersion: 0,
  scanning: false,
  found: [],
  live: { state: 'idle', bpm: null },
  available: { hrv: 'unknown', stress: 'unknown', spo2: 'unknown', temperature: 'unknown', sleep: 'unknown' },
  notice: null,
};

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const K = {
  device: 'ring.device',
  lastSync: 'ring.lastSync',
  availability: 'ring.availability',
  misses: 'ring.misses',
  lastPrune: 'db.lastPrune',
};

const RECONNECT_DELAYS = [2_000, 5_000, 15_000, 30_000, 60_000];
const SETTLE_MS = 1_500;
const PACKET_TIMEOUT_MS = 4_000; // silence allowed between two packets of the same reply
const AUTO_SYNC_EVERY_MS = 15 * 60_000;
const MAX_HISTORY_DAYS = 6;
const MISSES_BEFORE_UNAVAILABLE = 3;

class Cancelled extends Error {}

type Feed<T> = (incoming: { uart?: Uint8Array; big?: BigDataMessage; event?: RingEvent | null }) =>
  | { done: true; value: T }
  | 'pending'
  | null;

interface Waiter {
  feed: Feed<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  onTimeout: () => unknown;
  timer: ReturnType<typeof setTimeout> | null;
  timeoutMs: number;
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const lower = (u: string) => u.toLowerCase();

export class RingConnection {
  private snap: RingSnapshot = INITIAL;
  private listeners = new Set<() => void>();

  private mgr: BleManager | null = null;
  private stateSub: Subscription | null = null;
  private appStateSub: { remove: () => void } | null = null;
  private linkSubs: Subscription[] = [];
  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;

  private deviceId: string | null = null;
  private wantConnected = false;
  private connectInFlight = false;
  private session = 0; // incremented at each disconnect: stale async work stops itself
  private uartWithResponse = true;
  private bigWithResponse = true;
  private hasBigData = false;

  private waiter: Waiter | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private framer = new BigDataFramer();
  private misses: Record<string, number> = {};

  // ---------------- store ----------------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snap;

  /** Read at call time (the link can change while an await is pending). */
  private linkNow(): LinkState {
    return this.snap.link;
  }

  private set(patch: Partial<RingSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  private markAvailable(metric: OptionalMetric, value: Availability) {
    if (this.snap.available[metric] === value) return;
    const available = { ...this.snap.available, [metric]: value };
    this.set({ available });
    LocalDb.set(K.availability, available).catch(() => {});
  }

  // ---------------- lifecycle ----------------

  private manager(): BleManager {
    if (!this.mgr) {
      this.mgr = new BleManager({
        restoreStateIdentifier: 'apex-ring',
        restoreStateFunction: () => {
          /* restored peripherals are picked up by connect() through isDeviceConnected */
        },
      });
    }
    return this.mgr;
  }

  /** Call once at app start. Safe to call again (no-op). */
  async start() {
    if (this.stateSub) return;
    const [saved, lastSync, available, misses] = await Promise.all([
      LocalDb.get<{ id: string; name: string | null } | null>(K.device, null),
      LocalDb.get<number | null>(K.lastSync, null),
      LocalDb.get(K.availability, INITIAL.available),
      LocalDb.get<Record<string, number>>(K.misses, {}),
    ]);
    this.misses = misses;
    this.deviceId = saved?.id ?? null;
    this.wantConnected = !!saved;
    this.set({
      ringLabel: saved ? friendlyRingLabel(saved.name) : null,
      lastSyncAt: lastSync,
      available: { ...INITIAL.available, ...available },
      link: saved ? 'searching' : 'not-paired',
    });

    this.stateSub = this.manager().onStateChange((s) => this.onBluetoothState(s), true);
    this.appStateSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') this.onForeground();
    });
  }

  async stop() {
    this.wantConnected = false;
    this.stateSub?.remove();
    this.stateSub = null;
    this.appStateSub?.remove();
    this.appStateSub = null;
    this.clearTimers();
    this.teardownLink();
    await this.mgr?.destroy().catch(() => {});
    this.mgr = null;
  }

  private onBluetoothState(s: State) {
    if (s === State.PoweredOn) {
      if (this.snap.link === 'bluetooth-off' || this.snap.link === 'no-permission' || this.snap.link === 'starting') {
        this.set({ link: this.deviceId ? 'searching' : 'not-paired' });
      }
      if (this.deviceId && this.wantConnected) this.connect(this.deviceId);
    } else if (s === State.PoweredOff || s === State.Resetting) {
      this.teardownLink();
      this.clearTimers();
      this.set({ link: 'bluetooth-off', scanning: false, syncing: false, syncStep: null });
    } else if (s === State.Unauthorized) {
      this.set({ link: 'no-permission' });
    }
  }

  private onForeground() {
    if (this.snap.link === 'connected') {
      if (Date.now() - (this.snap.lastSyncAt ?? 0) > AUTO_SYNC_EVERY_MS) this.sync();
      else this.send(RingCommands.battery()).catch(() => {});
    } else if (this.deviceId && this.wantConnected && !this.connectInFlight) {
      this.reconnectAttempt = 0;
      this.connect(this.deviceId);
    }
  }

  // ---------------- permissions & pairing ----------------

  private async ensurePermissions(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    const api = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
    const perms =
      api >= 31
        ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
        : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    const res = await PermissionsAndroid.requestMultiple(perms);
    const ok = perms.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED);
    if (!ok) this.set({ link: 'no-permission' });
    return ok;
  }

  async startScan() {
    if (this.snap.scanning) return;
    if (this.snap.link === 'bluetooth-off') {
      this.set({ notice: 'Activez le Bluetooth pour trouver votre bague.' });
      return;
    }
    if (!(await this.ensurePermissions())) return;

    this.set({ scanning: true, found: [], notice: null });
    const seen = new Map<string, FoundRing>();
    try {
      await this.manager().startDeviceScan(null, { allowDuplicates: false }, async (error, device) => {
        if (error) {
          this.stopScan();
          this.set({ notice: 'La recherche n’a pas pu démarrer. Vérifiez que le Bluetooth est activé.' });
          return;
        }
        const name = device?.name ?? device?.localName ?? null;
        if (!device || !isColmiR09Name(name)) return;
        const rssi = device.rssi ?? -100;
        seen.set(device.id, {
          id: device.id,
          name,
          label: friendlyRingLabel(name),
          signal: rssi > -60 ? 'proche' : rssi > -80 ? 'à portée' : 'éloignée',
        });
        this.set({ found: [...seen.values()] });
      });
    } catch {
      this.set({ scanning: false, notice: 'La recherche n’a pas pu démarrer. Réessayez dans un instant.' });
      return;
    }
    this.scanTimer = setTimeout(() => {
      this.stopScan();
      if (!seen.size) {
        this.set({
          notice:
            'Aucune bague trouvée. Sortez-la du boîtier de charge, mettez-la au doigt et approchez le téléphone.',
        });
      }
    }, 20_000);
  }

  stopScan() {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.mgr?.stopDeviceScan().catch(() => {});
    if (this.snap.scanning) this.set({ scanning: false });
  }

  async pair(ring: FoundRing) {
    this.stopScan();
    this.deviceId = ring.id;
    this.wantConnected = true;
    this.reconnectAttempt = 0;
    await LocalDb.set(K.device, { id: ring.id, name: ring.name });
    this.set({ ringLabel: ring.label, found: [], notice: null, link: 'connecting' });
    await this.connect(ring.id, true);
  }

  async forget() {
    const id = this.deviceId;
    this.wantConnected = false;
    this.deviceId = null;
    this.clearTimers();
    this.teardownLink();
    if (id) await this.mgr?.cancelDeviceConnection(id).catch(() => {});
    await Promise.all([LocalDb.remove(K.device), LocalDb.remove(K.lastSync)]);
    this.set({ link: 'not-paired', ringLabel: null, battery: null, charging: false, lastSyncAt: null });
  }

  // ---------------- connection ----------------

  private async connect(id: string, firstTime = false) {
    if (this.connectInFlight || this.snap.link === 'connected' || this.snap.link === 'bluetooth-off') return;
    this.connectInFlight = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.set({ link: firstTime ? 'connecting' : 'searching' });
    const session = this.session;

    try {
      const m = this.manager();
      const already = await m.isDeviceConnected(id).catch(() => false);
      // Android: autoConnect lets the system wait quietly until the ring is back in range.
      // iOS: a pending connection never times out and survives in the background.
      const device = already
        ? (await m.devices([id]))[0]
        : await m.connectToDevice(
            id,
            Platform.OS === 'android' ? (firstTime ? { timeout: 15_000 } : { autoConnect: true }) : undefined,
          );
      if (!device || session !== this.session || !this.wantConnected) throw new Cancelled();

      await device.discoverAllServicesAndCharacteristics();
      if (Platform.OS === 'android') await m.requestMTUForDevice(id, 247).catch(() => {});

      const services = (await m.servicesForDevice(id)).map((s) => lower(s.uuid));
      if (!services.includes(RING_UUIDS.uartService)) {
        throw new Error('not-a-ring');
      }
      const uartChars = await m.characteristicsForDevice(id, RING_UUIDS.uartService);
      const w = uartChars.find((c) => lower(c.uuid) === RING_UUIDS.uartWrite);
      this.uartWithResponse = w ? w.isWritableWithResponse || !w.isWritableWithoutResponse : true;
      this.hasBigData = services.includes(RING_UUIDS.bigDataService);
      if (this.hasBigData) {
        const bigChars = await m.characteristicsForDevice(id, RING_UUIDS.bigDataService);
        const bw = bigChars.find((c) => lower(c.uuid) === RING_UUIDS.bigDataWrite);
        this.hasBigData = !!bw;
        this.bigWithResponse = bw ? bw.isWritableWithResponse || !bw.isWritableWithoutResponse : true;
      }

      this.teardownLink();
      this.linkSubs.push(m.onDeviceDisconnected(id, () => this.onDisconnected()));
      this.linkSubs.push(
        m.monitorCharacteristicForDevice(id, RING_UUIDS.uartService, RING_UUIDS.uartNotify, (err, c) => {
          if (!err && c?.value) this.onUart(base64ToBytes(c.value));
        }),
      );
      if (this.hasBigData) {
        this.linkSubs.push(
          m.monitorCharacteristicForDevice(id, RING_UUIDS.bigDataService, RING_UUIDS.bigDataNotify, (err, c) => {
            if (!err && c?.value) this.onBigData(base64ToBytes(c.value));
          }),
        );
      }

      const linkSession = this.session; // teardownLink() above opened a new session
      this.reconnectAttempt = 0;
      this.set({ link: 'connected', notice: null });

      await delay(SETTLE_MS); // the ring needs a moment before accepting commands
      if (linkSession !== this.session) return;
      await this.handshake();
      if (firstTime || Date.now() - (this.snap.lastSyncAt ?? 0) > AUTO_SYNC_EVERY_MS) this.sync();
    } catch (e) {
      if (e instanceof Error && e.message === 'not-a-ring') {
        this.wantConnected = false;
        await this.forget();
        this.set({ notice: 'Cet appareil n’est pas une bague compatible. Choisissez votre bague R09.' });
      } else if (this.wantConnected && this.linkNow() !== 'bluetooth-off') {
        this.teardownLink();
        this.set({ link: 'searching' });
        this.scheduleReconnect();
      }
    } finally {
      this.connectInFlight = false;
    }
  }

  private onDisconnected() {
    this.teardownLink();
    this.set({ link: this.wantConnected ? 'searching' : 'not-paired', syncing: false, syncStep: null });
    if (this.snap.live.state === 'measuring') this.set({ live: { state: 'failed', bpm: null } });
    if (this.wantConnected) this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || !this.deviceId || !this.wantConnected) return;
    const wait = RECONNECT_DELAYS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS.length - 1)];
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.deviceId && this.wantConnected) this.connect(this.deviceId);
    }, wait);
  }

  /** Drops every per-connection resource. Pending requests are cancelled. */
  private teardownLink() {
    this.session++;
    this.linkSubs.forEach((s) => s.remove());
    this.linkSubs = [];
    if (this.waiter) {
      if (this.waiter.timer) clearTimeout(this.waiter.timer);
      this.waiter.reject(new Cancelled());
      this.waiter = null;
    }
    this.framer.reset();
    this.queue = Promise.resolve();
  }

  private clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopScan();
  }

  // ---------------- I/O ----------------

  private async write(service: string, characteristic: string, bytes: Uint8Array, withResponse: boolean) {
    const id = this.deviceId;
    if (!id || !this.mgr) throw new Cancelled();
    const b64 = bytesToBase64(bytes);
    if (withResponse) await this.mgr.writeCharacteristicWithResponseForDevice(id, service, characteristic, b64);
    else await this.mgr.writeCharacteristicWithoutResponseForDevice(id, service, characteristic, b64);
  }

  private send(frame: Uint8Array) {
    return this.write(RING_UUIDS.uartService, RING_UUIDS.uartWrite, frame, this.uartWithResponse);
  }

  /**
   * Sends a request and waits for its (possibly multi-packet) reply. Requests are strictly
   * serialized. On silence the partial result is returned (`onTimeout`) instead of failing.
   */
  private exchange<T>(
    request: () => Promise<void>,
    feed: Feed<T>,
    onTimeout: () => T,
    timeoutMs = PACKET_TIMEOUT_MS,
  ): Promise<T> {
    const session = this.session;
    const run = async (): Promise<T> => {
      if (session !== this.session) throw new Cancelled();
      const result = new Promise<T>((resolve, reject) => {
        this.waiter = {
          feed: feed as Feed<unknown>,
          resolve: resolve as (v: unknown) => void,
          reject,
          onTimeout,
          timer: null,
          timeoutMs,
        };
        this.armTimer();
      });
      try {
        await request();
      } catch (e) {
        if (this.waiter?.timer) clearTimeout(this.waiter.timer);
        this.waiter = null;
        throw session !== this.session ? new Cancelled() : e;
      }
      return result;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  private armTimer() {
    const w = this.waiter;
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      if (this.waiter !== w) return;
      this.waiter = null;
      w.resolve(w.onTimeout());
    }, w.timeoutMs);
  }

  private deliver(incoming: Parameters<Feed<unknown>>[0]) {
    const w = this.waiter;
    if (!w) return;
    const r = w.feed(incoming);
    if (r === null) return;
    if (r === 'pending') {
      this.armTimer();
      return;
    }
    if (w.timer) clearTimeout(w.timer);
    this.waiter = null;
    w.resolve(r.value);
  }

  private onUart(p: Uint8Array) {
    const event = parseUartEvent(p);
    if (event?.type === 'battery') {
      this.set({ battery: event.level, charging: event.charging });
    } else if (event?.type === 'capabilities') {
      if (event.temperature) this.markAvailable('temperature', 'yes');
      if (event.hrv) this.markAvailable('hrv', 'yes');
    } else if (event?.type === 'newData' && !this.snap.syncing) {
      if (Date.now() - (this.snap.lastSyncAt ?? 0) > 10 * 60_000) this.sync();
    }
    this.deliver({ uart: p, event });
  }

  private onBigData(chunk: Uint8Array) {
    for (const msg of this.framer.feed(chunk)) this.deliver({ big: msg });
  }

  // ---------------- handshake ----------------

  private async handshake() {
    const ack = (cmd: number): Feed<true> => ({ uart }) => (uart?.[0] === cmd ? { done: true, value: true } : null);
    try {
      await this.exchange(() => this.send(RingCommands.setTime()), ack(CMD.setTime), () => false);
      await this.exchange(() => this.send(RingCommands.battery()), ack(CMD.battery), () => false);
      // Make sure the ring records on its own, day and night (settings live on the ring).
      await this.exchange(() => this.send(RingCommands.enableHrLogging(5)), ack(CMD.hrLogPref), () => false);
      await this.exchange(() => this.send(RingCommands.enableHrvLogging()), ack(CMD.hrvPref), () => false, 2_000);
      await this.exchange(() => this.send(RingCommands.enableStressLogging()), ack(CMD.stressPref), () => false, 2_000);
      await this.exchange(() => this.send(RingCommands.enableSpo2Logging()), ack(CMD.spo2Pref), () => false, 2_000);
    } catch {
      /* a refused setting is not fatal: the ring keeps its own defaults */
    }
  }

  // ---------------- sync ----------------

  /** Reads everything the ring stored since last time. Safe to call at any moment. */
  async sync() {
    if (this.snap.syncing || this.snap.link !== 'connected') return;
    const session = this.session;
    const started = Date.now();
    this.set({ syncing: true, syncStep: 'Connexion à votre bague…', notice: null });
    try {
      const since = this.snap.lastSyncAt;
      const days = since ? Math.min(MAX_HISTORY_DAYS, Math.ceil((started - since) / 86_400_000)) : MAX_HISTORY_DAYS;
      const range = Array.from({ length: days + 1 }, (_, i) => days - i); // oldest first

      await this.exchange(() => this.send(RingCommands.battery()), ({ event }) =>
        event?.type === 'battery' ? { done: true, value: true } : null, () => false);

      this.set({ syncStep: 'Lecture de votre activité…' });
      for (const d of range) {
        const a = new StepsAssembler();
        a.begin();
        const buckets = await this.exchange(
          () => this.send(RingCommands.steps(d)),
          ({ uart }) => {
            if (!uart || uart[0] !== CMD.steps) return null;
            const r = a.feed(uart);
            return r.done ? { done: true, value: r.buckets } : 'pending';
          },
          () => a.partial(),
        );
        await LocalDb.saveSteps(buckets);
      }

      this.set({ syncStep: 'Lecture de votre rythme cardiaque…' });
      for (const d of range) {
        const a = new HeartRateLogAssembler();
        a.begin(localMidnight(d));
        const values = await this.exchange(
          () => this.send(RingCommands.hrLog(localMidnight(d))),
          ({ uart }) => {
            if (!uart || uart[0] !== CMD.hrLog) return null;
            const r = a.feed(uart);
            return r.done ? { done: true, value: r.values } : 'pending';
          },
          () => a.partial(),
        );
        await LocalDb.saveSamples('hr', values);
      }

      await this.syncSeries('hrv', CMD.hrvHistory, [8, 250], RingCommands.hrvHistory, range, 'Lecture de votre récupération…');
      await this.syncSeries('stress', CMD.stressHistory, [1, 100], RingCommands.stressHistory, range, 'Lecture de votre niveau de stress…');

      if (this.hasBigData) {
        this.set({ syncStep: 'Lecture de votre sommeil…' });
        await this.syncBig('sleep', async (payload) => {
          const nights = parseSleep(payload);
          await LocalDb.saveSleep(nights);
          return nights.length > 0;
        });
        this.set({ syncStep: 'Lecture de l’oxygène sanguin…' });
        await this.syncBig('spo2', async (payload) => this.saveIfAny('spo2', parseSpo2(payload)));
        this.set({ syncStep: 'Lecture de la température…' });
        await this.syncBig('temperature', async (payload) => this.saveIfAny('temp', parseTemperature(payload)));
      } else {
        (['sleep', 'spo2', 'temperature'] as const).forEach((m) => this.recordMiss(m));
      }

      if (session !== this.session) return;
      await LocalDb.set(K.lastSync, started);
      await LocalDb.set(K.misses, this.misses);
      await this.pruneDaily();
      this.set({ lastSyncAt: started });
    } catch (e) {
      if (!(e instanceof Cancelled) && session === this.session) {
        this.set({ notice: 'La mise à jour a été interrompue. Elle reprendra automatiquement.' });
      }
    } finally {
      // Partial data saved before an interruption is still shown.
      this.set({ syncing: false, syncStep: null, dataVersion: this.snap.dataVersion + 1 });
    }
  }

  private async saveIfAny(kind: SampleKind, values: TimedValue[]) {
    await LocalDb.saveSamples(kind, values);
    return values.length > 0;
  }

  private async syncSeries(
    metric: 'hrv' | 'stress',
    cmd: number,
    range: [number, number],
    request: (daysAgo: number) => Uint8Array,
    days: number[],
    step: string,
  ) {
    if (this.skip(metric)) return;
    this.set({ syncStep: step });
    let answered = false;
    let gotData = false;
    for (const d of days) {
      const a = new DaySeriesAssembler(cmd, range);
      a.begin(localMidnight(d));
      const res = await this.exchange<{ values: TimedValue[]; answered: boolean }>(
        () => this.send(request(d)),
        ({ uart }) => {
          if (!uart || uart[0] !== cmd) return null;
          answered = true;
          const r = a.feed(uart);
          return r.done ? { done: true, value: { values: r.values, answered: true } } : 'pending';
        },
        () => ({ values: a.partial(), answered: false }),
        3_000,
      );
      if (res.values.length) gotData = true;
      await LocalDb.saveSamples(metric, res.values);
      if (!answered) break; // the ring does not know this command: do not insist
    }
    this.settleAvailability(metric, answered, gotData);
  }

  private async syncBig(kind: BigDataKind, save: (payload: Uint8Array) => Promise<boolean>) {
    const metric: OptionalMetric = kind;
    if (this.skip(metric)) return;
    this.framer.reset();
    const msg = await this.exchange<BigDataMessage | null>(
      () => this.write(RING_UUIDS.bigDataService, RING_UUIDS.bigDataWrite, RingCommands.bigData(kind), this.bigWithResponse),
      ({ big }) => (big && big.kind === BIG_DATA[kind] ? { done: true, value: big } : null),
      () => null,
      8_000,
    );
    const gotData = msg ? await save(msg.payload) : false;
    this.settleAvailability(metric, !!msg, gotData);
  }

  /** A metric becomes "unavailable" only after several syncs without any answer. */
  private settleAvailability(metric: OptionalMetric, answered: boolean, gotData: boolean) {
    if (gotData) {
      this.misses[metric] = 0;
      this.markAvailable(metric, 'yes');
    } else if (answered) {
      this.misses[metric] = 0;
    } else {
      this.recordMiss(metric);
    }
  }

  private recordMiss(metric: OptionalMetric) {
    this.misses[metric] = (this.misses[metric] ?? 0) + 1;
    if (this.misses[metric] >= MISSES_BEFORE_UNAVAILABLE && this.snap.available[metric] !== 'yes') {
      this.markAvailable(metric, 'no');
    }
  }

  /** Unavailable metrics are re-checked once a week (a firmware update may add them). */
  private skip(metric: OptionalMetric): boolean {
    if (this.snap.available[metric] !== 'no') return false;
    const n = (this.misses[metric] ?? 0) + 1;
    this.misses[metric] = n;
    return n % 28 !== 0; // ~ weekly with 4 syncs a day
  }

  private async pruneDaily() {
    const last = await LocalDb.get<number>(K.lastPrune, 0);
    if (Date.now() - last < 86_400_000) return;
    await LocalDb.prune().catch(() => {});
    await LocalDb.set(K.lastPrune, Date.now());
  }

  // ---------------- live heart rate ----------------

  /** Spot measurement (~30 s). The ring's green light turns on during the reading. */
  async measureHeartRate() {
    if (this.snap.link !== 'connected' || this.snap.live.state === 'measuring' || this.snap.syncing) return;
    this.set({ live: { state: 'measuring', bpm: null } });
    const readings: number[] = [];
    let outcome: 'done' | 'not-worn' | 'failed' = 'failed';
    try {
      outcome = await this.exchange<'done' | 'not-worn' | 'failed'>(
        () => this.send(RingCommands.startLiveHeartRate()),
        ({ event }) => {
          if (event?.type === 'liveProblem') return event.reason === 'not-worn' ? { done: true, value: 'not-worn' } : 'pending';
          if (event?.type !== 'live') return null;
          readings.push(event.bpm);
          // The ring stops streaming after a few seconds unless asked to continue.
          if (readings.length % 3 === 0) this.send(RingCommands.continueLiveHeartRate()).catch(() => {});
          this.set({ live: { state: 'measuring', bpm: event.bpm } });
          return readings.length >= 6 ? { done: true, value: 'done' } : 'pending';
        },
        () => (readings.length >= 2 ? 'done' : 'failed'),
        12_000,
      );
    } catch {
      outcome = 'failed';
    } finally {
      if (this.snap.link === 'connected') this.send(RingCommands.stopLiveHeartRate()).catch(() => {});
    }
    // The first seconds of a reading are unstable: keep the median of the last values.
    const tail = readings.slice(-3).sort((a, b) => a - b);
    const bpm = tail.length ? tail[Math.floor(tail.length / 2)] : null;
    this.set({ live: { state: outcome === 'done' && bpm ? 'done' : outcome === 'done' ? 'failed' : outcome, bpm } });
  }

  clearNotice() {
    if (this.snap.notice) this.set({ notice: null });
  }
}

export const ring = new RingConnection();
