import React from 'react';
import { Alert, Linking } from 'react-native';
import { KwikButton } from './KwikPrimitives';
import { auth } from '../lib/firebase';

export function WebLink({path,label}:{path:string;label:string}) {
  const web = process.env.EXPO_PUBLIC_KWIK_WEB_ORIGIN || (auth.emulatorConfig ? 'http://127.0.0.1:5173' : '');
  return <KwikButton variant="secondary" label={label+' · Web'} onPress={()=>{
    if (!web || (!auth.emulatorConfig && !web.startsWith('https://'))) return Alert.alert('Web address unavailable','Configure the kwik web origin for this build.');
    void Linking.openURL(web.replace(/\/$/,'')+path).catch(()=>Alert.alert('Cannot open browser','Open kwik in your usual browser.'));
  }}/>;
}
