import React, { useEffect, useRef, useState } from 'react';
import { AppState, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Brightness from 'expo-brightness';
import { LIGHT_THEME, RADII, SPACING, TYPE_SCALE } from '@kwik/design';
import { KwikButton } from '../src/components/KwikPrimitives.js';
import { PassBrightnessController } from '../src/lib/brightness.js';
import { auth, KWIK_API_BASE } from '../src/lib/firebase.js';

export default function PassScreen() {
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Open online to fetch a short-lived opaque pass.');
  const [boosted, setBoosted] = useState(false);
  const [manualBrightnessTip, setManualBrightnessTip] = useState(false);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);

  const brightnessRef = useRef(
    new PassBrightnessController({
      getBrightness: () => Brightness.getBrightnessAsync(),
      setBrightness: (v) => Brightness.setBrightnessAsync(v),
      restoreSystem: () => Brightness.restoreSystemBrightnessAsync(),
    })
  );

  // E03: Always restore brightness on background, lock, blur, and unmount!
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        void brightnessRef.current.restore();
        setBoosted(false);
      }
    });
    return () => {
      sub.remove();
      void brightnessRef.current.restore();
    };
  }, []);

  async function refreshPass() {
    try {
      const user = auth.currentUser;
      if (!user) {
        setStatus('Sign in first to issue a server-backed pass.');
        return;
      }
      const token = await user.getIdToken();
      const res = await fetch(`${KWIK_API_BASE}/v1/commands/issuePresentation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ operationId: `mob_${Date.now()}`, schemaVersion: 1, deviceId: 'mobile-expo', payload: { mode: 'general' } }),
      });
      const json = (await res.json()) as { ok: boolean; message: string; data?: { qrPayload: string; expiresAtMs: number } };
      if (json.ok && json.data) {
        setQrPayload(json.data.qrPayload);
        setExpiresAtMs(json.data.expiresAtMs);
        setStatus('Review each request · expires automatically');
      } else {
        setStatus(json.message);
      }
    } catch {
      setQrPayload(null);
      setStatus('Offline — use a prepared offline pass or visit the help desk.');
    }
  }

  async function toggleBrightness() {
    if (boosted) {
      await brightnessRef.current.restore();
      setBoosted(false);
      return;
    }
    const res = await brightnessRef.current.boost(0.95);
    setBoosted(res.ok);
    setManualBrightnessTip(res.manualGuidance);
  }

  const expired = expiresAtMs != null && Date.now() >= expiresAtMs;

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.passCard}>
          <View style={styles.passHeader}>
            <Text style={styles.passTitle}>General pass</Text>
            <Text style={styles.passMeta}>Ask before sharing is on</Text>
          </View>
          <View style={styles.qrWell}>
            {qrPayload && !expired ? (
              <Text style={styles.opaqueNote} selectable={false}>
                Opaque token ready (render with vector QR module in dev build):{'\n'}
                {qrPayload.slice(0, 14)}…
              </Text>
            ) : (
              <Text style={styles.emptyQr}>{expired ? 'Pass expired — refresh to continue' : 'No active code'}</Text>
            )}
          </View>
          <Text style={styles.statusText}>{status}</Text>
        </View>

        <KwikButton label={expired || !qrPayload ? 'Refresh pass' : 'Rotate pass now'} onPress={() => void refreshPass()} />
        <KwikButton
          label={boosted ? 'Restore normal brightness' : 'Boost screen brightness for glare'}
          variant="secondary"
          onPress={() => void toggleBrightness()}
        />
        {manualBrightnessTip && (
          <Text style={styles.tip}>Your device blocked automatic brightness control. Raise screen brightness manually while scanning.</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.paper },
  container: { padding: SPACING.gutterPhone, gap: SPACING.s16 },
  passCard: {
    backgroundColor: LIGHT_THEME.surface,
    borderRadius: RADII.pass,
    borderWidth: 1,
    borderColor: LIGHT_THEME.border,
    overflow: 'hidden',
  },
  passHeader: { padding: SPACING.s16, borderBottomWidth: 1, borderBottomColor: LIGHT_THEME.border },
  passTitle: { fontSize: TYPE_SCALE.section, fontWeight: '700', color: LIGHT_THEME.ink },
  passMeta: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkSecondary, marginTop: 2 },
  qrWell: {
    backgroundColor: LIGHT_THEME.qrSurface,
    padding: SPACING.s32,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  opaqueNote: { color: LIGHT_THEME.qrInk, textAlign: 'center', fontSize: TYPE_SCALE.support },
  emptyQr: { color: LIGHT_THEME.inkMuted, textAlign: 'center', fontSize: TYPE_SCALE.body },
  statusText: { padding: SPACING.s16, fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkSecondary },
  tip: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.amber },
});
