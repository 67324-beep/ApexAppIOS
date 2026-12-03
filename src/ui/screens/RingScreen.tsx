import React from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ring, type Availability, type OptionalMetric, type RingSnapshot } from '../../ble/RingConnection';
import type { Profile } from '../../state/useHealth';
import { Banner, BatteryGlyph, Button, Card, Icon, SectionTitle, styles as ui, type IconName } from '../components';
import { ago } from '../format';
import { ringAlert, ringStatus } from '../ringStatus';
import { T } from '../theme';

const METRICS: { key: OptionalMetric | 'hr' | 'steps'; label: string; icon: IconName }[] = [
  { key: 'hr', label: 'Pouls', icon: 'heart' },
  { key: 'steps', label: 'Pas et activité', icon: 'steps' },
  { key: 'sleep', label: 'Sommeil', icon: 'moon' },
  { key: 'hrv', label: 'Variabilité cardiaque', icon: 'pulse' },
  { key: 'spo2', label: 'Oxygène dans le sang', icon: 'drop' },
  { key: 'temperature', label: 'Température de la peau', icon: 'thermo' },
  { key: 'stress', label: 'Stress', icon: 'gauge' },
];

const AVAILABILITY_TEXT: Record<Availability, string> = {
  yes: 'Reçu',
  unknown: 'En attente',
  no: 'Non fourni par votre bague',
};

export function RingScreen({ state, profile, onProfile }: { state: RingSnapshot; profile: Profile; onProfile: (p: Profile) => void }) {
  const status = ringStatus(state);
  const alert = ringAlert(state);
  const paired = state.link !== 'not-paired' && state.ringLabel !== null;

  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <Text style={s.title} accessibilityRole="header">
        Ma bague
      </Text>

      {alert && !alert.goToRing ? <Banner tone={alert.tone} title={alert.title} text={alert.text} /> : null}
      {state.link === 'no-permission' ? (
        <Button title="Ouvrir les Réglages" kind="secondary" onPress={() => Linking.openSettings()} />
      ) : null}

      {!paired ? <Pairing state={state} /> : <Paired state={state} statusText={status.text} statusColor={status.color} />}

      {paired ? (
        <>
          <SectionTitle hint="Ce que votre bague a déjà envoyé à l’app">Mesures</SectionTitle>
          <Card>
            {METRICS.map((m, i) => {
              const a: Availability = m.key === 'hr' || m.key === 'steps' ? (state.lastSyncAt ? 'yes' : 'unknown') : state.available[m.key];
              return (
                <View key={m.key} style={[s.row, i > 0 && s.rowBorder]} accessible accessibilityLabel={`${m.label} : ${AVAILABILITY_TEXT[a]}`}>
                  <Icon name={m.icon} size={20} color={a === 'no' ? T.text.muted : T.text.secondary} />
                  <Text style={[s.rowLabel, a === 'no' && { color: T.text.muted }]}>{m.label}</Text>
                  <Text style={[s.rowValue, { color: a === 'yes' ? T.recovery.green : T.text.muted }]}>{AVAILABILITY_TEXT[a]}</Text>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}

      <SectionTitle hint="Sert à calculer votre effort">Votre âge</SectionTitle>
      <Card style={s.ageCard}>
        <Stepper label="Diminuer l’âge" icon="minus" onPress={() => onProfile({ ...profile, age: Math.max(14, profile.age - 1) })} />
        <Text style={s.age} accessibilityLabel={`${profile.age} ans`}>
          {profile.age} ans
        </Text>
        <Stepper label="Augmenter l’âge" icon="plus" onPress={() => onProfile({ ...profile, age: Math.min(90, profile.age + 1) })} />
      </Card>

      <SectionTitle>Bien porter la bague</SectionTitle>
      <Card>
        {[
          'Portez-la à l’index ou au majeur, bien ajustée : elle ne doit pas tourner.',
          'Gardez-la la nuit : c’est là qu’elle mesure votre récupération.',
          'Rechargez-la tous les 3 à 4 jours, de préférence le matin pendant la douche.',
          'Gardez le téléphone à proximité une fois par jour pour la mise à jour.',
        ].map((tip) => (
          <View key={tip} style={s.tip}>
            <Icon name="check" size={18} color={T.recovery.green} />
            <Text style={s.tipText}>{tip}</Text>
          </View>
        ))}
      </Card>

      {paired ? (
        <Button
          title="Oublier cette bague"
          kind="danger"
          onPress={() =>
            Alert.alert('Oublier cette bague ?', 'Vos données restent sur le téléphone. Vous pourrez associer une bague à nouveau.', [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Oublier', style: 'destructive', onPress: () => ring.forget() },
            ])
          }
        />
      ) : null}
    </ScrollView>
  );
}

function Pairing({ state }: { state: RingSnapshot }) {
  return (
    <>
      <Card>
        <Text style={s.cardTitle}>Associer votre bague</Text>
        {['Sortez la bague du boîtier de charge.', 'Mettez-la au doigt.', 'Posez-la près du téléphone et appuyez sur Rechercher.'].map((step, i) => (
          <View key={step} style={s.step}>
            <View style={s.stepNum}>
              <Text style={s.stepNumText}>{i + 1}</Text>
            </View>
            <Text style={s.stepText}>{step}</Text>
          </View>
        ))}
        <Button
          title={state.scanning ? 'Recherche en cours…' : 'Rechercher ma bague'}
          icon="ring"
          busy={state.scanning}
          onPress={() => ring.startScan()}
          disabled={state.link === 'bluetooth-off'}
        />
      </Card>

      {state.found.length ? (
        <>
          <SectionTitle hint="Choisissez la vôtre">Bagues trouvées</SectionTitle>
          <Card>
            {state.found.map((f, i) => (
              <Pressable
                key={f.id}
                onPress={() => ring.pair(f)}
                accessibilityRole="button"
                accessibilityLabel={`${f.label}, ${f.signal}. Associer`}
                style={({ pressed }) => [s.found, i > 0 && s.rowBorder, pressed && ui.pressed]}
              >
                <Icon name="ring" size={24} color={T.effort} />
                <View style={{ flex: 1 }}>
                  <Text style={s.rowLabel}>{f.label}</Text>
                  <Text style={s.foundSub}>{f.signal.charAt(0).toUpperCase() + f.signal.slice(1)}</Text>
                </View>
                <Text style={s.link}>Associer</Text>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}
    </>
  );
}

function Paired({ state, statusText, statusColor }: { state: RingSnapshot; statusText: string; statusColor: string }) {
  const connected = state.link === 'connected';
  const live = state.live;
  return (
    <>
      <Card>
        <View style={s.ringHead}>
          <Icon name="ring" size={40} color={T.effort} />
          <View style={{ flex: 1 }}>
            <Text style={s.cardTitle}>{state.ringLabel}</Text>
            <View style={s.statusRow}>
              <View style={[s.dot, { backgroundColor: statusColor }]} />
              <Text style={s.statusText}>{statusText}</Text>
              {state.link === 'searching' || state.link === 'connecting' ? <ActivityIndicator size="small" color={T.text.muted} /> : null}
            </View>
          </View>
        </View>

        {state.battery !== null ? (
          <View style={s.battery} accessible accessibilityLabel={`Batterie ${state.battery} pour cent${state.charging ? ', en charge' : ''}`}>
            <BatteryGlyph level={state.battery} charging={state.charging} />
            <Text style={s.batteryText}>
              {state.battery} %{state.charging ? ' · en charge' : ''}
            </Text>
          </View>
        ) : null}

        <Text style={s.small}>
          {state.link === 'searching'
            ? 'La bague se reconnectera toute seule dès qu’elle sera près du téléphone.'
            : `Dernière mise à jour : ${ago(state.lastSyncAt)}`}
        </Text>
        {state.syncing && state.syncStep ? <Text style={s.small}>{state.syncStep}</Text> : null}

        <Button
          title={state.syncing ? 'Mise à jour…' : 'Mettre à jour maintenant'}
          icon="refresh"
          busy={state.syncing}
          disabled={!connected}
          onPress={() => ring.sync()}
          hint="Récupère les dernières mesures de la bague"
        />
      </Card>

      <SectionTitle hint="Restez immobile, la main posée, environ 20 secondes">Mesurer mon pouls</SectionTitle>
      <Card>
        <View style={s.liveRow} accessible accessibilityLiveRegion="polite" accessibilityLabel={liveText(live.state, live.bpm)}>
          <Icon name="heart" size={28} color={T.heart} />
          <Text style={s.liveValue}>{live.bpm ?? '—'}</Text>
          <Text style={s.liveUnit}>bat./min</Text>
        </View>
        <Text style={s.small}>{liveText(live.state, live.bpm)}</Text>
        <Button
          title={live.state === 'measuring' ? 'Mesure en cours…' : 'Lancer la mesure'}
          kind="secondary"
          icon="heart"
          busy={live.state === 'measuring'}
          disabled={!connected || state.syncing || state.charging}
          onPress={() => ring.measureHeartRate()}
        />
        {state.charging ? <Text style={s.small}>Impossible pendant la charge : mettez la bague au doigt.</Text> : null}
      </Card>
    </>
  );
}

function liveText(st: RingSnapshot['live']['state'], bpm: number | null): string {
  switch (st) {
    case 'measuring':
      return 'Mesure en cours, ne bougez pas…';
    case 'done':
      return `Votre pouls : ${bpm} battements par minute.`;
    case 'not-worn':
      return 'La bague ne touche pas bien la peau. Ajustez-la et réessayez.';
    case 'failed':
      return 'La mesure n’a pas abouti. Réessayez en restant immobile.';
    default:
      return 'Le capteur vert de la bague s’allume pendant la mesure.';
  }
}

function Stepper({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [s.stepper, pressed && ui.pressed]}
      hitSlop={6}
    >
      <Icon name={icon} size={22} color={T.text.primary} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  scroll: { padding: T.space.md, paddingBottom: T.space.xl },
  title: { color: T.text.primary, ...T.font.hero, marginBottom: T.space.md },
  cardTitle: { color: T.text.primary, ...T.font.title },
  small: { color: T.text.secondary, ...T.font.caption, marginTop: T.space.sm },

  step: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  stepNum: { width: 28, height: 28, borderRadius: 14, backgroundColor: T.bg.elevated, alignItems: 'center', justifyContent: 'center' },
  stepNumText: { color: T.text.primary, fontWeight: '700' },
  stepText: { color: T.text.secondary, ...T.font.body, flex: 1 },

  found: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
  foundSub: { color: T.text.muted, ...T.font.caption },
  link: { color: T.effort, fontSize: 16, fontWeight: '700' },

  ringHead: { flexDirection: 'row', alignItems: 'center', gap: T.space.md },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: T.text.secondary, ...T.font.label },
  battery: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: T.space.md },
  batteryText: { color: T.text.primary, ...T.font.label },

  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.bg.border },
  rowLabel: { color: T.text.primary, ...T.font.label, flex: 1 },
  rowValue: { ...T.font.caption, textAlign: 'right', flexShrink: 1, maxWidth: '45%' },

  liveRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  liveValue: { color: T.text.primary, fontSize: 44, fontWeight: '800', fontVariant: ['tabular-nums'] },
  liveUnit: { color: T.text.secondary, ...T.font.label },

  ageCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  age: { color: T.text.primary, ...T.font.title, fontVariant: ['tabular-nums'] },
  stepper: { width: 48, height: 48, borderRadius: 24, backgroundColor: T.bg.elevated, alignItems: 'center', justifyContent: 'center' },

  tip: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginVertical: 6 },
  tipText: { color: T.text.secondary, ...T.font.body, flex: 1 },
});
