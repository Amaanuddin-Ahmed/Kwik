import React,{useState} from 'react';
import {DISCLOSABLE_FIELD_IDS,FIELD_CATALOGUE,type DisclosableFieldId,type EventTemplate,type EventRecord} from '@kwik/contracts';
import {EVENT_TEMPLATE_PRESETS} from '@kwik/domain';
import {apiCommand} from '../lib/client.js';

function stamp(delta:number) {
  const d=new Date(Date.now()+delta*3600000);
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export function EventBuilder({clubId,onPublished}:{clubId:string;onPublished:(e:EventRecord)=>Promise<void>}) {
  const [template,choose]=useState<EventTemplate>('registered_workshop');
  const [title,setTitle]=useState('');
  const [venue,setVenue]=useState('');
  const [busy,setBusy]=useState(false);
  const [snapshot,setSnapshot]=useState<Record<string,unknown>|null>(null);
  const [slots,setSlots]=useState([1]);
  const [message,setMessage]=useState('');
  const preset=EVENT_TEMPLATE_PRESETS[template];
  const defaults=preset.sessionDefaults;
  const policy=preset.policy;

  function preview(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const read=(name:string)=>String(form.get(name)??'').trim();
    const requiredFields:DisclosableFieldId[]=[],optionalFields:DisclosableFieldId[]=[];
    const fieldPurposes:Record<string,string>={};
    for (const f of DISCLOSABLE_FIELD_IDS) {
      const choice=read(f);
      if(!choice)continue;
      (choice==='required'?requiredFields:optionalFields).push(f);
      fieldPurposes[f]=read(f+'-purpose');
    }
    const sessions=slots.map(n=>{
      const cap=Number(read('capacity'+n));
      const gates=read('gates'+n).split(',').map(s=>s.trim()).filter(Boolean).map((label,i)=>({gateId:'gate'+(i+1),label}));
      return {name:read('name'+n),startAtMs:Date.parse(read('start'+n)),endAtMs:Date.parse(read('end'+n)),gates,
        capacityMode:cap?'hard_room_cap':'open',capacityLimit:cap||null,requireRegistration:form.has('registered'),allowWalkIns:!form.has('registered'),
        exitTracking:form.has('exit'),reEntryRule:form.has('exit')?'limited_reentry':'single_entry',maxReEntries:form.has('exit')?1:0,
        offlineAllowed:!cap && form.has('offline'),offlineMode:!cap && form.has('offline')?'provisional':'none'};
    });
    if(!title.trim() || !venue.trim() || sessions.some(s=>!s.name||!s.gates.length||!(s.startAtMs<s.endAtMs))) return setMessage('Check the name, gates and time range of each session.');
    if(!requiredFields.length) return setMessage('Choose a required field to identify entries.');
    const offlineAllowed=sessions.every(s=>s.offlineAllowed);
    if(!offlineAllowed)for(const s of sessions){s.offlineAllowed=false;s.offlineMode='none';}
    setMessage('');
    setSnapshot({title:title.trim(),venue:venue.trim(),clubId,template,sessions,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      startAtMs:Math.min(...sessions.map(s=>s.startAtMs)),endAtMs:Math.max(...sessions.map(s=>s.endAtMs)),
      policy:{requiredFields,optionalFields,fieldPurposes,destinationType:read('destination'),retentionDays:Number(read('retention')),
        requireVerifiedAffiliation:form.has('verifiedCollege'),waitlistEnabled:form.has('waiting'),offlineAllowed,offlineMode:offlineAllowed?'provisional':'none'}});
  }

  async function publish() {
    if (busy||!snapshot)return;
    setBusy(true);
    try {
      const created=await apiCommand<{event:EventRecord}>('createEvent',snapshot);
      if(!created.ok||!created.data)return setMessage(created.message);
      const event=created.data.event;
      const published=await apiCommand('publishPolicy',{eventId:event.eventId});
      if(!published.ok)return setMessage(published.message+' The draft is saved.');
      await onPublished(event);
    }catch{setMessage('Could not confirm publication. Check your events before retrying.');}
    finally{setBusy(false);}
  }
  return <form className="surface-block stack-16" onSubmit={preview} onChange={()=>{setSnapshot(null);setMessage('');}}>
    <h2>Create event</h2>
    <label className="field-label" htmlFor="ev-title">Event title</label>
    <input className="field-input" required id="ev-title" value={title} onChange={e=>setTitle(e.target.value)}/>
    <label className="field-label" htmlFor="ev-venue">Venue</label>
    <input className="field-input" id="ev-venue" required value={venue} onChange={e=>setVenue(e.target.value)}/>
    <label className="field-label" htmlFor="ev-tpl">Event format</label>
    <select className="field-select" id="ev-tpl" value={template} onChange={e=>choose(e.target.value as EventTemplate)}>
      {Object.values(EVENT_TEMPLATE_PRESETS).map(p=><option key={p.template} value={p.template}>{p.label}</option>)}
    </select>
    <div key={template} className="stack-12">
      <p className="support-text">{preset.summary} Changing format resets session and sharing defaults.</p>
      {slots.map(n=><fieldset className="stack-8" key={n}>
        <legend>Session {n}</legend>
        <label>Name<input className="field-input" name={'name'+n} required defaultValue={n===1?'Main entry':'Session '+n}/></label>
        <label>Starts on this device’s clock<input className="field-input" type="datetime-local" required defaultValue={stamp(n*2-1)} name={'start'+n}/></label>
        <label>Ends<input className="field-input" type="datetime-local" required defaultValue={stamp(n*2+1)} name={'end'+n}/></label>
        <label>Gates, separated by commas<input className="field-input" name={'gates'+n} required defaultValue="Main door"/></label>
        <label>Seat limit, blank for open entry<input className="field-input" type="number" min={1} name={'capacity'+n} defaultValue={defaults.capacityLimit??''}/></label>
      </fieldset>)}
      <div className="row-wrap">
        <button type="button" className="btn btn-secondary" onClick={()=>{setSnapshot(null);setSlots([...slots,slots.length+1]);}}>Add session</button>
        {slots.length>1 && <button type="button" className="btn btn-quiet" onClick={()=>{setSnapshot(null);setSlots(slots.slice(0,-1));}}>Remove last session</button>}
      </div>
      {([['registered','Require linked registration',defaults.requireRegistration],['verifiedCollege','Require verified college affiliation',false],
        ['waiting','Enable waitlist',false],['exit','Track exits and allow one return',defaults.exitTracking],
        ['offline','Allow provisional offline entry for uncapped sessions',policy.offlineAllowed]] as const).map(([key,label,value])=>
          <label className="checkbox-row" key={key}><input type="checkbox" name={key} defaultChecked={!!value}/>{label}</label>)}
      <details>
        <summary>Fields and reasons</summary>
        {DISCLOSABLE_FIELD_IDS.map(id=><div className="stack-8 field-policy" key={id}>
          <label>{FIELD_CATALOGUE[id].label}<select name={id} className="field-select" defaultValue={policy.requiredFields?.includes(id)?'required':policy.optionalFields?.includes(id)?'optional':''}>
            <option value="">Off</option><option value="optional">Optional</option><option value="required">Required</option>
          </select></label>
          <input name={id+'-purpose'} aria-label={FIELD_CATALOGUE[id].label+' purpose'} className="field-input" defaultValue={FIELD_CATALOGUE[id].defaultPurpose}/>
        </div>)}
      </details>
      <label>Destination<select className="field-select" name="destination"><option value="kwik_only">kwik only</option><option value="google_sheets">Club Google Sheet</option></select></label>
      <label>Retention in days<input className="field-input" type="number" min="1" max="365" name="retention" required defaultValue={policy.retentionDays??30}/></label>
    </div>
    <button className="btn btn-secondary" type="submit">Preview invitation</button>
    {snapshot && <Invitation draft={snapshot} busy={busy} publish={publish}/>}
    {message && <p role="alert">{message}</p>}
  </form>;
}

function Invitation({draft,busy,publish}:{draft:Record<string,unknown>;busy:boolean;publish:()=>Promise<void>}) {
  const p=draft['policy'] as EventRecord['policy'];
  return <section className="stack-12">
    <h3>{String(draft['title'])}</h3>
    <p>{String(draft['venue'])} · {new Date(Number(draft['startAtMs'])).toLocaleString()} · {String(draft['timezone'])}</p>
    <p>{p.destinationType==='google_sheets'?'Club sheet, connect after publishing':'kwik only'} · {p.retentionDays} days · {p.offlineAllowed?'Provisional offline entry':'Online only'}</p>
    {[...p.requiredFields,...p.optionalFields].map(f=><p key={f}><strong>{FIELD_CATALOGUE[f].shortLabel} · {p.requiredFields.includes(f)?'Required':'Optional'}</strong><br/>{p.fieldPurposes[f]}</p>)}
    <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void publish()}>Publish event</button>
  </section>;
}
