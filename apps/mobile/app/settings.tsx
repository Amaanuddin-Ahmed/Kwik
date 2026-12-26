import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LIGHT_THEME, SPACING, TYPE_SCALE } from '@kwik/design';

const GROUPS = [
  'Profile & academic details (MGIT / other colleges)',
  'My clubs (Following, Applications, Roles)',
  'Professional links (private by default)',
  'Sharing defaults',
  'Prepared approvals',
  'Security & login email (verified once)',
  'Devices & sessions',
  'Notifications',
  'Accessibility',
  'My data',
  'Help & recovery',
  'Switch account (isolated encrypted queue)',
  'Sign out',
  'Delete account (dependency check)',
];

export default function SettingsScreen() {
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Settings and account control</Text>
        {GROUPS.map((g) => (
          <View key={g} style={styles.row}>
            <Text style={styles.rowText}>{g}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.paper },
  container: { padding: SPACING.gutterPhone },
  title: { fontSize: TYPE_SCALE.section, fontWeight: '700', color: LIGHT_THEME.ink, marginBottom: SPACING.s16 },
  row: { paddingVertical: SPACING.s16, borderBottomWidth: 1, borderBottomColor: LIGHT_THEME.border },
  rowText: { fontSize: TYPE_SCALE.body, color: LIGHT_THEME.ink },
});
