import React from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ring, type RingSnapshot } from '../../ble/RingConnection';
import { effortLabel, type DaySummary } from '../../engine/physiology';
import { Banner, BatteryGlyph, Card, Empty, Icon, ScoreRing, SectionTitle, Tile, styles as ui } from '../components';
import { ago, decimal, duration, longDate, signed, stressLabel, thousands } from '../format';
import { ringAlert, ringStatus } from '../ringStatus';
import { T } from '../theme';

const RECOVERY_WORD = { green: 'Bien récupéré', yellow: 'Récupération moyenne', red: 'Besoin de repos' } as const;

export function TodayScreen({
  today,
  ringState,
  loading,
  goToRing,
}: {
  today: DaySummary | null;
  ringState: RingSnapshot;
  loading: boolean;
  goToRing: () => void;
}) {
  const status = ringStatus(ringState);
  const alert = ringAlert(ringState);
  const n = today?.night ?? null;
  const rec = today?.recovery;
  const recColor = rec?.kind === 'score' ? T.recovery[rec.state] : T.text.muted;
  const sleepPct = n?.measured && today ? n.asleepMin / today.baseline.sleepNeedMin : null;

  return (
    <ScrollView
      contentContainerStyle={s.scroll}
      refreshControl={
        <RefreshControl
          refreshing={ringState.syncing}
          onRefresh={() => ring.sync()}
          tintColor={T.text.secondary}
          title="Mise à jour depuis la bague"
          titleColor={T.text.secondary}
        />
      }
    >
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.date}>{longDate()}</Text>
          <Text style={s.hello} accessibilityRole="header">
            Aujourd’hui
          </Text>
        </View>
        <Pressable
          onPress={goToRing}
          accessibilityRole="button"
          accessibilityLabel={`Bague : ${status.text}${ringState.battery !== null ? `, batterie ${ringState.battery} pour cent` : ''}. Ouvrir Ma bague`}
          style={({ pressed }) => [s.chip, pressed && ui.pressed]}
        >
          <View style={[s.dot, { backgroundColor: status.color }]} />
          <Text style={s.chipText}>{status.text}</Text>
          {ringState.battery !== null ? (
            <>
              <BatteryGlyph level={ringState.battery} charging={ringState.charging} />
              <Text style={s.chipText}>{ringState.battery} %</Text>
            </>
          ) : null}
        </Pressable>
      </View>

      {alert ? (
        <Banner
          tone={alert.tone}
          title={alert.title}
          text={alert.text}
          action={alert.goToRing ? { label: 'Ouvrir', onPress: goToRing } : undefined}
        />
      ) : null}

      {ringState.syncing && ringState.syncStep ? <Text style={s.syncStep}>{ringState.syncStep}</Text> : null}

      {!today || (!n && today.steps === 0 && today.effort.score === 0) ? (
        <Card>
          <Empty
            icon="ring"
            title={loading ? 'Chargement…' : 'Pas encore de données'}
            text={
              loading
                ? 'Un instant.'
                : 'Portez la bague aujourd’hui et cette nuit. Demain matin, vous verrez votre récupération et votre sommeil ici.'
            }
          />
        </Card>
      ) : (
        <>
          {/* --- The three dials --- */}
          <Card>
            <View style={s.dials}>
              <Dial
                label="Sommeil"
                color={T.sleep}
                progress={sleepPct}
                value={n?.measured ? duration(n.asleepMin) : '—'}
                caption={sleepPct !== null ? `${Math.round(Math.min(1, sleepPct) * 100)} % du besoin` : 'Non mesuré'}
              />
              <Dial
                label="Récupération"
                color={recColor}
                progress={rec?.kind === 'score' ? rec.score / 100 : null}
                value={rec?.kind === 'score' ? `${rec.score} %` : '—'}
                caption={
                  rec?.kind === 'score'
                    ? RECOVERY_WORD[rec.state]
                    : rec?.kind === 'learning'
                      ? `J’apprends à vous connaître (encore ${rec.nightsLeft} nuit${rec.nightsLeft > 1 ? 's' : ''})`
                      : 'Portez la bague la nuit'
                }
              />
              <Dial
                label="Effort"
                color={T.effort}
                progress={today.effort.score / 21}
                value={decimal(today.effort.score)}
                caption={effortLabel(today.effort.score)}
              />
            </View>
            {today.effort.target !== null ? (
              <Text style={s.target}>
                Effort conseillé aujourd’hui : <Text style={s.targetValue}>{decimal(today.effort.target)}</Text> sur 21
              </Text>
            ) : null}
          </Card>

          {today.advice.length ? (
            <Card>
              <View style={s.adviceHead}>
                <Icon name="info" size={20} color={T.effort} />
                <Text style={s.adviceTitle}>Conseil du jour</Text>
              </View>
              {today.advice.map((a) => (
                <Text key={a} style={s.advice}>
                  {a}
                </Text>
              ))}
            </Card>
          ) : null}

          {rec?.kind === 'score' ? (
            <>
              <SectionTitle hint="Comparé à vos 30 dernières nuits">Ce qui explique votre récupération</SectionTitle>
              <Card>
                {rec.drivers.map((d, i) => (
                  <View key={d.label} style={[s.driver, i > 0 && s.driverBorder]} accessible accessibilityLabel={`${d.label} : ${d.detail}`}>
                    <View style={[s.driverIcon, { backgroundColor: d.effect === 'up' ? T.tint.good : d.effect === 'down' ? T.tint.bad : T.bg.elevated }]}>
                      <Icon
                        name={d.effect === 'up' ? 'up' : d.effect === 'down' ? 'down' : 'minus'}
                        size={16}
                        color={d.effect === 'up' ? T.recovery.green : d.effect === 'down' ? T.recovery.red : T.text.secondary}
                      />
                    </View>
                    <Text style={s.driverLabel}>{d.label}</Text>
                    <Text style={s.driverDetail}>{d.detail}</Text>
                  </View>
                ))}
              </Card>
            </>
          ) : null}

          {n ? (
            <>
              <SectionTitle hint={n.measured ? undefined : 'Estimation : aucune nuit enregistrée par la bague'}>Votre nuit</SectionTitle>
              <View style={s.grid}>
                {n.restingHr !== null && (
                  <Tile
                    icon="heart"
                    color={T.heart}
                    label="Pouls au repos"
                    value={`${n.restingHr}`}
                    unit="bat./min"
                    note={today.baseline.rhr ? `Votre normale : ${Math.round(today.baseline.rhr.mean)}` : undefined}
                  />
                )}
                {n.hrv !== null && (
                  <Tile
                    icon="pulse"
                    color={T.recovery.green}
                    label="Variabilité cardiaque"
                    value={`${n.hrv}`}
                    note={today.baseline.hrv ? `Votre normale : ${Math.round(today.baseline.hrv.mean)}. Plus c’est haut, mieux c’est.` : 'Plus c’est haut, mieux c’est.'}
                  />
                )}
                {n.spo2 !== null && (
                  <Tile icon="drop" color={T.oxygen} label="Oxygène dans le sang" value={`${n.spo2}`} unit="%" note="Normal : 95 à 100 %" />
                )}
                {today.tempDelta !== null ? (
                  <Tile
                    icon="thermo"
                    color={T.temp}
                    label="Température de la peau"
                    value={signed(today.tempDelta)}
                    unit="°C"
                    note="Écart avec votre normale"
                  />
                ) : n.temp !== null ? (
                  <Tile icon="thermo" color={T.temp} label="Température de la peau" value={decimal(n.temp)} unit="°C" note="Votre normale sera connue dans 3 nuits" />
                ) : null}
              </View>
            </>
          ) : null}

          <SectionTitle>Votre journée</SectionTitle>
          <View style={s.grid}>
            <Tile icon="steps" color={T.effort} label="Pas" value={thousands(today.steps)} note={today.distanceKm ? `${decimal(today.distanceKm)} km` : undefined} />
            <Tile icon="bolt" color={T.effort} label="Minutes d’effort" value={`${today.effort.activeMinutes}`} unit="min" note="Cœur nettement accéléré" />
            {today.stressAvg !== null && (
              <Tile icon="gauge" color={T.recovery.yellow} label="Stress" value={stressLabel(today.stressAvg)} note={`${today.stressAvg} sur 100`} />
            )}
          </View>

          <SectionTitle>Ce soir</SectionTitle>
          <Card style={s.tonight}>
            <Icon name="bed" size={26} color={T.sleep} />
            <View style={{ flex: 1 }}>
              <Text style={s.tonightValue}>Dormez {duration(today.sleepNeedMin)}</Text>
              <Text style={s.tonightText}>
                {today.bedtime ? `Pour cela, couchez-vous vers ${today.bedtime}.` : 'Votre heure de coucher idéale sera calculée après quelques nuits.'}
              </Text>
            </View>
          </Card>

          <Text style={s.footer}>Dernière mise à jour : {ago(ringState.lastSyncAt)}. Tirez vers le bas pour actualiser.</Text>
        </>
      )}
    </ScrollView>
  );
}

function Dial({ label, color, progress, value, caption }: { label: string; color: string; progress: number | null; value: string; caption: string }) {
  return (
    <View style={s.dial} accessible accessibilityLabel={`${label} : ${value}. ${caption}`}>
      <ScoreRing progress={progress} color={color} size={96} stroke={9}>
        <Text style={[s.dialValue, { color: progress === null ? T.text.secondary : T.text.primary }]} adjustsFontSizeToFit numberOfLines={1}>
          {value}
        </Text>
      </ScoreRing>
      <Text style={[s.dialLabel, { color }]}>{label}</Text>
      <Text style={s.dialCaption} numberOfLines={3}>
        {caption}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { padding: T.space.md, paddingBottom: T.space.xl },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: T.space.md, gap: T.space.sm },
  date: { color: T.text.secondary, ...T.font.label },
  hello: { color: T.text.primary, ...T.font.hero },
  chip: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: T.bg.surface,
    borderWidth: 1,
    borderColor: T.bg.border,
    paddingHorizontal: 12,
    borderRadius: T.radius.pill,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: T.text.secondary, fontSize: 13, fontWeight: '600' },
  syncStep: { color: T.text.secondary, ...T.font.caption, marginBottom: T.space.sm, textAlign: 'center' },

  dials: { flexDirection: 'row', justifyContent: 'space-between' },
  dial: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  dialValue: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'], maxWidth: 76, textAlign: 'center' },
  dialLabel: { ...T.font.label, marginTop: T.space.sm },
  dialCaption: { color: T.text.secondary, fontSize: 12, lineHeight: 16, textAlign: 'center', marginTop: 2 },
  target: { color: T.text.secondary, ...T.font.caption, textAlign: 'center', marginTop: T.space.md },
  targetValue: { color: T.text.primary, fontWeight: '700' },

  adviceHead: { flexDirection: 'row', alignItems: 'center', gap: T.space.sm, marginBottom: T.space.sm },
  adviceTitle: { color: T.text.primary, ...T.font.section },
  advice: { color: T.text.secondary, ...T.font.body, marginTop: 4 },

  driver: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  driverBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.bg.border },
  driverIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  driverLabel: { color: T.text.primary, ...T.font.label, flex: 1 },
  driverDetail: { color: T.text.secondary, ...T.font.caption, flexShrink: 1, textAlign: 'right', maxWidth: '50%' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: T.space.md },
  tonight: { flexDirection: 'row', alignItems: 'center', gap: T.space.md },
  tonightValue: { color: T.text.primary, ...T.font.section },
  tonightText: { color: T.text.secondary, ...T.font.caption, marginTop: 2 },
  footer: { color: T.text.muted, ...T.font.caption, textAlign: 'center', marginTop: T.space.sm },
});
