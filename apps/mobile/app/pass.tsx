import { useFocusEffect } from 'expo-router';
import { useWindowDimensions } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { request } from '../src/lib/api';
import type { ProfileRecord, InboxItemProjection } from '@kwik/contracts';
import { Approval } from '../src/components/Approval';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Brightness from 'expo-brightness';
import { LIGHT_THEME, RADII, SPACING, TYPE_SCALE } from '@kwik/design';
import { KwikButton } from '../src/components/KwikPrimitives.js';
import { PassBrightnessController } from '../src/lib/brightness.js';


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

  const [now,setNow]=useState(Date.now());
  const [details,setDetails]=useState<{profile:ProfileRecord;item:InboxItemProjection}|null>(null);
  const [feedback,setFeedback]=useState('');
  const width=useWindowDimensions().width;
  const generation=useRef(0);
  const issuing=useRef(false);
  const active=useRef(false);
  const next=useRef(0);

  async function refreshPass() {
    if(!active.current || issuing.current) return;
    issuing.current=true;
    const v=generation.current;
    next.current=Date.now()+15000;
    try {
      const result=await request<{qrPayload:string;expiresAtMs:number;refreshAfterMs:number}>('issuePresentation',{mode:'general'});
      if(v!==generation.current) return;
      if (!result.ok || !result.data) {setStatus(result.message);setQrPayload(null);return;}
      setQrPayload(result.data.qrPayload);
      const ttl=result.data.expiresAtMs-result.serverTimeMs;
      setExpiresAtMs(Date.now()+ttl);
      next.current=Date.now()+Math.max(5000,ttl-15000);
      setStatus('Ask the volunteer to scan once. Review any request here.');
    } catch {if(v===generation.current)setStatus('Connection lost. Reconnect or ask the help desk.');}
    finally {if(v===generation.current)issuing.current=false;}
  }

  useFocusEffect(React.useCallback(()=>{
    let checking=false;
    async function review() {
      if(checking || !active.current) return;
      const v=generation.current;
      checking=true;
      try {
        const inbox=await request<{items:InboxItemProjection[]}>('/v1/inbox');
        const item=inbox.data?.items.find(r=>r.status==='pending' && r.deadlineAtMs>inbox.serverTimeMs);
        const profile=item ? (await request<{profile:ProfileRecord}>('/v1/profile')).data?.profile : null;
        if(v===generation.current) setDetails(item&&profile ? {item,profile} : null);
      } catch {if(v===generation.current)setDetails(null);}
      finally {checking=false;}
    }
    function visibility(visible:boolean) {
      generation.current++;
      active.current=visible;
      issuing.current=false;
      setDetails(null);setQrPayload(null);setNow(Date.now());
      if (visible) {void refreshPass();void review();}
      else {void brightnessRef.current.restore();setBoosted(false);}
    }
    visibility(AppState.currentState==='active');
    const sub=AppState.addEventListener('change',s=>visibility(s==='active'));
    const tick=setInterval(()=>{if(active.current){setNow(Date.now());if(Date.now()>=next.current)void refreshPass();}},1000);
    const check=setInterval(()=>void review(),3000);
    return ()=>{clearInterval(tick);clearInterval(check);sub.remove();visibility(false);};
  },[]));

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

  const expired = expiresAtMs != null && now >= expiresAtMs;

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        {!!feedback && <Text accessibilityLiveRegion="polite">{feedback}</Text>}
        {details && <Approval key={details.item.requestId} {...details} onResult={message=>{setDetails(null);setFeedback(message);}}/>}
        <View style={styles.passCard}>
          <View style={styles.passHeader}>
            <Text style={styles.passTitle}>General pass</Text>
            <Text style={styles.passMeta}>Ask before sharing is on</Text>
          </View>
          <View style={styles.qrWell}>
            {qrPayload && !expired ? (
              <QRCode value={qrPayload} size={Math.min(300,width-104)} quietZone={16} ecl="M" />
            ) : (
              <Text style={styles.emptyQr}>{expired ? 'Pass expired — refresh to continue' : 'No active code'}</Text>
            )}
          </View>
          <Text style={styles.statusText}>{qrPayload && expiresAtMs && !expired ? Math.ceil((expiresAtMs-now)/1000)+'s · ' : ''}{status}</Text>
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
    padding: SPACING.s12,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
  },
  opaqueNote: { color: LIGHT_THEME.qrInk, textAlign: 'center', fontSize: TYPE_SCALE.support },
  emptyQr: { color: LIGHT_THEME.inkMuted, textAlign: 'center', fontSize: TYPE_SCALE.body },
  statusText: { padding: SPACING.s16, fontSize: TYPE_SCALE.support, color: LIGHT_THEME.inkSecondary },
  tip: { fontSize: TYPE_SCALE.support, color: LIGHT_THEME.amber },
});
