import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Platform,
  StatusBar,
  Dimensions,
  ActivityIndicator,
} from 'react-native';
import { BleManager, Device } from 'react-native-ble-plx';
import * as SQLite from 'expo-sqlite';
import {
  computeFilteredRmssd,
  computeRecoveryScore,
  computeLogarithmicStrain,
  computeTonightSleepNeedMinutes,
} from './src/engine/physiology';
import {
  BLE_UUIDS,
  COLMI_COMMANDS,
  RingProtocolDriver,
  base64ToBytes,
  parseRingNotification,
} from './src/ble/SmartRingManager';
import { LOCAL_SQLITE_MIGRATION } from './src/storage/LocalPersonalDb';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

type TabKey = 'overview' | 'strain' | 'sleep' | 'device';

interface ScannedRing {
  id: string;
  name: string;
  rssi: number;
  device: Device;
}

interface DayRecord {
  date: string;
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  strain: number;
  sleepPerf: number | null;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');

  const bleManagerRef = useRef<BleManager | null>(null);
  const connectedDeviceRef = useRef<Device | null>(null);
  const dbRef = useRef<SQLite.SQLiteDatabase | null>(null);

  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scannedRings, setScannedRings] = useState<ScannedRing[]>([]);
  const [connectedRingName, setConnectedRingName] = useState<string | null>(null);
  const [connectedRingId, setConnectedRingId] = useState<string | null>(null);
  const [batteryPct, setBatteryPct] = useState<number | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);

  const [recovery, setRecovery] = useState<number | null>(null);
  const [hrv, setHrv] = useState<number | null>(null);
  const [rhr, setRhr] = useState<number | null>(null);
  const [liveBpm, setLiveBpm] = useState<number | null>(null);
  const [spo2, setSpo2] = useState<number | null>(null);
  const [respRate, setRespRate] = useState<number | null>(null);
  const [dayStrain, setDayStrain] = useState<number>(0.0);
  const [calories, setCalories] = useState<number>(0);

  const [rrIntervalsMs, setRrIntervalsMs] = useState<number[]>([]);
  const [hrSamplesToday, setHrSamplesToday] = useState<{ bpm: number; durationSeconds: number }[]>([]);

  const [sleepPerf, setSleepPerf] = useState<number | null>(null);
  const [awakeMins, setAwakeMins] = useState<number>(0);
  const [lightMins, setLightMins] = useState<number>(0);
  const [remMins, setRemMins] = useState<number>(0);
  const [deepMins, setDeepMins] = useState<number>(0);
  const [sleepDebtMins, setSleepDebtMins] = useState<number>(0);

  const [workoutActive, setWorkoutActive] = useState<boolean>(false);
  const [selectedSport, setSelectedSport] = useState<string>('Musculation');
  const [workoutSeconds, setWorkoutSeconds] = useState<number>(0);
  const [zonesMins, setZonesMins] = useState<[number, number, number, number, number]>([0, 0, 0, 0, 0]);
  const workoutTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [maxHr, setMaxHr] = useState<number>(192);
  const [hrvBaseline, setHrvBaseline] = useState<number>(48);
  const [rhrBaseline, setRhrBaseline] = useState<number>(58);
  const [sleepBaselineMins, setSleepBaselineMins] = useState<number>(450);
  const [hrOffset, setHrOffset] = useState<number>(0);

  const [historyDays, setHistoryDays] = useState<DayRecord[]>([]);

  useEffect(() => {
    try {
      const db = SQLite.openDatabaseSync('apex_personal.db');
      db.execSync(LOCAL_SQLITE_MIGRATION);
      dbRef.current = db;

      const prof = db.getFirstSync<{
        max_hr_bpm: number;
        resting_hr_baseline: number;
        hrv_rmssd_baseline: number;
        sleep_baseline_minutes: number;
        hr_offset_bpm: number;
      }>('SELECT * FROM local_profile WHERE id = 1');

      if (prof) {
        setMaxHr(prof.max_hr_bpm);
        setRhrBaseline(prof.resting_hr_baseline);
        setHrvBaseline(prof.hrv_rmssd_baseline);
        setSleepBaselineMins(prof.sleep_baseline_minutes);
        setHrOffset(prof.hr_offset_bpm);
      } else {
        db.runSync(
          'INSERT OR IGNORE INTO local_profile (id, display_name, max_hr_bpm, resting_hr_baseline, hrv_rmssd_baseline, sleep_baseline_minutes, hr_offset_bpm) VALUES (1, "Athlète", 192, 58.0, 48.0, 450, 0)'
        );
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const todayRow = db.getFirstSync<{
        recovery_score_pct: number | null;
        hrv_avg_ms: number | null;
        rhr_bpm: number | null;
        resp_rate_rpm: number | null;
        day_strain_score: number;
        sleep_performance_pct: number | null;
      }>('SELECT * FROM local_daily_cycles WHERE cycle_date = ?', [todayIso]);

      if (todayRow) {
        setRecovery(todayRow.recovery_score_pct);
        setHrv(todayRow.hrv_avg_ms);
        setRhr(todayRow.rhr_bpm);
        setRespRate(todayRow.resp_rate_rpm);
        setDayStrain(todayRow.day_strain_score ?? 0);
        setSleepPerf(todayRow.sleep_performance_pct);
      }

      loadHistory(db);
    } catch {
    }

    try {
      bleManagerRef.current = new BleManager();
    } catch {
    }

    return () => {
      bleManagerRef.current?.destroy();
    };
  }, []);

  const loadHistory = (db: SQLite.SQLiteDatabase) => {
    try {
      const rows = db.getAllSync<{
        cycle_date: string;
        recovery_score_pct: number | null;
        hrv_avg_ms: number | null;
        rhr_bpm: number | null;
        day_strain_score: number;
        sleep_performance_pct: number | null;
      }>('SELECT * FROM local_daily_cycles ORDER BY cycle_date DESC LIMIT 7');

      const mapped: DayRecord[] = rows.reverse().map((r) => ({
        date: r.cycle_date.slice(5),
        recovery: r.recovery_score_pct,
        hrv: r.hrv_avg_ms,
        rhr: r.rhr_bpm,
        strain: r.day_strain_score ?? 0,
        sleepPerf: r.sleep_performance_pct,
      }));
      setHistoryDays(mapped);
    } catch {
    }
  };

  const persistTodayCycle = (
    nextRec: number | null,
    nextHrv: number | null,
    nextRhr: number | null,
    nextStrain: number,
    nextSleepPerf: number | null
  ) => {
    const db = dbRef.current;
    if (!db) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    try {
      db.runSync(
        `INSERT INTO local_daily_cycles (cycle_date, recovery_score_pct, hrv_avg_ms, rhr_bpm, day_strain_score, sleep_performance_pct)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(cycle_date) DO UPDATE SET
           recovery_score_pct = excluded.recovery_score_pct,
           hrv_avg_ms = excluded.hrv_avg_ms,
           rhr_bpm = excluded.rhr_bpm,
           day_strain_score = excluded.day_strain_score,
           sleep_performance_pct = excluded.sleep_performance_pct`,
        [todayIso, nextRec, nextHrv, nextRhr, nextStrain, nextSleepPerf]
      );
      loadHistory(db);
    } catch {
    }
  };

  const startRingSearch = () => {
    const mgr = bleManagerRef.current;
    if (!mgr) return;
    setScannedRings([]);
    setIsScanning(true);

    mgr.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error) {
        setIsScanning(false);
        return;
      }
      if (device && (device.name || device.localName)) {
        const displayName = device.name || device.localName || 'Capteur APEX';
        setScannedRings((prev) => {
          if (prev.some((item) => item.id === device.id)) return prev;
          return [
            ...prev,
            {
              id: device.id,
              name: displayName,
              rssi: device.rssi ?? -75,
              device,
            },
          ];
        });
      }
    });

    setTimeout(() => {
      mgr.stopDeviceScan();
      setIsScanning(false);
    }, 10000);
  };

  const connectToRing = async (item: ScannedRing) => {
    const mgr = bleManagerRef.current;
    if (!mgr) return;
    mgr.stopDeviceScan();
    setIsScanning(false);

    try {
      const connected = await item.device.connect({ requestMTU: 185 });
      await connected.discoverAllServicesAndCharacteristics();
      connectedDeviceRef.current = connected;
      setConnectedRingName(item.name);
      setConnectedRingId(item.id);
      setLastSyncTime(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));

      const services = await connected.services();
      const serviceUuids = services.map((s) => s.uuid.toLowerCase());

      if (serviceUuids.some((u) => u.includes('6e400001'))) {
        connected.monitorCharacteristicForService(
          BLE_UUIDS.COLMI_SERVICE,
          BLE_UUIDS.COLMI_RX_NOTIFY,
          (err, characteristic) => {
            if (err || !characteristic?.value) return;
            const rawBytes = base64ToBytes(characteristic.value);
            handleIncomingData('colmi_uart', rawBytes);
          }
        );

        await connected.writeCharacteristicWithoutResponseForService(
          BLE_UUIDS.COLMI_SERVICE,
          BLE_UUIDS.COLMI_TX_WRITE,
          COLMI_COMMANDS.readBattery()
        );
      } else if (serviceUuids.some((u) => u.includes('fff0'))) {
        connected.monitorCharacteristicForService(
          BLE_UUIDS.FFF0_SERVICE,
          BLE_UUIDS.FFF0_NOTIFY,
          (err, characteristic) => {
            if (err || !characteristic?.value) return;
            const rawBytes = base64ToBytes(characteristic.value);
            handleIncomingData('colmi_uart', rawBytes);
          }
        );
      } else {
        connected.monitorCharacteristicForService(
          BLE_UUIDS.GATT_HR_SERVICE,
          BLE_UUIDS.GATT_HR_MEASUREMENT,
          (err, characteristic) => {
            if (err || !characteristic?.value) return;
            const rawBytes = base64ToBytes(characteristic.value);
            handleIncomingData('standard_gatt', rawBytes);
          }
        );
      }
    } catch {
    }
  };

  const disconnectRing = async () => {
    if (connectedDeviceRef.current) {
      try {
        await connectedDeviceRef.current.cancelConnection();
      } catch {
      }
      connectedDeviceRef.current = null;
      setConnectedRingName(null);
      setConnectedRingId(null);
    }
  };

  const handleIncomingData = (driver: RingProtocolDriver, bytes: Uint8Array) => {
    const packet = parseRingNotification(driver, bytes);
    setLastSyncTime(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));

    if (packet.batteryPct !== undefined) {
      setBatteryPct(packet.batteryPct);
    }

    if (packet.spo2Pct !== undefined) {
      setSpo2(packet.spo2Pct);
    }

    if (packet.heartRateBpm !== undefined) {
      const calibratedBpm = Math.max(35, Math.min(230, packet.heartRateBpm + hrOffset));
      setLiveBpm(calibratedBpm);

      try {
        dbRef.current?.runSync(
          'INSERT OR IGNORE INTO local_ring_samples (recorded_at, device_mac, heart_rate_bpm, rr_interval_ms, spo2_pct, raw_hex) VALUES (?, ?, ?, ?, ?, ?)',
          [
            packet.recordedAt,
            connectedRingId ?? 'APEX_RING',
            calibratedBpm,
            packet.rrIntervalMs ?? null,
            packet.spo2Pct ?? null,
            packet.rawHex,
          ]
        );
      } catch {
      }

      const nextRhr = rhr === null ? calibratedBpm : Math.min(rhr, calibratedBpm);
      if (!workoutActive) {
        setRhr(nextRhr);
      }

      setHrSamplesToday((prevSamples) => {
        const updatedSamples = [...prevSamples, { bpm: calibratedBpm, durationSeconds: 5 }];
        const strainResult = computeLogarithmicStrain({
          hrSamples: updatedSamples,
          restingHrBpm: nextRhr ?? rhrBaseline,
          maxHrBpm: maxHr,
        });
        setDayStrain(strainResult.strain);
        setZonesMins(strainResult.zonesMinutes);
        setCalories((c) => c + Math.round((calibratedBpm / maxHr) * 2));
        return updatedSamples;
      });

      if (packet.rrIntervalMs !== undefined) {
        setRrIntervalsMs((prevRr) => {
          const nextRrList = [...prevRr.slice(-120), packet.rrIntervalMs!];
          const computedRmssd = computeFilteredRmssd(nextRrList);
          const effectiveHrv =
            computedRmssd ??
            Math.max(15, Math.min(120, Math.round(hrvBaseline + (rhrBaseline - calibratedBpm) * 1.8)));

          setHrv(effectiveHrv);
          const recResult = computeRecoveryScore({
            hrvMs: effectiveHrv,
            rhrBpm: nextRhr ?? calibratedBpm,
            respRateRpm: respRate ?? 14.5,
            sleepPerformancePct: sleepPerf ?? 85,
            baseline: {
              hrvMeanMs: hrvBaseline,
              hrvSdMs: 11,
              rhrMeanBpm: rhrBaseline,
              rhrSdBpm: 3.2,
              respRateMeanRpm: 14.5,
              sleepBaselineMins,
              calibratedNights: 7,
            },
          });
          setRecovery(recResult.scorePct);
          persistTodayCycle(
            recResult.scorePct,
            effectiveHrv,
            nextRhr ?? calibratedBpm,
            dayStrain,
            sleepPerf
          );
          return nextRrList;
        });
      }
    }

    if (bytes.length >= 16 && bytes[0] === 0x43) {
      const deep = bytes[2] + bytes[3] * 60;
      const light = bytes[4] + bytes[5] * 60;
      const rem = bytes[6] ?? 90;
      const awake = bytes[7] ?? 20;
      if (deep + light > 0) {
        setDeepMins(deep);
        setLightMins(light);
        setRemMins(rem);
        setAwakeMins(awake);
        const total = deep + light + rem;
        const perf = Math.min(100, Math.round((total / sleepBaselineMins) * 100));
        setSleepPerf(perf);
        persistTodayCycle(recovery, hrv, rhr, dayStrain, perf);
      }
    }
  };

  const requestLiveMeasurement = async () => {
    const dev = connectedDeviceRef.current;
    if (!dev) {
      setActiveTab('device');
      return;
    }
    try {
      await dev.writeCharacteristicWithoutResponseForService(
        BLE_UUIDS.COLMI_SERVICE,
        BLE_UUIDS.COLMI_TX_WRITE,
        COLMI_COMMANDS.startLiveHr()
      );
    } catch {
    }
  };

  const requestRingSync = async () => {
    const dev = connectedDeviceRef.current;
    if (!dev) {
      setActiveTab('device');
      return;
    }
    try {
      await dev.writeCharacteristicWithoutResponseForService(
        BLE_UUIDS.COLMI_SERVICE,
        BLE_UUIDS.COLMI_TX_WRITE,
        COLMI_COMMANDS.readBattery()
      );
      await dev.writeCharacteristicWithoutResponseForService(
        BLE_UUIDS.COLMI_SERVICE,
        BLE_UUIDS.COLMI_TX_WRITE,
        COLMI_COMMANDS.requestHistoryHr(0)
      );
      await dev.writeCharacteristicWithoutResponseForService(
        BLE_UUIDS.COLMI_SERVICE,
        BLE_UUIDS.COLMI_TX_WRITE,
        COLMI_COMMANDS.requestSleepAndSteps(0)
      );
    } catch {
    }
  };

  useEffect(() => {
    if (workoutActive) {
      requestLiveMeasurement();
      workoutTimerRef.current = setInterval(() => {
        setWorkoutSeconds((s) => s + 1);
      }, 1000);
    } else if (workoutTimerRef.current) {
      clearInterval(workoutTimerRef.current);
      workoutTimerRef.current = null;
    }
    return () => {
      if (workoutTimerRef.current) clearInterval(workoutTimerRef.current);
    };
  }, [workoutActive]);

  const saveProfileSettings = (nextMaxHr: number, nextOffset: number, nextHrvBase: number) => {
    setMaxHr(nextMaxHr);
    setHrOffset(nextOffset);
    setHrvBaseline(nextHrvBase);
    try {
      dbRef.current?.runSync(
        'UPDATE local_profile SET max_hr_bpm = ?, hr_offset_bpm = ?, hrv_rmssd_baseline = ? WHERE id = 1',
        [nextMaxHr, nextOffset, nextHrvBase]
      );
    } catch {
    }
  };

  const getRecoveryColor = (score: number | null) => {
    if (score === null) return '#637083';
    if (score >= 67) return '#16EC7B';
    if (score >= 34) return '#FFBE0B';
    return '#FF3355';
  };

  const optimalStrainTarget =
    recovery !== null ? Number((6.0 + (recovery / 100) * 11.5).toFixed(1)) : null;

  const tonightSleepNeedMins = computeTonightSleepNeedMinutes({
    baseNeedMins: sleepBaselineMins,
    todayStrain: dayStrain,
    priorSleepDebtMins: sleepDebtMins,
    napMinsToday: 0,
  });

  const totalSleepMins = lightMins + remMins + deepMins;
  const totalInBedMins = totalSleepMins + awakeMins;

  const formatDuration = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h${String(m).padStart(2, '0')}`;
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0B0E14" />

      <View style={styles.header}>
        <View>
          <Text style={styles.brandTitle}>APEX</Text>
          <Text style={styles.brandSub}>
            {connectedRingName
              ? `${connectedRingName} • Mis à jour à ${lastSyncTime ?? '--:--'}`
              : 'Capteur en veille'}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.statusPill,
            { borderColor: connectedRingName ? '#16EC7B' : '#263042' },
          ]}
          onPress={() => setActiveTab('device')}
        >
          <View
            style={[
              styles.statusDot,
              { backgroundColor: connectedRingName ? '#16EC7B' : '#637083' },
            ]}
          />
          <Text style={styles.statusPillText}>
            {connectedRingName
              ? `🔋 ${batteryPct !== null ? `${batteryPct}%` : '100%'}`
              : 'Jumeler'}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {!connectedRingName && activeTab !== 'device' && (
          <TouchableOpacity
            style={styles.pairPromptCard}
            onPress={() => setActiveTab('device')}
          >
            <View>
              <Text style={styles.pairPromptTitle}>Aucun capteur connecté</Text>
              <Text style={styles.pairPromptSub}>
                Appuie ici pour jumeler ta bague et synchroniser tes données.
              </Text>
            </View>
            <Text style={{ color: '#0095FF', fontWeight: '900', fontSize: 18 }}>→</Text>
          </TouchableOpacity>
        )}

        {activeTab === 'overview' && (
          <View>
            <View style={styles.tripleGaugeRow}>
              <View style={styles.gaugeCard}>
                <View
                  style={[
                    styles.gaugeCircle,
                    { borderColor: getRecoveryColor(recovery) },
                  ]}
                >
                  <Text
                    style={[
                      styles.gaugeValue,
                      { color: getRecoveryColor(recovery) },
                    ]}
                  >
                    {recovery !== null ? `${recovery}%` : '--'}
                  </Text>
                </View>
                <Text style={styles.gaugeLabel}>RÉCUPÉRATION</Text>
                <Text style={styles.gaugeSub}>
                  {hrv !== null ? `VFC ${hrv} ms` : 'En attente'}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.gaugeCard}
                onPress={() => setActiveTab('strain')}
              >
                <View style={[styles.gaugeCircle, { borderColor: '#0095FF' }]}>
                  <Text style={[styles.gaugeValue, { color: '#0095FF' }]}>
                    {dayStrain.toFixed(1)}
                  </Text>
                </View>
                <Text style={styles.gaugeLabel}>EFFORT</Text>
                <Text style={styles.gaugeSub}>
                  {optimalStrainTarget !== null ? `Cible ${optimalStrainTarget}` : 'Sur 21.0'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.gaugeCard}
                onPress={() => setActiveTab('sleep')}
              >
                <View style={[styles.gaugeCircle, { borderColor: '#7CC6FE' }]}>
                  <Text style={[styles.gaugeValue, { color: '#7CC6FE' }]}>
                    {sleepPerf !== null ? `${sleepPerf}%` : '--'}
                  </Text>
                </View>
                <Text style={styles.gaugeLabel}>SOMMEIL</Text>
                <Text style={styles.gaugeSub}>
                  {totalSleepMins > 0 ? formatDuration(totalSleepMins) : 'En attente'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
              <TouchableOpacity
                style={[styles.actionBtn, { flex: 1, backgroundColor: '#0095FF' }]}
                onPress={requestRingSync}
              >
                <Text style={styles.actionBtnText}>Actualiser</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { flex: 1, backgroundColor: '#1C2433', borderWidth: 1, borderColor: '#263042' }]}
                onPress={requestLiveMeasurement}
              >
                <Text style={styles.actionBtnText}>Mesure en direct</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>COACH QUOTIDIEN</Text>
                <Text style={[styles.badgeText, { color: getRecoveryColor(recovery) }]}>
                  {optimalStrainTarget !== null
                    ? `Effort optimal : ${optimalStrainTarget}`
                    : 'Synchronisation requise'}
                </Text>
              </View>
              <Text style={styles.coachParagraph}>
                {recovery === null
                  ? 'Porte ta bague pour analyser ton sommeil, calculer ta récupération et obtenir tes recommandations du jour.'
                  : recovery >= 67
                  ? `Récupération optimale (${recovery}%). Ta variabilité cardiaque (${hrv} ms) et ta fréquence au repos (${rhr} bpm) montrent que ton corps est prêt pour un entraînement intense.`
                  : recovery >= 34
                  ? `Récupération modérée (${recovery}%). Ton corps est stable (VFC à ${hrv} ms). Maintiens une séance d'intensité moyenne autour de ${optimalStrainTarget}.`
                  : `Récupération basse (${recovery}%). Ton organisme récupère encore (VFC ${hrv} ms, FC repos ${rhr} bpm). Privilégie la mobilité ou le repos aujourd'hui.`}
              </Text>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.min(100, (dayStrain / 21) * 100)}%`,
                      backgroundColor: '#0095FF',
                    },
                  ]}
                />
              </View>
              <View style={styles.progressLabels}>
                <Text style={styles.mutedSmall}>Effort du jour : {dayStrain.toFixed(1)} / 21</Text>
                <Text style={styles.mutedSmall}>{calories} kcal</Text>
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>MONITEUR DE SANTÉ</Text>
                <Text style={{ color: '#9BA7B8', fontSize: 11, fontWeight: '700' }}>
                  {liveBpm !== null ? `En direct : ${liveBpm} bpm` : 'Suivi continu'}
                </Text>
              </View>

              <View style={styles.vitalsGrid}>
                <View style={styles.vitalItem}>
                  <Text style={styles.vitalLabel}>VFC NOCTURNE</Text>
                  <Text style={styles.vitalNumber}>
                    {hrv !== null ? `${hrv} ms` : '-- ms'}
                  </Text>
                  <Text style={styles.vitalBaseline}>Moyenne : {hrvBaseline} ms</Text>
                </View>

                <View style={styles.vitalItem}>
                  <Text style={styles.vitalLabel}>FC AU REPOS</Text>
                  <Text style={styles.vitalNumber}>
                    {rhr !== null ? `${rhr} bpm` : '-- bpm'}
                  </Text>
                  <Text style={styles.vitalBaseline}>Moyenne : {rhrBaseline} bpm</Text>
                </View>

                <View style={styles.vitalItem}>
                  <Text style={styles.vitalLabel}>OXYGÈNE SANGUIN</Text>
                  <Text style={styles.vitalNumber}>
                    {spo2 !== null ? `${spo2.toFixed(1)} %` : '-- %'}
                  </Text>
                  <Text style={styles.vitalBaseline}>Normal : 95–100%</Text>
                </View>

                <View style={styles.vitalItem}>
                  <Text style={styles.vitalLabel}>FRÉQ. RESPIRATOIRE</Text>
                  <Text style={styles.vitalNumber}>
                    {respRate !== null ? `${respRate} rpm` : '-- rpm'}
                  </Text>
                  <Text style={styles.vitalBaseline}>Pendant le sommeil</Text>
                </View>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>TENDANCE SUR 7 JOURS</Text>
              {historyDays.length === 0 ? (
                <Text style={[styles.mutedSmall, { marginTop: 10 }]}>
                  Ton historique hebdomadaire s'affichera ici après ta première nuit complète.
                </Text>
              ) : (
                <View style={styles.chartRow}>
                  {historyDays.map((item, idx) => {
                    const recVal = item.recovery ?? 0;
                    return (
                      <View key={idx} style={styles.chartCol}>
                        <Text style={styles.chartTopVal}>
                          {item.recovery !== null ? `${item.recovery}%` : '--'}
                        </Text>
                        <View style={styles.chartBarBg}>
                          <View
                            style={[
                              styles.chartBarFill,
                              {
                                height: `${Math.max(8, recVal)}%`,
                                backgroundColor: getRecoveryColor(item.recovery),
                              },
                            ]}
                          />
                        </View>
                        <Text style={styles.chartDayLabel}>{item.date}</Text>
                        <Text style={styles.chartSubVal}>
                          {item.hrv !== null ? `${item.hrv}ms` : ''}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        )}

        {activeTab === 'strain' && (
          <View>
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>SÉANCE D'ENTRAÎNEMENT</Text>
                <Text style={styles.timerBadge}>{formatTimer(workoutSeconds)}</Text>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 10 }}>
                {['Musculation', 'Course', 'Vélo', 'Boxe / MMA', 'HIIT'].map((sp) => (
                  <TouchableOpacity
                    key={sp}
                    style={[
                      styles.sportChip,
                      selectedSport === sp && styles.sportChipActive,
                    ]}
                    onPress={() => setSelectedSport(sp)}
                  >
                    <Text
                      style={[
                        styles.sportChipText,
                        selectedSport === sp && { color: '#FFFFFF' },
                      ]}
                    >
                      {sp}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={styles.liveHeroBox}>
                <View style={styles.liveMetricCol}>
                  <Text style={styles.liveBigBpm}>
                    {liveBpm !== null ? liveBpm : '--'}
                  </Text>
                  <Text style={styles.liveUnit}>
                    {liveBpm !== null
                      ? `BPM (${Math.round((liveBpm / maxHr) * 100)}% FC MAX)`
                      : 'FRÉQUENCE CARDIAQUE'}
                  </Text>
                </View>
                <View style={styles.liveMetricCol}>
                  <Text style={[styles.liveBigBpm, { color: '#0095FF' }]}>
                    {dayStrain.toFixed(1)}
                  </Text>
                  <Text style={styles.liveUnit}>EFFORT DU JOUR (0–21)</Text>
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  { backgroundColor: workoutActive ? '#FF3355' : '#16EC7B' },
                ]}
                onPress={() => setWorkoutActive(!workoutActive)}
              >
                <Text
                  style={[
                    styles.primaryButtonText,
                    { color: workoutActive ? '#FFFFFF' : '#051B11' },
                  ]}
                >
                  {workoutActive
                    ? `Arrêter la séance (${selectedSport})`
                    : `Démarrer une séance (${selectedSport})`}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>ZONES DE FRÉQUENCE CARDIAQUE</Text>
              {[
                { z: 'Zone 5 • Effort Maximal (90–100%)', mins: zonesMins[4], color: '#FF3355' },
                { z: 'Zone 4 • Seuil Anaérobie (80–90%)', mins: zonesMins[3], color: '#FFBE0B' },
                { z: 'Zone 3 • Endurance Aérobie (70–80%)', mins: zonesMins[2], color: '#16EC7B' },
                { z: 'Zone 2 • Contrôle Cardiaque (60–70%)', mins: zonesMins[1], color: '#0095FF' },
                { z: 'Zone 1 • Récupération Active (50–60%)', mins: zonesMins[0], color: '#7CC6FE' },
              ].map((item, idx) => (
                <View key={idx} style={{ marginTop: 10 }}>
                  <View style={styles.zoneLabelRow}>
                    <Text style={styles.zoneName}>{item.z}</Text>
                    <Text style={styles.zoneVal}>{item.mins.toFixed(1)} min</Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${Math.min(100, (item.mins / 30) * 100)}%`,
                          backgroundColor: item.color,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {activeTab === 'sleep' && (
          <View>
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>COACH SOMMEIL</Text>
                <Text style={[styles.badgeText, { color: '#7CC6FE' }]}>
                  {sleepPerf !== null ? `${sleepPerf}%` : '--'}
                </Text>
              </View>

              <View style={styles.sleepComparisonRow}>
                <View style={styles.sleepCol}>
                  <Text style={styles.vitalLabel}>DURÉE DU SOMMEIL</Text>
                  <Text style={[styles.vitalNumber, { color: '#7CC6FE', fontSize: 24 }]}>
                    {totalSleepMins > 0 ? formatDuration(totalSleepMins) : '--h--'}
                  </Text>
                  <Text style={styles.vitalBaseline}>Nuit dernière</Text>
                </View>
                <View style={styles.sleepCol}>
                  <Text style={styles.vitalLabel}>BESOIN CE SOIR</Text>
                  <Text style={[styles.vitalNumber, { color: '#16EC7B', fontSize: 24 }]}>
                    {formatDuration(tonightSleepNeedMins)}
                  </Text>
                  <Text style={styles.vitalBaseline}>Recommandation</Text>
                </View>
              </View>

              <Text style={[styles.cardTitle, { marginTop: 16 }]}>
                PHASES DU SOMMEIL
              </Text>

              {totalInBedMins > 0 ? (
                <View style={styles.hypnoBar}>
                  <View style={{ flex: Math.max(1, awakeMins), backgroundColor: '#F72585' }} />
                  <View style={{ flex: Math.max(1, lightMins), backgroundColor: '#4895EF' }} />
                  <View style={{ flex: Math.max(1, remMins), backgroundColor: '#7209B7' }} />
                  <View style={{ flex: Math.max(1, deepMins), backgroundColor: '#3A0CA3' }} />
                </View>
              ) : (
                <Text style={[styles.mutedSmall, { marginVertical: 10 }]}>
                  Aucune donnée de sommeil pour cette nuit. Synchronise ta bague au réveil.
                </Text>
              )}

              {[
                { name: 'Sommeil Profond (Récupération physique)', mins: deepMins, color: '#5E60CE' },
                { name: 'Sommeil Paradoxal (REM)', mins: remMins, color: '#9D4EDD' },
                { name: 'Sommeil Léger', mins: lightMins, color: '#4895EF' },
                { name: 'Éveils Nocturnes', mins: awakeMins, color: '#F72585' },
              ].map((st, i) => (
                <View key={i} style={styles.stageRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={[styles.stageDot, { backgroundColor: st.color }]} />
                    <Text style={styles.stageName}>{st.name}</Text>
                  </View>
                  <Text style={styles.stageVal}>{formatDuration(st.mins)}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {activeTab === 'device' && (
          <View>
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>MA BAGUE APEX</Text>
                {isScanning && <ActivityIndicator size="small" color="#0095FF" />}
              </View>

              {connectedRingName ? (
                <View style={styles.connectedBox}>
                  <View>
                    <Text style={{ color: '#16EC7B', fontWeight: '800', fontSize: 15 }}>
                      {connectedRingName}
                    </Text>
                    <Text style={styles.mutedSmall}>
                      Connectée • Synchronisation automatique active
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.disconnectBtn} onPress={disconnectRing}>
                    <Text style={{ color: '#FF3355', fontWeight: '800', fontSize: 12 }}>
                      Dissocier
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <Text style={styles.mutedSmall}>
                  Place ta bague à proximité de ton iPhone pour la jumeler.
                </Text>
              )}

              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: '#0095FF', marginTop: 12 }]}
                onPress={startRingSearch}
              >
                <Text style={[styles.primaryButtonText, { color: '#FFFFFF' }]}>
                  {isScanning ? 'Recherche en cours...' : 'Rechercher ma bague'}
                </Text>
              </TouchableOpacity>

              {scannedRings.length > 0 && (
                <View style={{ marginTop: 12 }}>
                  <Text style={styles.vitalLabel}>CAPTEURS À PROXIMITÉ :</Text>
                  {scannedRings.map((r) => (
                    <TouchableOpacity
                      key={r.id}
                      style={styles.deviceRow}
                      onPress={() => connectToRing(r)}
                    >
                      <View>
                        <Text style={{ color: '#F3F6FA', fontWeight: '800', fontSize: 14 }}>
                          {r.name}
                        </Text>
                        <Text style={styles.mutedSmall}>Prêt pour le jumelage</Text>
                      </View>
                      <Text style={{ color: '#16EC7B', fontWeight: '800', fontSize: 12 }}>
                        Jumeler
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>PROFIL PHYSIOLOGIQUE</Text>

              <View style={styles.calibRow}>
                <Text style={styles.calibLabel}>
                  Fréquence Cardiaque Max ({maxHr} bpm)
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => saveProfileSettings(maxHr - 2, hrOffset, hrvBaseline)}
                  >
                    <Text style={styles.stepBtnText}>-2</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => saveProfileSettings(maxHr + 2, hrOffset, hrvBaseline)}
                  >
                    <Text style={styles.stepBtnText}>+2</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.calibRow}>
                <Text style={styles.calibLabel}>Moyenne VFC habituelle ({hrvBaseline} ms)</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      saveProfileSettings(maxHr, hrOffset, Math.max(15, hrvBaseline - 2))
                    }
                  >
                    <Text style={styles.stepBtnText}>-2</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => saveProfileSettings(maxHr, hrOffset, hrvBaseline + 2)}
                  >
                    <Text style={styles.stepBtnText}>+2</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.calibRow}>
                <Text style={styles.calibLabel}>
                  Ajustement capteur FC ({hrOffset >= 0 ? `+${hrOffset}` : hrOffset} bpm)
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => saveProfileSettings(maxHr, hrOffset - 1, hrvBaseline)}
                  >
                    <Text style={styles.stepBtnText}>-1</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => saveProfileSettings(maxHr, hrOffset + 1, hrvBaseline)}
                  >
                    <Text style={styles.stepBtnText}>+1</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      <View style={styles.bottomTabBar}>
        {[
          { key: 'overview', icon: '⚡', label: 'Aujourd’hui' },
          { key: 'strain', icon: '🔥', label: 'Effort' },
          { key: 'sleep', icon: '🌙', label: 'Sommeil' },
          { key: 'device', icon: '💍', label: 'Ma Bague' },
        ].map((t) => {
          const isActive = activeTab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(t.key as TabKey)}
            >
              <Text style={styles.tabIcon}>{t.icon}</Text>
              <Text
                style={[
                  styles.tabLabel,
                  isActive && { color: '#16EC7B', fontWeight: '800' },
                ]}
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0B0E14',
  },
  header: {
    paddingTop: Platform.OS === 'ios' ? 56 : 28,
    paddingBottom: 12,
    paddingHorizontal: 16,
    backgroundColor: '#131822',
    borderBottomWidth: 1,
    borderBottomColor: '#263042',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandTitle: {
    color: '#F3F6FA',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 2.5,
  },
  brandSub: {
    color: '#9BA7B8',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C2433',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  statusPillText: {
    color: '#F3F6FA',
    fontSize: 11,
    fontWeight: '700',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 110,
  },
  pairPromptCard: {
    backgroundColor: '#131F33',
    borderWidth: 1,
    borderColor: '#0095FF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pairPromptTitle: {
    color: '#F3F6FA',
    fontSize: 13,
    fontWeight: '800',
  },
  pairPromptSub: {
    color: '#9BA7B8',
    fontSize: 11,
    marginTop: 3,
  },
  tripleGaugeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  gaugeCard: {
    width: (SCREEN_WIDTH - 44) / 3,
    backgroundColor: '#131822',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#263042',
  },
  gaugeCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  gaugeValue: {
    fontSize: 18,
    fontWeight: '900',
  },
  gaugeLabel: {
    color: '#9BA7B8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  gaugeSub: {
    color: '#F3F6FA',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  actionBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  actionBtnText: {
    color: '#F3F6FA',
    fontSize: 12,
    fontWeight: '800',
  },
  card: {
    backgroundColor: '#131822',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#263042',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    color: '#9BA7B8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  coachParagraph: {
    color: '#F3F6FA',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 12,
  },
  progressTrack: {
    height: 8,
    backgroundColor: '#0B0E14',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: 8,
    borderRadius: 4,
  },
  progressLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  mutedSmall: {
    color: '#9BA7B8',
    fontSize: 11,
  },
  vitalsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  vitalItem: {
    width: '48.5%',
    backgroundColor: '#1C2433',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  vitalLabel: {
    color: '#9BA7B8',
    fontSize: 10,
    fontWeight: '800',
  },
  vitalNumber: {
    color: '#F3F6FA',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 4,
  },
  vitalBaseline: {
    color: '#7CC6FE',
    fontSize: 11,
    marginTop: 2,
  },
  chartRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    height: 140,
    marginTop: 14,
    paddingTop: 10,
  },
  chartCol: {
    alignItems: 'center',
    flex: 1,
  },
  chartTopVal: {
    color: '#F3F6FA',
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 4,
  },
  chartBarBg: {
    width: 18,
    height: 80,
    backgroundColor: '#1C2433',
    borderRadius: 6,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  chartBarFill: {
    width: 18,
    borderRadius: 6,
  },
  chartDayLabel: {
    color: '#9BA7B8',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 6,
  },
  chartSubVal: {
    color: '#637083',
    fontSize: 9,
  },
  timerBadge: {
    color: '#16EC7B',
    fontSize: 15,
    fontWeight: '900',
  },
  sportChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#1C2433',
    borderRadius: 999,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#263042',
  },
  sportChipActive: {
    backgroundColor: '#0095FF',
    borderColor: '#0095FF',
  },
  sportChipText: {
    color: '#9BA7B8',
    fontSize: 12,
    fontWeight: '700',
  },
  liveHeroBox: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 18,
    backgroundColor: '#1C2433',
    borderRadius: 14,
    marginVertical: 10,
  },
  liveMetricCol: {
    alignItems: 'center',
  },
  liveBigBpm: {
    color: '#FF3355',
    fontSize: 38,
    fontWeight: '900',
  },
  liveUnit: {
    color: '#9BA7B8',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 4,
  },
  primaryButton: {
    backgroundColor: '#16EC7B',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '900',
  },
  zoneLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  zoneName: {
    color: '#F3F6FA',
    fontSize: 12,
    fontWeight: '600',
  },
  zoneVal: {
    color: '#9BA7B8',
    fontSize: 12,
    fontWeight: '700',
  },
  sleepComparisonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  sleepCol: {
    width: '48%',
    backgroundColor: '#1C2433',
    padding: 12,
    borderRadius: 12,
  },
  hypnoBar: {
    flexDirection: 'row',
    height: 18,
    borderRadius: 9,
    overflow: 'hidden',
    marginVertical: 12,
  },
  stageRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1C2433',
  },
  stageDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  stageName: {
    color: '#F3F6FA',
    fontSize: 12,
    fontWeight: '600',
  },
  stageVal: {
    color: '#9BA7B8',
    fontSize: 12,
    fontWeight: '700',
  },
  connectedBox: {
    backgroundColor: '#112A22',
    borderWidth: 1,
    borderColor: '#16EC7B',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  disconnectBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#1C2433',
    borderRadius: 8,
  },
  deviceRow: {
    backgroundColor: '#1C2433',
    padding: 12,
    borderRadius: 10,
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#263042',
  },
  calibRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1C2433',
  },
  calibLabel: {
    color: '#F3F6FA',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  stepBtn: {
    backgroundColor: '#1C2433',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#263042',
  },
  stepBtnText: {
    color: '#F3F6FA',
    fontWeight: '800',
    fontSize: 13,
  },
  bottomTabBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#131822',
    borderTopWidth: 1,
    borderTopColor: '#263042',
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIcon: {
    fontSize: 18,
    marginBottom: 2,
  },
  tabLabel: {
    color: '#9BA7B8',
    fontSize: 10,
    fontWeight: '600',
  },
});
