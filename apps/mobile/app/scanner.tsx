import { useFocusEffect } from 'expo-router';
import { AppState, ScrollView } from 'react-native';
import { randomUUID } from 'expo-crypto';
import NetInfo from '@react-native-community/netinfo';
import { type AssignmentRecord } from '@kwik/contracts';
import { request } from '../src/lib/api';
import { auth } from '../src/lib/firebase';
import { capture, flush, readiness, protectedQueue, type Handshake } from '../src/lib/captures';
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

  const [choices,setChoices]=useState<Handshake[]>([]);
  const [gate,setGate]=useState<Handshake|null>(null);
  const activeGate=useRef<Handshake|null>(null);
  activeGate.current=gate;
  const [alive,setAlive]=useState(false);
  const [summary,setSummary]=useState('Checking this device…');
  const [shiftMsg,setShiftMsg]=useState('Loading approved shifts…');
  const [offline,setOffline]=useState(false);
  const [ready,setReady]=useState(false);
  const [exit,setExit]=useState(false);
  const [busy,setBusy]=useState(false);
  const [unknown,setUnknown]=useState('');
  const locked=useRef(false);
  const uid=auth.currentUser?.uid ?? '';

  async function sync() {
    try {
      await flush(uid);
      const rows=await (await protectedQueue()).listForAccount(uid);
      const selected=activeGate.current;
      if (selected && auth.currentUser?.uid===uid) {
        const {assignment}=selected;
        const pendingCount=rows.filter(row=>row.assignment_id===assignment.assignmentId && row.qr_payload!==null).length;
        const heartbeat=await request<{assignmentStatus:string;policyVersion:number}>('heartbeatDevice',{
          assignmentId:assignment.assignmentId,pendingCount
        },randomUUID(),assignment.deviceId).catch(()=>null);
        if (heartbeat && selected===activeGate.current && (heartbeat.data?.assignmentStatus!=='active' ||
            heartbeat.data.policyVersion!==assignment.policyVersion || heartbeat.serverTimeMs>=assignment.endsAtMs)) {
          activeGate.current=null;
          setGate(null);setReady(false);setOffline(false);setTorch(false);
          setChoices([]);setShiftMsg('Shift changed. Refresh your shifts before scanning again.');
        }
      }
      const counts=new Map<string,number>();
      for (const r of rows) counts.set(r.status,(counts.get(r.status)??0)+1);
      if(auth.currentUser?.uid===uid) setSummary([...counts].map(([s,n])=>n+' '+s.replaceAll('_',' ')).join(' · ') || 'No saved scans on this phone.');
    } catch {setSummary('Protected queue unavailable. Online scans only.');}
  }
  async function load() {
    try {
      const r=await request<{assignments:AssignmentRecord[]}>('/v1/workspace');
      const localMs=Date.now(),monotonic=performance.now();
      const list=(r.data?.assignments??[]).filter(a=>a.status==='active' && a.operatorUid===uid && a.endsAtMs>r.serverTimeMs);
      setChoices(list.flatMap(assignment=>assignment.sessionIds.map(sessionId=>({assignment,sessionId,localMs,monotonic,serverMs:r.serverTimeMs}))));
      setShiftMsg(r.ok ? list.length ? 'Select a gate and session' : 'No approved shifts. Ask your event lead for an invitation.' : r.message);
    } catch {setShiftMsg('Connect to check your authorised shifts.');}
  }
  useFocusEffect(React.useCallback(()=>{
    setAlive(AppState.currentState==='active');
    void load();void sync();
    const listener=AppState.addEventListener('change',s=>{setAlive(s==='active');if(s!=='active')setTorch(false);else void sync();});
    const unsubscribe=NetInfo.addEventListener(state=>{if(state.isInternetReachable===true)void sync();});
    const timer=setInterval(()=>{if(AppState.currentState==='active')void sync();},20000);
    return ()=>{clearInterval(timer);unsubscribe();listener.remove();setAlive(false);setTorch(false);};
  },[uid]));
  function reset() {
    locked.current=false;
    setOutcomeCode(null);setUnknown('');
    debounceRef.current.rearm(true);
    setBannerMsg('Centre one kwik pass in the frame.');
  }
  async function lookup() {
    setBusy(true);
    try {
      const r=await request('/v1/attempts/'+unknown);
      if(r.data) {setOutcomeCode(r.code);setBannerMsg(r.message);setUnknown('');}
      else setBannerMsg('No result yet. Check again or refer to the lead.');
    } catch {setBannerMsg('Still waiting for a connection.');}
    finally {setBusy(false);}
  }

  async function onBarcodeScanned(data: string) {
    if (!gate || activeGate.current!==gate || locked.current || !alive || auth.currentUser?.uid!==uid) return;
    const ev = debounceRef.current.evaluateFrame([data], Date.now());
    if (ev.action === 'ignore') return;
    locked.current=true;
    if (ev.action === 'multi_code_warning' || ev.action === 'reject_invalid') {
      setOutcomeCode(OUTCOME_CODES.INVALID_CODE);
      setBannerMsg(ev.reason ?? 'This code cannot be used here.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    const id=randomUUID();
    setBusy(true);
    setOutcomeCode(OUTCOME_CODES.OUTCOME_UNKNOWN);
    setBannerMsg(offline?'Saving securely…':'Checking with the gate…');
    const a=gate.assignment;
    try {
      if(offline) {
        if(!ready||exit) throw new Error();
        const saved=await capture(gate,data,id);
        setOutcomeCode(saved.code);setBannerMsg(saved.message);
      } else {
        const r=await request<{matchingPhrase?:string;receiptSuffix?:string}>('submitScan',{
          assignmentId:a.assignmentId,sessionId:gate.sessionId,gateId:a.gateId,qrPayload:data,action:exit?'exit':'entry'
        },id,a.deviceId);
        setOutcomeCode(r.code);setBannerMsg([r.message,r.data?.matchingPhrase,r.data?.receiptSuffix].filter(Boolean).join(' · '));
        void Haptics.notificationAsync(r.code===OUTCOME_CODES.CHECKED_IN?Haptics.NotificationFeedbackType.Success:Haptics.NotificationFeedbackType.Warning).catch(()=>{});
      }
    } catch {
      if(offline) {setReady(false);setOutcomeCode(OUTCOME_CODES.STORAGE_UNAVAILABLE);setBannerMsg('Capture could not be confirmed. Stop and repeat gate readiness online.');}
      else {setUnknown(id);setBannerMsg('Connection interrupted. Look up the original scan before proceeding.');}
    } finally {setBusy(false);}
  }

  if (!gate) return <SafeAreaView style={styles.root}><ScrollView contentContainerStyle={styles.deniedBox}>
    <Text style={styles.deniedTitle}>{shiftMsg}</Text>
    {choices.map(h=><KwikButton key={h.assignment.assignmentId+h.sessionId} label={h.assignment.eventTitle+' · '+h.assignment.gateLabel+' · '+h.sessionId}
      disabled={busy} onPress={async()=>{
        setBusy(true);setReady(false);setExit(false);setOffline(false);reset();
        try {await readiness(h);setReady(true);} catch {setReady(false);}
        finally {setGate(h);setBusy(false);}
      }}/>)}
    <KwikButton disabled={busy} label="Refresh shifts" variant="secondary" onPress={()=>void load()}/>
    <Text style={styles.copy}>{summary}</Text>
    <KwikButton label="Sync this account" variant="secondary" onPress={()=>void sync()}/>
  </ScrollView></SafeAreaView>;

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

  const hint = outcomeCode ? getScannerPresentationHint(outcomeCode,gate.assignment.offlineMode) : null;

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.contextStrip}>
        <Text style={styles.contextTitle}>{gate.assignment.eventTitle} · {gate.sessionId}</Text>
        <Text style={styles.contextMeta}>{gate.assignment.gateLabel} · {exit?'Exit':'Entry'} · {offline?'Offline · '+gate.assignment.offlineMode:ready?'Online · protected storage ready':'Online only'}</Text>
      </View>

      <View style={styles.cameraWrap}>
        {alive && <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={outcomeCode ? undefined : (e) => void onBarcodeScanned(e.data)}
          onMountError={()=>{setOutcomeCode(OUTCOME_CODES.INVALID_CODE);setBannerMsg('Camera unavailable. Send attendees to the staffed desk.');}}
        />}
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
            {!!unknown && <KwikButton label="Check original scan" disabled={busy} onPress={()=>void lookup()}/>}
            <KwikButton label="Scan next" disabled={busy||!!unknown||(offline&&!ready)} onPress={reset}/>
          </View>
        ) : (
          <Text style={styles.copy}>{bannerMsg}</Text>
        )}

        {!hint && <View style={{flexDirection:'row',gap:8}}>
          <KwikButton style={{flex:1}} label={exit?'Set entry':'Set exit'} disabled={offline||busy} onPress={()=>setExit(!exit)}/>
          <KwikButton style={{flex:1}} label={offline?'Go online':'Use offline'} disabled={!ready||exit||busy} onPress={()=>setOffline(!offline)}/>
        </View>}
        <KwikButton label="Shifts and sync" variant="secondary" disabled={busy||!!unknown} onPress={()=>{setGate(null);setTorch(false);void load();void sync();}}/>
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
