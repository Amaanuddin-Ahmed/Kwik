import { WebLink } from '../src/components/WebLink';
import { KwikButton } from '../src/components/KwikPrimitives';
import { useRouter } from 'expo-router';
import { request } from '../src/lib/api';
import { TextInput } from 'react-native';
import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text } from 'react-native';
import { LIGHT_THEME, SPACING, TYPE_SCALE } from '@kwik/design';

export default function OrganiseScreen() {
  const router=useRouter();
  const [code,setCode]=React.useState('');
  const [msg,setMsg]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Organise workspace</Text>
        <Text style={styles.body}>Join a shift with a single-use code. Wait for approval before scanning.</Text>
        <TextInput accessibilityLabel="Invitation code" placeholder="Invitation code" value={code} autoCapitalize="characters" onChangeText={setCode} style={{fontSize:18,minHeight:50,borderBottomWidth:1}}/>
        <KwikButton label="Request shift" disabled={busy||!code.trim()} onPress={async()=>{
          setBusy(true);
          try {
            const result=await request('joinShift',{shortCode:code.trim().toUpperCase()});
            setMsg(result.message);if(result.ok) setCode('');
          } catch {setMsg('Could not confirm. Check your shifts when online.');}
          finally {setBusy(false);}
        }}/>
        {!!msg && <Text accessibilityLiveRegion="polite">{msg}</Text>}
        <KwikButton variant="secondary" label="Shifts and sync" onPress={()=>router.push('/scanner')}/>
        <WebLink path="/organise" label="Events and staff"/>
        <WebLink path="/organise/sheets" label="Sheets and recovery"/>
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
