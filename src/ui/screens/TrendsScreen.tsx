import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import type { DaySummary } from '../../engine/physiology';
import { Bars, Card, Empty, SectionTitle } from '../components';
import { decimal, shortDay, signed, thousands } from '../format';
import { T } from '../theme';

type Series = {
  title: string;
  hint: string;
  values: (number | null)[];
  color: (v: number) => string;
  format: (v: number) => string;
  /** Shift so negative deviations still draw (temperature). */
  offset?: number;
};

export function TrendsScreen({ days }: { days: DaySummary[] }) {
  const labels = days.map((d, i) => (i % 2 === days.length % 2 ? '' : shortDay(d.day)));
  const series: Series[] = [
    {
      title: 'Récupération',
      hint: 'Vert : en forme · Jaune : moyen · Rouge : repos conseillé',
      values: days.map((d) => (d.recovery.kind === 'score' ? d.recovery.score : null)),
      color: (v) => (v >= 67 ? T.recovery.green : v >= 34 ? T.recovery.yellow : T.recovery.red),
      format: (v) => `${Math.round(v)} %`,
    },
    {
      title: 'Pouls au repos',
      hint: 'Plus bas = cœur reposé',
      values: days.map((d) => d.night?.restingHr ?? null),
      color: () => T.heart,
      format: (v) => `${Math.round(v)} bat./min`,
    },
    {
      title: 'Variabilité cardiaque',
      hint: 'Plus haut = meilleure récupération',
      values: days.map((d) => d.night?.hrv ?? null),
      color: () => T.recovery.green,
      format: (v) => `${Math.round(v)}`,
    },
    {
      title: 'Température de la peau la nuit',
      hint: 'Écart avec votre normale. Une hausse nette peut annoncer fatigue ou rhume.',
      values: days.map((d) => d.tempDelta),
      color: (v) => (Math.abs(v - 1.5) >= 0.5 ? T.temp : T.tempSoft),
      format: (v) => `${signed(v)} °C`,
      offset: 1.5,
    },
    {
      title: 'Effort',
      hint: 'Sur une échelle de 0 à 21',
      values: days.map((d) => (d.effort.score > 0 ? d.effort.score : null)),
      color: () => T.effort,
      format: (v) => decimal(v),
    },
    {
      title: 'Pas',
      hint: 'Par jour',
      values: days.map((d) => (d.steps > 0 ? d.steps : null)),
      color: () => T.effort,
      format: (v) => thousands(v),
    },
  ];

  const shown = series.filter((x) => x.values.filter((v) => v !== null).length >= 2);

  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <Text style={s.title} accessibilityRole="header">
        Tendances
      </Text>
      <Text style={s.sub}>Vos 14 derniers jours</Text>

      {!shown.length ? (
        <Card>
          <Empty icon="trend" title="Revenez dans quelques jours" text="Les tendances apparaissent après 2 jours de port de la bague." />
        </Card>
      ) : (
        shown.map((x) => {
          const present = x.values.filter((v): v is number => v !== null);
          const avg = present.reduce((a, b) => a + b, 0) / present.length;
          const off = x.offset ?? 0;
          return (
            <React.Fragment key={x.title}>
              <SectionTitle hint={x.hint}>{x.title}</SectionTitle>
              <Card>
                <Text style={s.avg}>
                  Moyenne : <Text style={s.avgValue}>{x.format(avg)}</Text>
                </Text>
                <Bars
                  values={x.values.map((v) => (v === null ? null : Math.max(0.05, v + off)))}
                  labels={labels}
                  baseline={off || undefined}
                  colorFor={(v) => x.color(v)}
                  accessibilityLabel={`${x.title}, moyenne ${x.format(avg)}. Dernière valeur : ${
                    present.length ? x.format(present[present.length - 1]) : 'aucune'
                  }`}
                />
              </Card>
            </React.Fragment>
          );
        })
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  scroll: { padding: T.space.md, paddingBottom: T.space.xl },
  title: { color: T.text.primary, ...T.font.hero },
  sub: { color: T.text.secondary, ...T.font.label, marginBottom: T.space.md },
  avg: { color: T.text.secondary, ...T.font.caption, marginBottom: T.space.sm },
  avgValue: { color: T.text.primary, fontWeight: '700' },
});
