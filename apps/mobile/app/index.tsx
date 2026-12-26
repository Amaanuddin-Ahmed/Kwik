import { WebLink } from '../src/components/WebLink';
import React, { useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LIGHT_THEME, RADII, SPACING, TYPE_SCALE } from '@kwik/design';
import { KwikButton, KwikLogoMark, NonProdBanner } from '../src/components/KwikPrimitives.js';
import { KWIK_IS_NON_PROD } from '../src/lib/firebase.js';

export default function HomeScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<'attend' | 'organise'>('attend');

  return (
    <SafeAreaView style={styles.root}>
      {KWIK_IS_NON_PROD && <NonProdBanner />}
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.header}>
          <View style={styles.brand}>
            <KwikLogoMark size={30} />
            <Text style={styles.wordmark}>kwik</Text>
          </View>
          <KwikButton label="Settings" variant="secondary" onPress={() => router.push('/settings')} style={styles.smallBtn} />
        </View>

        <Text style={styles.heading}>One pass. Quick entry. Your choice.</Text>
        <Text style={styles.sub}>
          Reuse your details across campuses and approve exactly what each club receives.
        </Text>

        <View style={styles.modeRow} accessibilityRole="tablist">
          <KwikButton
            label="Attend"
            variant={mode === 'attend' ? 'primary' : 'secondary'}
            onPress={() => setMode('attend')}
            style={{ flex: 1 }}
          />
          <KwikButton
            label="Organise"
            variant={mode === 'organise' ? 'primary' : 'secondary'}
            onPress={() => setMode('organise')}
            style={{ flex: 1 }}
          />
        </View>

        {mode === 'attend' ? (
          <View style={styles.section}>
            <KwikButton label="Show my pass" onPress={() => router.push('/pass')} />
            <View style={styles.rowCard}>
              <Text style={styles.rowTitle}>Next event</Text>
              <Text style={styles.rowBody}>Git to Cloud · Meridian College</Text>
              <Text style={styles.rowMeta}>Open now · West Hall door and East door</Text>
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <KwikButton label="Open gate scanner" onPress={() => router.push('/scanner')} />
            <KwikButton label="Manage events and sync centre" variant="secondary" onPress={() => router.push('/organise')} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.paper },
  container: { padding: SPACING.gutterPhone, gap: SPACING.s24 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: SPACING.s8 },
  wordmark: { fontSize: 22, fontWeight: '700', color: LIGHT_THEME.ink },
  smallBtn: { paddingHorizontal: SPACING.s12 },
  heading: { fontSize: TYPE_SCALE.heading, fontWeight: '700', color: LIGHT_THEME.ink, lineHeight: 36 },
  sub: { fontSize: TYPE_SCALE.body, color: LIGHT_THEME.inkSecondary, lineHeight: 24 },
  modeRow: { flexDirection: 'row', gap: SPACING.s12 },
  section: { gap: SPACING.s12 },
  rowCard: {
    backgroundColor: LIGHT_THEME.surface,
    borderWidth: 1,
    borderColor: LIGHT_THEME.border,
    borderRadius: RADII.pass,
    padding: SPACING.s16,
    gap: 4,
  },
  rowTitle: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkMuted, fontWeight: '600' },
  rowBody: { fontSize: TYPE_SCALE.body, color: LIGHT_THEME.ink, fontWeight: '600' },
  rowMeta: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkSecondary },
});
