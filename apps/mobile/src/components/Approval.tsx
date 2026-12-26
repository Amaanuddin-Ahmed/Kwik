import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { FIELD_CATALOGUE, type InboxItemProjection, type DisclosableFieldId, type ProfileRecord } from '@kwik/contracts';
import { resolveApprovedProjection } from '@kwik/domain';
import { KwikButton } from './KwikPrimitives';
import { request } from '../lib/api';

export function Approval({item,profile,onResult}:{item:InboxItemProjection;profile:ProfileRecord;onResult:(msg:string)=>void}) {
  const [optional,setOptional]=useState<DisclosableFieldId[]>([]);
  const [busy,setBusy]=useState(false);
  const selected=[...item.requiredFields,...optional];
  const projection=resolveApprovedProjection({policyRequired:item.requiredFields,policyOptional:item.optionalFields,
    selectedFieldIds:selected,profile,affiliation:profile.affiliations?.find(a=>a.id===profile.defaultAffiliationId)??null});
  async function decide(yes:boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const r=await request('decideRequest',{requestId:item.requestId,decision:yes?'approve':'decline',previewRevision:item.previewRevision,selectedFields:yes?selected:[]});
      onResult(r.message);
    } catch {onResult('No response yet. Check your inbox before retrying.');}
    finally {setBusy(false);}
  }
  return <View style={{gap:12,padding:16,backgroundColor:'#fff',borderRadius:14}}>
    <Text style={{fontWeight:'700',fontSize:20}}>{item.eventTitle} · {item.clubName}</Text>
    <Text>{item.sessionName} · {item.gateLabel} · {item.verificationStatus}</Text>
    <Text>Match {item.matchingPhrase} · {item.destinationType} · through {new Date(item.retentionUntilMs).toLocaleDateString()}</Text>
    {item.optionalFields.map(id=><KwikButton key={id} variant="secondary" label={(optional.includes(id)?'Remove ':'Include ')+FIELD_CATALOGUE[id].shortLabel}
      onPress={()=>setOptional(v=>v.includes(id)?v.filter(f=>f!==id):[...v,id])}/>)}
    {selected.map(id=><Text key={id}>{FIELD_CATALOGUE[id].shortLabel} · {projection.values[id] || 'Missing'}{'\n'}{item.fieldPurposes[id]}</Text>)}
    <KwikButton label="Approve these details" disabled={busy||!projection.ok} onPress={()=>void decide(true)}/>
    <KwikButton label="Decline" variant="secondary" disabled={busy} onPress={()=>void decide(false)}/>
  </View>;
}
