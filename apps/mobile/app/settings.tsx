import { Alert } from 'react-native';
import { signOut } from 'firebase/auth';
import { auth } from '../src/lib/firebase';
import { protectedQueue } from '../src/lib/captures';
import { KwikButton } from '../src/components/KwikPrimitives';
import { WebLink } from '../src/components/WebLink';
import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LIGHT_THEME, SPACING, TYPE_SCALE } from '@kwik/design';

const GROUPS = [
  ['Profile and sharing','/profile'],['Clubs and roles','/clubs'],['Login, email and sessions','/security'],
  ['Inbox','/inbox'],['Help and recovery','/support'],['Account deletion','/account/delete'],
] as const;

export default function SettingsScreen() {
  async function leave() {
    const user=auth.currentUser;
    if (!user) return;
    let body='Sign in again to return to this account.';
    try {
      const count=await (await protectedQueue()).countPendingForAccount(user.uid);
      if(count) body=count+' captures still need sync. They stay encrypted on this phone. Return with this same account to upload.';
    } catch {body='Queue status is unavailable. Check on this phone before removing the app.';}
    Alert.alert('Switch account or sign out?',body,[{text:'Stay',style:'cancel'},{text:'Sign out',onPress:()=>{if(auth.currentUser===user) void signOut(auth);}}]);
  }
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Settings and account control</Text>
        <Text>Browser pages require a separate sign-in.</Text>
        {GROUPS.map(([label,path])=><WebLink key={path} path={path} label={label}/>)}
        <KwikButton variant="danger" label="Switch account or sign out" onPress={()=>void leave()}/>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: LIGHT_THEME.paper },
  container: { padding: SPACING.gutterPhone, gap: 12 },
  title: { fontSize: TYPE_SCALE.section, fontWeight: '700', color: LIGHT_THEME.ink, marginBottom: SPACING.s16 },
  row: { paddingVertical: SPACING.s16, borderBottomWidth: 1, borderBottomColor: LIGHT_THEME.border },
  rowText: { fontSize: TYPE_SCALE.body, color: LIGHT_THEME.ink },
});
