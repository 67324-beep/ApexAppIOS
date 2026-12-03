import React, { useEffect, useState } from 'react';
import { Platform, Pressable, SafeAreaView, StatusBar as RNStatusBar, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { ring } from './src/ble/RingConnection';
import { useHealth, useProfile } from './src/state/useHealth';
import { useRing } from './src/state/useRing';
import { Icon, type IconName } from './src/ui/components';
import { RingScreen } from './src/ui/screens/RingScreen';
import { SleepScreen } from './src/ui/screens/SleepScreen';
import { TodayScreen } from './src/ui/screens/TodayScreen';
import { TrendsScreen } from './src/ui/screens/TrendsScreen';
import { T } from './src/ui/theme';

type Tab = 'today' | 'sleep' | 'trends' | 'ring';

const TABS: { key: Tab; label: string; icon: IconName }[] = [
  { key: 'today', label: 'Aujourd’hui', icon: 'sun' },
  { key: 'sleep', label: 'Sommeil', icon: 'moon' },
  { key: 'trends', label: 'Tendances', icon: 'trend' },
  { key: 'ring', label: 'Ma bague', icon: 'ring' },
];

export default function App() {
  const ringState = useRing();
  const [profile, setProfile] = useProfile();
  const { days, today, loading } = useHealth(ringState.dataVersion, profile.age);
  const [tab, setTab] = useState<Tab>('today');

  useEffect(() => {
    ring.start().catch(() => {});
    return () => {
      ring.stop().catch(() => {});
    };
  }, []);

  // First launch without a ring: go straight to pairing.
  useEffect(() => {
    if (ringState.link === 'not-paired' && !loading && !today?.night) setTab('ring');
  }, [ringState.link, loading, today]);

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.content}>
        {tab === 'today' && <TodayScreen today={today} ringState={ringState} loading={loading} goToRing={() => setTab('ring')} />}
        {tab === 'sleep' && <SleepScreen days={days} />}
        {tab === 'trends' && <TrendsScreen days={days} />}
        {tab === 'ring' && <RingScreen state={ringState} profile={profile} onProfile={setProfile} />}
      </View>

      <View style={styles.tabBar} accessibilityRole="tablist">
        {TABS.map((t) => {
          const active = t.key === tab;
          const color = active ? T.text.primary : T.text.muted;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityLabel={t.label}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}
            >
              <View style={[styles.tabIcon, active && styles.tabIconActive]}>
                <Icon name={t.icon} size={22} color={color} />
              </View>
              <Text style={[styles.tabLabel, { color }]} numberOfLines={1}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: T.bg.canvas,
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight : 0,
  },
  content: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: T.bg.border,
    backgroundColor: T.bg.canvas,
    paddingTop: 6,
    paddingBottom: Platform.OS === 'android' ? 8 : 2,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 56, gap: 2 },
  tabIcon: { width: 52, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tabIconActive: { backgroundColor: T.bg.elevated },
  tabLabel: { fontSize: 12, fontWeight: '600' },
});
