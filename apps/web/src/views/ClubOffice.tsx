import React, { useEffect, useState } from 'react';
import type {ClubApplicationRecord,MembershipRecord} from '@kwik/contracts';
import {apiCommand,apiGet} from '../lib/client.js';

export function ClubOffice({clubId,role}:{clubId:string;role:MembershipRecord['role']}) {
  const [applications,setApplications]=useState<ClubApplicationRecord[]>([]);
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,reload]=useState(0);
  const [successor,choose]=useState('');
  const [term,setTerm]=useState('');
  const [position,setPosition]=useState('lead');
  useEffect(()=>{
    let current=true;
    void apiGet<{applications:ClubApplicationRecord[]}>('/v1/clubs/'+encodeURIComponent(clubId)+'/applications').then(r=>{
      if(!current)return;
      if(r.ok&&r.data)setApplications(r.data.applications);else setMessage(r.message);
    }).catch(()=>{if(current)setMessage('Reconnect to load the review queue.');});
    return ()=>{current=false;};
  },[clubId,revision]);
  const waiting=applications.filter(a=>['pending','needs_clarification'].includes(a.status));
  const members=applications.filter(a=>a.status==='accepted');
  async function send(action:string,params:Record<string,unknown>) {
    if(busy)return;
    setBusy(true);
    try {
      const response=await apiCommand(action,{...params,clubId});
      setMessage(response.message);
      if(response.ok) {if (params.applicationId) setNotes(all=>({...all,[String(params.applicationId)]:''}));reload(n=>n+1);}
    }catch{setMessage('Could not confirm this action. Refresh before trying again.');}
    finally{setBusy(false);}
  }
  return <div className="surface-block stack-12">
    <h2>Membership applications</h2>
    {!waiting.length && <p className="support-text">No applications awaiting a decision.</p>}
    {waiting.map(app=><details key={app.applicationId}>
      <summary>{app.applicantName} · {app.status.replaceAll('_',' ')}</summary>
      <p>{app.reason}</p>
      {Object.entries(app.sharedValues).map(([k,v])=><p key={k}>{k} · {v}</p>)}
      {app.optionalProjectUrl && <p>{app.optionalProjectUrl}</p>}
      <label>Private review note<input maxLength={240} className="text-input" value={notes[app.applicationId]??''} onChange={e=>setNotes({...notes,[app.applicationId]:e.target.value})}/></label>
      <div className="row-wrap">{[['accepted','Accept'],['needs_clarification','Ask for clarification'],['declined','Decline']].map(([value,label])=>
        <button type="button" className="btn btn-secondary" key={value} disabled={busy} onClick={()=>void send('reviewClubApplication',{applicationId:app.applicationId,decision:value,decisionNote:notes[app.applicationId]??''})}>{label}</button>)}</div>
    </details>)}
    {['owner','admin'].includes(role) && !!members.length && <>
      <h3>Officer term</h3>
      <label>Accepted member<select className="field-select" value={successor} onChange={e=>choose(e.target.value)}>
        <option value="">Select a member</option>
        {members.map(m=><option key={m.applicationId} value={m.applicantUid}>{m.applicantName}</option>)}
      </select></label>
      <label>Role<select className="field-select" value={position} onChange={e=>setPosition(e.target.value)}>
        <option value="lead">Event lead</option><option value="reviewer">Aggregate reviewer</option><option value="admin">Club administrator</option>
      </select></label>
      <label>Term ends<input className="field-input" type="datetime-local" value={term} onChange={e=>setTerm(e.target.value)}/></label>
      <button className="btn btn-secondary" disabled={busy||!successor||!(Date.parse(term)>Date.now())} onClick={()=>{
        if(window.confirm('Grant this role through '+term+'?'))void send('appointOfficer',{targetUid:successor,role:position,effectiveUntilMs:Date.parse(term)});
      }}>Appoint officer</button>
      {role==='owner' && <details>
        <summary>Transfer club ownership</summary>
        <p>Review open events and reporting permissions first. The successor must accept from their own account. The previous owner becomes an administrator. Google credentials remain separate.</p>
        <button className="btn btn-secondary" disabled={busy||!successor} onClick={()=>{
          if(window.confirm('Propose the selected member as the next owner?'))void send('transferClubOwnership',{action:'propose',successorUid:successor});
        }}>Propose handover</button>
      </details>}
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}
