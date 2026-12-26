import React, { useRef, useState } from 'react';
import { Linking, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { getScannerPresentationHint, OUTCOME_CODES, type OutcomeCode } from '@kwik/contracts';
import { ScannerDebounceController } from '@kwik/domain';
import { LIGHT_THEME, RADII, SPACING, TYPE_SCALE } from '@kwik/design';
import { KwikButton, StatusIcon } from '../src/components/KwikPrimitives.js';

export default function ScannerScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [outcomeCode, setOutcomeCode] = useState<OutcomeCode | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string>('Centre one kwik pass in the frame.');
  const debounceRef = useRef(new ScannerDebounceController());

  async function onBarcodeScanned(data: string) {
    const ev = debounceRef.current.evaluateFrame([data], Date.now());
    if (ev.action === 'ignore') return;
    if (ev.action === 'multi_code_warning' || ev.action === 'reject_invalid') {
      setOutcomeCode(OUTCOME_CODES.INVALID_CODE);
      setBannerMsg(ev.reason ?? 'This code cannot be used here.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    // Never confirm offline/locally without durable SQLCipher write or server response!
    setOutcomeCode(OUTCOME_CODES.OUTCOME_UNKNOWN);
    setBannerMsg('Checking pass with kwik server…');
  }

  // E06: Camera permission denied fallback without permission loops
  if (!permission) {
    return (
      <SafeAreaView style={styles.root}>
        <Text style={styles.copy}>Checking camera permission…</Text>
      </SafeAreaView>
    );
  }
  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.root}>
        <View style={styles.deniedBox}>
          <Text style={styles.deniedTitle}>Camera needed for gate scanning</Text>
          <Text style={styles.copy}>
            kwik uses the rear camera only while this screen is open. You can still send attendees to the staffed help desk.
          </Text>
          {permission.canAskAgain ? (
            <KwikButton label="Allow camera" onPress={() => void requestPermission()} />
          ) : (
            <KwikButton label="Open phone settings" onPress={() => void Linking.openSettings()} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const hint = outcomeCode ? getScannerPresentationHint(outcomeCode) : null;

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.contextStrip}>
        <Text style={styles.contextTitle}>Git to Cloud · Morning workshop</Text>
        <Text style={styles.contextMeta}>West Hall door · Entry mode</Text>
      </View>

      <View style={styles.cameraWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={outcomeCode ? undefined : (e) => void onBarcodeScanned(e.data)}
        />
        <View style={styles.frame} accessibilityLabel="Align one kwik QR pass inside the square" />
      </View>

      <View style={styles.bottomPanel}>
        {hint ? (
          <View style={styles.outcomeCard} accessibilityLiveRegion="assertive">
            <View style={styles.outcomeRow}>
              <StatusIcon kind={hint.icon} color={hint.tone === 'success' ? LIGHT_THEME.action : hint.tone === 'blocked' ? LIGHT_THEME.red : LIGHT_THEME.amber} />
              <Text style={styles.outcomeHeading}>{hint.heading}</Text>
            </View>
            <Text style={styles.outcomeBody}>{bannerMsg}</Text>
            <KwikButton
              label="Scan next"
              onPress={() => {
                debounceRef.current.rearm(true);
                setOutcomeCode(null);
                setBannerMsg('Centre one kwik pass in the frame.');
              }}
            />
          </View>
        ) : (
          <Text style={styles.copy}>{bannerMsg}</Text>
        )}

        <KwikButton label={torch ? 'Turn flashlight off' : 'Turn flashlight on'} variant="secondary" onPress={() => setTorch((t) => !t)} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.scannerBg },
  contextStrip: { padding: SPACING.s16, backgroundColor: '#141B18', borderBottomWidth: 1, borderBottomColor: '#2A3631' },
  contextTitle: { color: LIGHT_THEME.scannerInk, fontSize: TYPE_SCALE.body, fontWeight: '700' },
  contextMeta: { color: LIGHT_THEME.scannerMuted, fontSize: TYPE_SCALE.support },
  cameraWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 240, height: 240, borderWidth: 2, borderColor: LIGHT_THEME.scannerInk, borderRadius: RADII.pass },
  bottomPanel: { padding: SPACING.s16, gap: SPACING.s12, backgroundColor: '#141B18' },
  outcomeCard: { backgroundColor: LIGHT_THEME.surface, borderRadius: RADII.control, padding: SPACING.s16, gap: SPACING.s8 },
  outcomeRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.s8 },
  outcomeHeading: { fontSize: TYPE_SCALE.body, fontWeight: '700', color: LIGHT_THEME.ink },
  outcomeBody: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkSecondary },
  copy: { color: LIGHT_THEME.scannerInk, fontSize: TYPE_SCALE.support, lineHeight: 20 },
  deniedBox: { padding: SPACING.gutterPhone, gap: SPACING.s16, marginTop: SPACING.s32 },
  deniedTitle: { color: LIGHT_THEME.scannerInk, fontSize: TYPE_SCALE.section, fontWeight: '700' },
});
