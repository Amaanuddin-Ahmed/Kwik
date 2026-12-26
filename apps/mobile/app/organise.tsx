import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text } from 'react-native';
import { LIGHT_THEME, SPACING, TYPE_SCALE } from '@kwik/design';

export default function OrganiseScreen() {
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Organise workspace</Text>
        <Text style={styles.body}>
          Create events, invite volunteers, run Gate readiness, inspect the sync centre, and connect Google Sheets through the authenticated kwik API.
        </Text>
        <Text style={styles.note}>
          Note: Full interactive organiser console and Google connection flow are verified in the responsive web companion (`apps/web`) while Android/iOS development builds are configured for physical device verification.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.paper },
  container: { padding: SPACING.gutterPhone, gap: SPACING.s16 },
  title: { fontSize: TYPE_SCALE.section, fontWeight: '700', color: LIGHT_THEME.ink },
  body: { fontSize: TYPE_SCALE.body, color: LIGHT_THEME.inkSecondary, lineHeight: 24 },
  note: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.amber, lineHeight: 20 },
});
