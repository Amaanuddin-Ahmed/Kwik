import React, { useEffect, useState, useRef } from 'react';
import { AppState, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { LIGHT_THEME } from '@kwik/design';
import type { ProfileRecord } from '@kwik/contracts';
import { auth, KWIK_IS_NON_PROD } from '../lib/firebase';
import { request, setSession } from '../lib/api';
import { KwikButton, KwikLogoMark, NonProdBanner } from './KwikPrimitives';

export function AccountGate({children}:{children: React.ReactNode}) {
  const [phase,setPhase] = useState<'loading'|'login'|'verify'|'profile'|'ready'|'retry'>('loading');
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [name,setName] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const [signup,setSignup] = useState(false);
  const generation = useRef(0);
  const firstSend = useRef(false);

  async function send(user:User) {
    const reserved = await request('reserveVerificationSend',{});
    if (!reserved.ok) return setNotice(reserved.message);
    if (auth.currentUser!==user) return;
    await sendEmailVerification(user);
    setNotice(auth.emulatorConfig ? 'Local emulator link requested. No email was sent.' : 'Request accepted. Check your inbox and spam folder.');
  }

  async function refresh(user:User) {
    const version = ++generation.current;
    const current = ()=>generation.current===version && auth.currentUser===user;
    setBusy(true);
    try {
      await user.reload();
      await user.getIdToken(true);
      if (!current()) return;
      const boot = await request<{sessionId:string;account:{emailVerified:boolean}}>('bootstrapAccount',{deviceLabel:'kwik mobile',isEphemeral:true});
      if (!current()) return;
      if (!boot.ok || !boot.data) {setNotice(boot.message);setPhase('retry');return;}
      setSession(user.uid,boot.data.sessionId);
      if (!user.emailVerified || !boot.data.account.emailVerified) {
        setPhase('verify');
        setNotice('Open the link for this account and check again.');
        if (firstSend.current) {
          firstSend.current=false;
          try {await send(user);} catch {setNotice('Could not request a link. Reconnect and retry.');}
        }
        return;
      }
      const profile = await request<{profile:ProfileRecord|null}>('/v1/profile');
      if (!current()) return;
      if (!profile.ok || !profile.data) throw new Error();
      setNotice('');
      setPhase(profile.data.profile ? 'ready' : 'profile');
    } catch {if (current()) {setNotice('Unable to confirm your account. Check your connection.');setPhase('retry');}}
    finally {if(current()) setBusy(false);}
  }

  useEffect(()=>onAuthStateChanged(auth,user=>{
    generation.current++;
    setSession('','');
    setName('');setEmail('');setPassword('');setNotice('');setSignup(false);
    if (!user) {firstSend.current=false;setBusy(false);setPhase('login');return;}
    setPhase('loading');
    void refresh(user);
  }),[]);
  useEffect(()=>{
    const sub = AppState.addEventListener('change',state=>{
      if(state==='active' && phase==='verify' && auth.currentUser && !busy) void refresh(auth.currentUser);
    });
    return ()=>sub.remove();
  },[phase,busy]);

  async function act(work:()=>Promise<void>) {
    if(busy) return;
    setBusy(true);setNotice('');
    try {await work();} catch {setNotice('Could not complete this request. Check your details and connection.');}
    finally {setBusy(false);}
  }
  if (phase==='ready' && auth.currentUser) return <React.Fragment key={auth.currentUser.uid}>{children}</React.Fragment>;
  return <SafeAreaView style={{flex:1,backgroundColor:LIGHT_THEME.paper}}>
    {KWIK_IS_NON_PROD && <NonProdBanner/>}
    <ScrollView contentContainerStyle={{padding:24,gap:16}} keyboardShouldPersistTaps="handled">
      <View style={{flexDirection:'row',alignItems:'center',gap:8}}><KwikLogoMark size={44}/><Text style={styles.title}>kwik</Text></View>
      <Text accessibilityRole="header" style={styles.title}>{phase==='login' ? signup ? 'Create account' : 'Welcome back' : phase==='verify' ? 'Verify your email' : phase==='profile' ? 'Create your pass' : phase==='retry' ? 'Account unavailable' : 'Checking account…'}</Text>
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {phase==='login' && <>
        <Text>Sign in for this session. Reopening the app requires sign-in.</Text>
        <TextInput accessibilityLabel="Email" style={styles.input} autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="Email" value={email} onChangeText={setEmail}/>
        <TextInput accessibilityLabel="Password" style={styles.input} secureTextEntry placeholder="Password" value={password} onChangeText={setPassword}/>
        <KwikButton disabled={busy||!email.trim()||!password} label={signup?'Create account':'Sign in'} onPress={()=>void act(async()=>{
          firstSend.current=signup;
          await (signup?createUserWithEmailAndPassword:signInWithEmailAndPassword)(auth,email.trim(),password);
        })}/>
        <KwikButton disabled={busy} variant="secondary" label={signup?'Return to sign in':'Create account'} onPress={()=>{setPassword('');setNotice('');setSignup(!signup);}}/>
        {!signup && <KwikButton disabled={busy||!email.trim()} variant="secondary" label="Request password reset" onPress={()=>void act(async()=>{
          await sendPasswordResetEmail(auth,email.trim());
          setNotice(auth.emulatorConfig?'Check the local emulator.':'If eligible, check your inbox for the reset link.');
        })}/>}
      </>}
      {phase==='profile' && <>
        <Text>Start with your name. Review sharing requests before releasing details.</Text>
        <TextInput accessibilityLabel="Display name" style={styles.input} placeholder="Display name" value={name} onChangeText={setName}/>
        <KwikButton label="Save my pass" disabled={busy||!name.trim()} onPress={()=>void act(async()=>{
          const res = await request('saveProfile',{displayName:name.trim(),profileRevision:0,defaults:{preset:'name_only',askBeforeSharing:true}});
          if(res.ok && auth.currentUser) await refresh(auth.currentUser);else setNotice(res.message);
        })}/>
      </>}
      {phase==='verify' && <KwikButton label="Request a new link" disabled={busy} onPress={()=>void act(async()=>{if(auth.currentUser) await send(auth.currentUser);})}/>}
      {(phase==='verify'||phase==='retry') && <KwikButton variant="secondary" disabled={busy} label="Check again" onPress={()=>{if(auth.currentUser) void refresh(auth.currentUser);}}/>}
      {auth.currentUser && <KwikButton label="Sign out" variant="secondary" onPress={()=>void act(()=>signOut(auth))}/>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  title:{fontSize:27,fontWeight:'800',color:LIGHT_THEME.ink},
  input:{minHeight:50,fontSize:17,borderWidth:1,borderColor:LIGHT_THEME.borderStrong,paddingHorizontal:12,borderRadius:12,backgroundColor:LIGHT_THEME.surface,color:LIGHT_THEME.ink},
});
