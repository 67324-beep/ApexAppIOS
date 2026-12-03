import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { T } from './theme';

// ---------------------------------------------------------------------------
// Icons (stroke icons, Lucide-style geometry). Decorative: hidden from screen readers.
// ---------------------------------------------------------------------------

const ICONS = {
  sun: ['M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  trend: ['M22 7l-8.5 8.5-5-5L2 17', 'M16 7h6v6'],
  heart: ['M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z'],
  pulse: ['M22 12h-4l-3 9L9 3l-3 9H2'],
  drop: ['M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z'],
  thermo: ['M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z'],
  bolt: ['M13 2 3 14h9l-1 8 10-12h-9l1-8z'],
  steps: [
    'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z',
    'M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z',
  ],
  gauge: ['m12 14 4-4', 'M3.34 19a10 10 0 1 1 17.32 0'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  check: ['M20 6 9 17l-5-5'],
  minus: ['M5 12h14'],
  up: ['M12 19V5', 'm5 12 7-7 7 7'],
  down: ['M12 5v14', 'm19 12-7 7-7-7'],
  bed: ['M2 4v16', 'M2 8h18a2 2 0 0 1 2 2v10', 'M2 17h20', 'M6 8v9'],
  info: ['M12 16v-4', 'M12 8h.01'],
  plus: ['M5 12h14', 'M12 5v14'],
  ring: [],
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color = T.text.secondary }: { name: IconName; size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {name === 'sun' && <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={2} />}
      {name === 'info' && <Circle cx={12} cy={12} r={10} stroke={color} strokeWidth={2} />}
      {name === 'ring' && (
        <>
          <Circle cx={12} cy={13} r={7} stroke={color} strokeWidth={2.4} />
          <Path d="M10 4h4l-2 2.5Z" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
        </>
      )}
      {ICONS[name].map((d) => (
        <Path key={d} d={d} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Score ring
// ---------------------------------------------------------------------------

export function ScoreRing({
  progress,
  color,
  size = 104,
  stroke = 10,
  children,
}: {
  progress: number | null;
  color: string;
  size?: number;
  stroke?: number;
  children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = progress === null ? 0 : Math.max(0, Math.min(1, progress));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={T.bg.elevated} strokeWidth={stroke} fill="none" />
        {p > 0 && (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={color}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${c * p} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </Svg>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, hint }: { children: string; hint?: string }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.sectionText} accessibilityRole="header">
        {children}
      </Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
    </View>
  );
}

export function Tile({
  icon,
  color,
  label,
  value,
  unit,
  note,
}: {
  icon: IconName;
  color: string;
  label: string;
  value: string;
  unit?: string;
  note?: string;
}) {
  return (
    <View style={styles.tile} accessible accessibilityLabel={`${label} : ${value}${unit ? ` ${unit}` : ''}${note ? `. ${note}` : ''}`}>
      <View style={styles.tileHead}>
        <Icon name={icon} size={18} color={color} />
        <Text style={styles.tileLabel} numberOfLines={2}>
          {label}
        </Text>
      </View>
      <Text style={styles.tileValue}>
        {value}
        {unit ? <Text style={styles.tileUnit}> {unit}</Text> : null}
      </Text>
      {note ? <Text style={styles.tileNote}>{note}</Text> : null}
    </View>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  busy,
  disabled,
  hint,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const off = disabled || busy;
  const fg = kind === 'primary' ? '#FFFFFF' : kind === 'danger' ? T.danger : T.text.primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      android_ripple={{ color: 'rgba(255,255,255,0.12)' }}
      style={({ pressed }) => [
        styles.button,
        kind === 'primary' ? styles.buttonPrimary : styles.buttonSecondary,
        off && styles.buttonOff,
        pressed && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={20} color={fg} /> : null}
      <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Banner({
  tone,
  title,
  text,
  action,
}: {
  tone: 'info' | 'warning' | 'danger';
  title: string;
  text?: string;
  action?: { label: string; onPress: () => void };
}) {
  const color = tone === 'danger' ? T.danger : tone === 'warning' ? T.recovery.yellow : T.effort;
  return (
    <View style={[styles.banner, { borderColor: color }]} accessibilityRole="alert">
      <View style={[styles.bannerBar, { backgroundColor: color }]} />
      <View style={{ flex: 1 }}>
        <Text style={styles.bannerTitle}>{title}</Text>
        {text ? <Text style={styles.bannerText}>{text}</Text> : null}
      </View>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          hitSlop={10}
          style={({ pressed }) => [styles.bannerAction, pressed && styles.pressed]}
        >
          <Text style={[styles.bannerActionText, { color }]}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function BatteryGlyph({ level, charging }: { level: number; charging: boolean }) {
  const color = charging ? T.recovery.green : level <= 15 ? T.danger : T.text.secondary;
  return (
    <View style={styles.batRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.batBody, { borderColor: color }]}>
        <View style={[styles.batFill, { width: `${Math.max(6, Math.min(100, level))}%`, backgroundColor: color }]} />
      </View>
      <View style={[styles.batNub, { backgroundColor: color }]} />
    </View>
  );
}

/** Minimal bar chart. Values null = no data that day (empty slot, not zero). */
export function Bars({
  values,
  labels,
  colorFor,
  height = 96,
  baseline,
  accessibilityLabel,
}: {
  values: (number | null)[];
  labels: string[];
  colorFor: (v: number, i: number) => string;
  height?: number;
  baseline?: number;
  accessibilityLabel: string;
}) {
  const present = values.filter((v): v is number => v !== null);
  const max = Math.max(1, ...present, baseline ?? 0);
  return (
    <View accessible accessibilityLabel={accessibilityLabel}>
      <View style={[styles.bars, { height }]}>
        {baseline !== undefined && <View style={[styles.baseline, { bottom: (baseline / max) * height }]} />}
        {values.map((v, i) => (
          <View key={i} style={styles.barSlot}>
            {v === null ? (
              <View style={styles.barEmpty} />
            ) : (
              <View style={[styles.bar, { height: Math.max(4, (v / max) * height), backgroundColor: colorFor(v, i) }]} />
            )}
          </View>
        ))}
      </View>
      <View style={styles.barLabels}>
        {labels.map((l, i) => (
          <Text key={i} style={styles.barLabel} numberOfLines={1}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function Empty({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <View style={styles.empty}>
      <Icon name={icon} size={36} color={T.text.muted} />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: T.bg.surface,
    borderRadius: T.radius.card,
    borderWidth: 1,
    borderColor: T.bg.border,
    padding: T.space.md,
    marginBottom: T.space.md,
  },
  sectionTitle: { marginTop: T.space.sm, marginBottom: T.space.sm },
  sectionText: { color: T.text.primary, ...T.font.section },
  sectionHint: { color: T.text.muted, ...T.font.caption, marginTop: 2 },

  tile: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: T.bg.surface,
    borderRadius: T.radius.tile,
    borderWidth: 1,
    borderColor: T.bg.border,
    padding: 14,
    minHeight: 108,
  },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tileLabel: { color: T.text.secondary, ...T.font.label, flex: 1 },
  tileValue: { color: T.text.primary, ...T.font.value, marginTop: T.space.sm, fontVariant: ['tabular-nums'] },
  tileUnit: { color: T.text.secondary, fontSize: 14, fontWeight: '600' },
  tileNote: { color: T.text.muted, ...T.font.caption, marginTop: 2 },

  button: {
    minHeight: 52,
    borderRadius: T.radius.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: T.space.sm,
    paddingHorizontal: T.space.md,
    marginTop: T.space.sm,
    overflow: 'hidden',
  },
  buttonPrimary: { backgroundColor: T.action },
  buttonSecondary: { backgroundColor: T.bg.elevated, borderWidth: 1, borderColor: T.bg.border },
  buttonOff: { opacity: 0.5 },
  buttonText: { fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.75 },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: T.bg.surface,
    borderRadius: T.radius.tile,
    borderWidth: 1,
    padding: 14,
    marginBottom: T.space.md,
  },
  bannerBar: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
  bannerTitle: { color: T.text.primary, ...T.font.label },
  bannerText: { color: T.text.secondary, ...T.font.caption, marginTop: 2 },
  bannerAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  bannerActionText: { fontSize: 15, fontWeight: '700' },

  batRow: { flexDirection: 'row', alignItems: 'center' },
  batBody: { width: 22, height: 11, borderWidth: 1.5, borderRadius: 3, padding: 1 },
  batFill: { height: '100%', borderRadius: 1 },
  batNub: { width: 2, height: 5, borderTopRightRadius: 1, borderBottomRightRadius: 1 },

  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  barSlot: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' },
  bar: { width: '70%', borderRadius: 6 },
  barEmpty: { width: '70%', height: 4, borderRadius: 2, backgroundColor: T.bg.elevated },
  baseline: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: T.text.muted, opacity: 0.7 },
  barLabels: { flexDirection: 'row', gap: 6, marginTop: 6 },
  barLabel: { flex: 1, textAlign: 'center', color: T.text.muted, fontSize: 12 },

  empty: { alignItems: 'center', paddingVertical: T.space.xl, paddingHorizontal: T.space.md, gap: T.space.sm },
  emptyTitle: { color: T.text.primary, ...T.font.section, textAlign: 'center' },
  emptyText: { color: T.text.secondary, ...T.font.body, textAlign: 'center' },
});
