import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { computeRecoveryScore } from './src/engine/physiology';
import { buildColmiFrame } from './src/ble/SmartRingManager';

// Mirrors tokens.json (kept inline so no import-path / resolveJsonModule assumptions).
const T = {
  bg: { canvas: '#0B0E14', surface: '#131822', elevated: '#1C2433', border: '#263042' },
  text: { primary: '#F3F6FA', secondary: '#9BA7B8', muted: '#637083' },
  recovery: { green: '#16EC7B', yellow: '#FFBE0B', red: '#FF3355', calibrating: '#637083' },
  strain: { primary: '#0095FF' },
  space: { xs: 4, sm: 8, md: 16, lg: 24 },
  radius: { card: 16, pill: 9999, button: 12 },
};

type RecState = 'calibrating' | 'green' | 'yellow' | 'red';

// Status is always shown as TEXT as well as colour (never colour alone).
const STATE_LABEL: Record<RecState, string> = {
  green: 'Optimal',
  yellow: 'Modéré',
  red: 'Faible',
  calibrating: 'Calibrage',
};

const BASELINE = {
  hrvMeanMs: 48,
  hrvSdMs: 11,
  rhrMeanBpm: 58,
  rhrSdBpm: 3,
  respRateMeanRpm: 14.5,
  sleepBaselineMins: 450,
  calibratedNights: 10,
};

function BatteryIcon({ pct }: { pct: number }) {
  const color = pct <= 15 ? T.recovery.red : T.text.secondary;
  return (
    <View style={styles.batRow} importantForAccessibility="no-hide-descendants">
      <View style={[styles.batBody, { borderColor: color }]}>
        <View style={[styles.batFill, { width: `${pct}%`, backgroundColor: color }]} />
      </View>
      <View style={[styles.batNub, { backgroundColor: color }]} />
    </View>
  );
}

function Bar({ pct, color, marker }: { pct: number; color: string; marker?: number }) {
  return (
    <View style={styles.track} importantForAccessibility="no-hide-descendants">
      <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: color }]} />
      {marker !== undefined && <View style={[styles.marker, { left: `${Math.min(100, marker)}%` }]} />}
    </View>
  );
}

function MetricRow({
  label,
  value,
  unit,
  delta,
}: {
  label: string;
  value: string;
  unit: string;
  delta?: string;
}) {
  return (
    <View
      style={styles.metricRow}
      accessible
      accessibilityLabel={`${label} ${value} ${unit}${delta ? `, ${delta}` : ''}`}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.metricLabel}>{label}</Text>
        {delta ? <Text style={styles.metricDelta}>{delta}</Text> : null}
      </View>
      <Text style={styles.metricValue}>
        {value}
        <Text style={styles.metricUnit}> {unit}</Text>
      </Text>
    </View>
  );
}

const signed = (n: number, unit: string) => `${n >= 0 ? '+' : '−'}${Math.abs(n)} ${unit} vs base`;

export default function App() {
  const [recovery, setRecovery] = useState(84);
  const [recState, setRecState] = useState<RecState>('green');
  const [strainTarget, setStrainTarget] = useState(15.7);
  const [hrv, setHrv] = useState(54);
  const [rhr, setRhr] = useState(56);
  const [spo2] = useState(98.0);
  const [strain] = useState(11.4);
  const [battery] = useState(88);
  const [status, setStatus] = useState('Colmi R02 · Prêt');
  const [syncing, setSyncing] = useState(false);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // NOTE: still a simulated sync (hard-coded sample values) – real BLE wiring goes here.
  const syncRing = useCallback(() => {
    if (syncing) return; // prevent double submission
    setSyncing(true);
    setStatus('Synchronisation…');
    timer.current = setTimeout(() => {
      const frame = buildColmiFrame(0x03);
      const res = computeRecoveryScore({
        hrvMs: 56,
        rhrBpm: 55,
        respRateRpm: 14.2,
        sleepPerformancePct: 90,
        baseline: BASELINE,
      });
      setRecovery(res.scorePct);
      setRecState(res.state);
      setStrainTarget(res.optimalStrainTarget);
      setHrv(56);
      setRhr(55);
      setStatus(`Sync OK · CRC 0x${frame[15].toString(16).toUpperCase()}`);
      setSyncing(false);
    }, 900);
  }, [syncing]);

  const recColor = T.recovery[recState];

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Text style={styles.logo} accessibilityRole="header">RINGPULSE</Text>
          <Pressable
            style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
            onPress={syncRing}
            disabled={syncing}
            accessibilityRole="button"
            accessibilityLabel={`État de la bague : ${status}, batterie ${battery} pour cent. Appuyer pour synchroniser`}
            accessibilityState={{ disabled: syncing, busy: syncing }}
            hitSlop={{ top: 6, bottom: 6 }}
          >
            <Text style={styles.pillText}>{status}</Text>
            <BatteryIcon pct={battery} />
            <Text style={styles.pillText}>{battery}%</Text>
          </Pressable>
        </View>

        <View style={styles.row}>
          <View
            style={styles.gaugeCard}
            accessible
            accessibilityLabel={`Récupération ${recovery} pour cent, ${STATE_LABEL[recState]}`}
          >
            <Text style={styles.label}>RÉCUPÉRATION</Text>
            <Text style={[styles.bigNum, { color: recColor }]}>{recovery}%</Text>
            <Bar pct={recovery} color={recColor} />
            <Text style={[styles.stateText, { color: recColor }]}>{STATE_LABEL[recState]}</Text>
          </View>

          <View
            style={styles.gaugeCard}
            accessible
            accessibilityLabel={`Effort ${strain} sur 21, objectif ${strainTarget}`}
          >
            <Text style={styles.label}>EFFORT (0–21)</Text>
            <Text style={[styles.bigNum, { color: T.strain.primary }]}>{strain.toFixed(1)}</Text>
            <Bar pct={(strain / 21) * 100} color={T.strain.primary} marker={(strainTarget / 21) * 100} />
            <Text style={styles.stateText}>Objectif {strainTarget.toFixed(1)}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle} accessibilityRole="header">CONSTANTES NOCTURNES</Text>
          <MetricRow label="VFC (RMSSD)" value={`${hrv}`} unit="ms" delta={signed(hrv - BASELINE.hrvMeanMs, 'ms')} />
          <MetricRow label="FC au repos" value={`${rhr}`} unit="bpm" delta={signed(rhr - BASELINE.rhrMeanBpm, 'bpm')} />
          <MetricRow label="SpO2" value={spo2.toFixed(1)} unit="%" />

          <Pressable
            style={({ pressed }) => [styles.btn, syncing && styles.btnDisabled, pressed && styles.pressed]}
            onPress={syncRing}
            disabled={syncing}
            accessibilityRole="button"
            accessibilityLabel="Synchroniser la bague en Bluetooth"
            accessibilityState={{ disabled: syncing, busy: syncing }}
          >
            {syncing ? <ActivityIndicator color="#FFFFFF" /> : null}
            <Text style={styles.btnText}>{syncing ? 'Synchronisation…' : 'Synchroniser la bague'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: T.bg.canvas },
  scroll: { padding: T.space.md, paddingBottom: T.space.lg * 2 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: T.space.lg },
  logo: { color: T.text.primary, fontWeight: '900', fontSize: 18, letterSpacing: 1.6 },
  pill: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.sm,
    backgroundColor: T.bg.elevated,
    borderWidth: 1,
    borderColor: T.bg.border,
    paddingHorizontal: 12,
    borderRadius: T.radius.pill,
  },
  pillText: { color: T.text.secondary, fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.7 },

  batRow: { flexDirection: 'row', alignItems: 'center' },
  batBody: { width: 20, height: 10, borderWidth: 1, borderRadius: 2, padding: 1 },
  batFill: { flex: undefined, height: '100%', borderRadius: 1 },
  batNub: { width: 2, height: 4, borderTopRightRadius: 1, borderBottomRightRadius: 1 },

  row: { flexDirection: 'row', gap: 12, marginBottom: T.space.md },
  gaugeCard: {
    flex: 1,
    backgroundColor: T.bg.surface,
    borderWidth: 1,
    borderColor: T.bg.border,
    padding: T.space.md,
    borderRadius: T.radius.card,
    alignItems: 'stretch',
  },
  label: { color: T.text.secondary, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 },
  bigNum: { fontSize: 44, lineHeight: 52, fontWeight: '800', marginVertical: T.space.xs, fontVariant: ['tabular-nums'] },
  stateText: { color: T.text.secondary, fontSize: 13, fontWeight: '700', marginTop: T.space.sm },

  track: { height: 8, borderRadius: 4, backgroundColor: T.bg.elevated, overflow: 'visible', justifyContent: 'center' },
  fill: { height: 8, borderRadius: 4 },
  marker: { position: 'absolute', width: 3, height: 16, borderRadius: 2, backgroundColor: T.text.primary, marginLeft: -1 },

  card: {
    backgroundColor: T.bg.surface,
    borderWidth: 1,
    borderColor: T.bg.border,
    padding: T.space.md,
    borderRadius: T.radius.card,
  },
  cardTitle: { color: T.text.secondary, fontSize: 12, fontWeight: '700', letterSpacing: 1.2, marginBottom: T.space.sm },
  metricRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: T.bg.border,
  },
  metricLabel: { color: T.text.primary, fontSize: 15, fontWeight: '600' },
  metricDelta: { color: T.text.secondary, fontSize: 12, marginTop: 2 },
  metricValue: { color: T.text.primary, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metricUnit: { color: T.text.secondary, fontSize: 13, fontWeight: '600' },

  btn: {
    minHeight: 48,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: T.space.sm,
    backgroundColor: '#0077D6', // darker than #0095FF so white text passes 4.5:1
    borderRadius: T.radius.button,
    marginTop: T.space.md,
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
