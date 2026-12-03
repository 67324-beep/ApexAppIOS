import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { SleepStage } from '../../ble/protocol';
import type { DaySummary, NightSummary } from '../../engine/physiology';
import { Bars, Card, Empty, SectionTitle, Tile } from '../components';
import { clock, duration, shortDay } from '../format';
import { T } from '../theme';

const STAGE_INFO: { key: SleepStage; label: string; help: string }[] = [
  { key: 'awake', label: 'Éveillé', help: 'Courts réveils, normaux en petit nombre' },
  { key: 'rem', label: 'Rêves', help: 'Mémoire et émotions' },
  { key: 'light', label: 'Léger', help: 'La majorité de la nuit' },
  { key: 'deep', label: 'Profond', help: 'Récupération physique' },
];

export function SleepScreen({ days }: { days: DaySummary[] }) {
  const today = days[days.length - 1];
  const night = [...days].reverse().find((d) => d.night?.measured)?.night ?? null;
  const week = days.slice(-7);

  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <Text style={s.title} accessibilityRole="header">
        Sommeil
      </Text>

      {!night ? (
        <Card>
          <Empty
            icon="moon"
            title="Aucune nuit enregistrée"
            text="Gardez la bague au doigt pour dormir. Le matin, ouvrez l’app : votre nuit apparaîtra ici."
          />
        </Card>
      ) : (
        <>
          <Card>
            <Text style={s.caption}>
              {night.day === today?.day ? 'Cette nuit' : 'Dernière nuit enregistrée'} · {clock(night.start)} → {clock(night.end)}
            </Text>
            <Text style={s.hero} accessibilityLabel={`Temps de sommeil : ${duration(night.asleepMin)}`}>
              {duration(night.asleepMin)}
            </Text>
            {today ? (
              <Text style={s.caption}>
                Votre besoin : {duration(today.baseline.sleepNeedMin)}
                {night.efficiencyPct !== null ? ` · Sommeil réparateur ${night.efficiencyPct} % du temps au lit` : ''}
              </Text>
            ) : null}
            <Hypnogram night={night} />
          </Card>

          <View style={s.grid}>
            {STAGE_INFO.map(({ key, label, help }) => {
              const min = key === 'awake' ? night.awakeMin : key === 'rem' ? night.remMin : key === 'light' ? night.lightMin : night.deepMin;
              if (key === 'rem' && min === 0) return null; // some firmwares do not report dream sleep
              return <Tile key={key} icon="moon" color={T.stage[key]} label={label} value={duration(min)} note={help} />;
            })}
          </View>
        </>
      )}

      {week.some((d) => d.night?.measured) ? (
        <>
          <SectionTitle hint="La ligne indique votre besoin de sommeil">Vos 7 dernières nuits</SectionTitle>
          <Card>
            <Bars
              values={week.map((d) => (d.night?.measured ? Math.round((d.night.asleepMin / 60) * 10) / 10 : null))}
              labels={week.map((d) => shortDay(d.day))}
              baseline={(today?.baseline.sleepNeedMin ?? 450) / 60}
              colorFor={(v) => (v * 60 >= (today?.baseline.sleepNeedMin ?? 450) - 30 ? T.sleep : T.stage.deep)}
              accessibilityLabel={`Heures de sommeil sur 7 nuits : ${week
                .map((d) => (d.night?.measured ? duration(d.night.asleepMin) : 'pas de données'))
                .join(', ')}`}
            />
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

/** Timeline of the night: one lane per stage, deep at the bottom. */
function Hypnogram({ night }: { night: NightSummary }) {
  const total = night.end - night.start;
  if (total <= 0 || !night.segments.length) return null;
  const lanes: SleepStage[] = ['awake', 'rem', 'light', 'deep'];
  return (
    <View style={s.hypno} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {lanes.map((lane) => (
        <View key={lane} style={s.lane}>
          {night.segments
            .filter((seg) => seg.stage === lane)
            .map((seg) => (
              <View
                key={seg.start}
                style={[
                  s.block,
                  {
                    left: `${((seg.start - night.start) / total) * 100}%`,
                    width: `${Math.max(0.6, ((seg.minutes * 60_000) / total) * 100)}%`,
                    backgroundColor: T.stage[lane],
                  },
                ]}
              />
            ))}
        </View>
      ))}
      <View style={s.legend}>
        {lanes.map((lane) => (
          <View key={lane} style={s.legendItem}>
            <View style={[s.legendDot, { backgroundColor: T.stage[lane] }]} />
            <Text style={s.legendText}>{STAGE_INFO.find((x) => x.key === lane)?.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { padding: T.space.md, paddingBottom: T.space.xl },
  title: { color: T.text.primary, ...T.font.hero, marginBottom: T.space.md },
  caption: { color: T.text.secondary, ...T.font.caption },
  hero: { color: T.text.primary, fontSize: 44, lineHeight: 52, fontWeight: '800', marginVertical: 4, fontVariant: ['tabular-nums'] },
  hypno: { marginTop: T.space.md },
  lane: { height: 22, marginBottom: 4, backgroundColor: T.bg.elevated, borderRadius: 6, overflow: 'hidden' },
  block: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: T.space.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { color: T.text.secondary, fontSize: 13 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: T.space.md },
});
