import { ClubOffice } from './ClubOffice.js';
import { EventBuilder } from './EventBuilder.js';
import { GateCamera } from './GateCamera.js';
import { CLIENT_ENV } from '../lib/client.js';
import React, { useEffect, useState } from 'react';
import {
  getScannerPresentationHint,
  OUTCOME_CODES,
  type AssignmentRecord,
  type CaseRecord,
  type ClubRecord,
  type EventRecord,
  type EventReport,
  type MembershipRecord,
  type OutcomeCode,
  type ReconciliationSummary,
  type ScannerOutcomeProjection,
  type SessionRecord,
} from '@kwik/contracts';
import { formatEventTime, ScannerDebounceController } from '@kwik/domain';
import {
  apiCommand,
  apiDevPost,
  apiDownloadCsv,
  apiGet,
  newOperationId,
} from '../lib/client.js';
import { Icon } from '../components/Icons.js';
import { CountStat, EmptyState, StatusBanner, VerificationPill } from '../components/UiPrimitives.js';

type OrgTab = 'workspace' | 'scanner' | 'control' | 'staff' | 'cases' | 'sheets';

export function OrganiseWorkspaceView({
  memberships,
  clubs,
  eventsByClub,
  assignments,
  scannerProjections,
  onRefresh,
}: {
  memberships: MembershipRecord[];
  clubs: ClubRecord[];
  eventsByClub: Record<string, EventRecord[]>;
  assignments: AssignmentRecord[];
  scannerProjections: ScannerOutcomeProjection[];
  onRefresh: () => Promise<void>;
}) {
  const mock=CLIENT_ENV.sheetAdapter==='local_test_sink';
  const callback=new URLSearchParams(location.search);
  const returnEvent=Object.values(eventsByClub).flat().find(e=>e.eventId===callback.get('eventId'));
  const [tab, setTab] = useState<OrgTab>(location.pathname==='/organise/sheets' && memberships.length ? 'sheets' : memberships.length > 0 ? 'control' : 'scanner');
  const [selectedClubId, setSelectedClubId] = useState<string>(returnEvent?.clubId ?? clubs[0]?.clubId ?? '');
  const [selectedEventId, setSelectedEventId] = useState<string>(returnEvent?.eventId ?? '');
  const requestVersion=React.useRef(0);
  const [slot,setSlot]=useState('');
  const [door,setDoor]=useState('');
  const [accepted,setAccepted]=useState(false);
  const [reviewed,setReviewed]=useState(false);
  const [scanKey,setScanKey]=useState('');
  const [scanning,setScanning]=useState(false);
  const [uncertain,setUncertain]=useState('');
  const lock=React.useRef(false);
  const [inviteCode, setInviteCode] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'waiting' | 'blocked'; text: string } | null>(null);

  // Selected event detail
  const [report, setReport] = useState<EventReport | null>(null);
  const [staff, setStaff] = useState<AssignmentRecord[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [integration, setIntegration] = useState<Record<string, unknown> | null>(null);
  const [sinks, setSinks] = useState<{ spreadsheetId: string; spreadsheetTitle: string; accountEmail: string; sharingStatus: string; revoked: boolean; tabs: { sheetTabId: number; sheetTabTitle: string; rows: Record<string, string[]> }[] }[]>([]);
  const [reconcileResult, setReconcileResult] = useState<ReconciliationSummary | null>(null);

  // Scanner state
  const lanes=assignments.filter(a=>a.status==='active').flatMap(a=>a.sessionIds.map(id=>({a,id,key:a.assignmentId+'_'+id})));
  const current=lanes.find(l=>l.key===scanKey) ?? lanes[0];
  const activeAssignment=current?.a;
  const results=scannerProjections.filter(p=>p.sessionId===current?.id && p.gateId===activeAssignment?.gateId);
  const [scanInput, setScanInput] = useState('');
  const [scanMode, setScanMode] = useState<'entry' | 'exit'>('entry');
  const [lastOutcome, setLastOutcome] = useState<{ code: OutcomeCode; message: string; receiptSuffix?: string; phrase?: string } | null>(null);
  const [debounce] = useState(() => new ScannerDebounceController());

  // Event creator
  const [newClubName, setNewClubName] = useState('');
  const [inviteOut, setInviteOut] = useState<{ shortCode: string; inviteId: string } | null>(null);
  const [csvRoster, setCsvRoster] = useState('registration_ref,name,email,roll_number,institution_key');
  const [guestName, setGuestName] = useState('');

  useEffect(() => {
    if (!selectedClubId && clubs[0]) setSelectedClubId(clubs[0].clubId);
  }, [clubs, selectedClubId]);

  const clubEvents = selectedClubId ? eventsByClub[selectedClubId] ?? [] : [];
  useEffect(() => {
    if (!selectedEventId && clubEvents[0]) setSelectedEventId(clubEvents[0].eventId);
  }, [selectedClubId, clubEvents.length]);

  const selectedClub = clubs.find((c) => c.clubId === selectedClubId) ?? null;
  const selectedMembership = memberships.find((m) => m.clubId === selectedClubId) ?? null;
  const isLeadRole = selectedMembership?.role === 'owner' || selectedMembership?.role === 'admin' || selectedMembership?.role === 'lead';

  const selectedEvent=clubEvents.find(e=>e.eventId===selectedEventId);
  const chosen=sessions.find(s=>s.sessionId===slot) ?? sessions[0];
  const gate=chosen?.gates.find(g=>g.gateId===door) ?? chosen?.gates[0];
  const activeId=React.useRef(selectedEventId);
  activeId.current=selectedEventId;
  async function loadEventDetails(eventId: string) {
    if (!eventId || activeId.current!==eventId) return;
    const version=++requestVersion.current;
    try {
    const rep = await apiGet<{ report: EventReport }>(`/v1/events/${eventId}/report`);
    if (version!==requestVersion.current) return;
    if (rep.ok && rep.data?.report) setReport(rep.data.report);

    if (isLeadRole) {
      const [st, cs, ig, sk] = await Promise.all([
        apiGet<{ assignments: AssignmentRecord[]; sessions: SessionRecord[] }>(`/v1/events/${eventId}/staff`),
        apiGet<{ cases: CaseRecord[] }>(`/v1/events/${eventId}/cases`),
        apiGet<{ integration: Record<string, unknown> | null; pendingJobsCount: number; failedJobsCount: number }>(`/v1/events/${eventId}/integration`),
        mock ? apiGet<{ spreadsheets: typeof sinks }>('/v1/dev/sinks?eventId='+encodeURIComponent(eventId)) : Promise.resolve(null),
      ]);
      if (version!==requestVersion.current) return;
      if (st.ok && st.data) {
        setStaff(st.data.assignments);
        setSessions(st.data.sessions);
      }
      if (cs.ok && cs.data) setCases(cs.data.cases);
      if (ig.ok && ig.data) setIntegration(ig.data.integration?.['spreadsheetId'] ? { ...ig.data.integration, pendingJobsCount: ig.data.pendingJobsCount, failedJobsCount: ig.data.failedJobsCount } : null);
      setSinks(sk?.ok && sk.data ? sk.data.spreadsheets : []);
    }
    } catch {if(version===requestVersion.current)setMsg({tone:'blocked',text:'Unable to refresh event details. Reconnect and try again.'});}
  }

  useEffect(()=>{
    ++requestVersion.current;
    setReport(null);setStaff([]);setCases([]);setSessions([]);setIntegration(null);setSinks([]);setReconcileResult(null);
    setInviteOut(null);setSlot('');setDoor('');setAccepted(false);setReviewed(false);setGuestName('');
    setCsvRoster('registration_ref,name,email,roll_number,institution_key');
  },[selectedEventId,selectedClubId]);
  useEffect(()=>{
    if (callback.get('oauth')) {
      if(callback.get('oauth')!=='connected') setMsg({tone:'blocked',text:'Connection did not finish. Verify your account and spreadsheet permissions, then retry.'});
      history.replaceState(null,'',location.pathname);
    }
  },[]);

  useEffect(() => {
    if (selectedEventId) void loadEventDetails(selectedEventId);
  }, [selectedEventId, tab, selectedMembership?.role]);

  async function scan(value:string) {
    if(!activeAssignment || lock.current || uncertain || !current) return;
    const operationId=newOperationId('scn');
    debounce.rearm(false);
    const check = debounce.evaluateFrame([value], Date.now());
    if (check.action === 'reject_invalid' || check.action === 'multi_code_warning') {
      setLastOutcome({ code: OUTCOME_CODES.INVALID_CODE, message: check.reason ?? 'This code cannot be used here.' });
      return;
    }
    if(check.action!=='accept')return;
    lock.current=true;setScanning(true);
    try {
    const res = await apiCommand<{ receiptSuffix?: string; matchingPhrase?: string; sessionName?: string }>(
      'submitScan',
      {
        qrPayload: value.trim(),
        assignmentId: activeAssignment.assignmentId,
        sessionId: current.id,
        gateId: activeAssignment.gateId,
        action: scanMode,
      },
      { operationId, deviceId: activeAssignment.deviceId }
    );
    setLastOutcome({
      code: res.code,
      message: res.message,
      receiptSuffix: res.data?.receiptSuffix,
      phrase: res.data?.matchingPhrase,
    });
    } catch {
      setUncertain(operationId);
      setLastOutcome({code:OUTCOME_CODES.OUTCOME_UNKNOWN,message:'Check the original scan before continuing.'});
    } finally {lock.current=false;setScanning(false);setScanInput('');}
  }

  return (
    <div className="stack-24">
      <div className="row-between">
        <div>
          <h1>{selectedClub ? selectedClub.name : 'Organise and volunteer'}</h1>
          <div className="row-wrap">
            {selectedClub && <VerificationPill status={selectedClub.verificationStatus} />}
            <span className="support-text">
              Role: {selectedMembership ? selectedMembership.role : activeAssignment ? 'Volunteer' : 'New organiser / helper'}
            </span>
          </div>
        </div>
        {clubs.length > 1 && (
          <select
            aria-label="Switch club"
            className="field-select"
            style={{ width: 'auto' }}
            value={selectedClubId}
            onChange={(e) => {
              setSelectedClubId(e.target.value);
              setSelectedEventId('');
              setReport(null);
            }}
          >
            {clubs.map((c) => <option key={c.clubId} value={c.clubId}>{c.name} — {c.institutionName}</option>)}
          </select>
        )}
      </div>

      <div className="subnav" role="tablist" aria-label="Organise sections">
        {memberships.length > 0 && (
          <button type="button" role="tab" aria-selected={tab === 'control'} className={`btn btn-sm ${tab === 'control' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('control')}>Control room</button>
        )}
        <button type="button" role="tab" aria-selected={tab === 'scanner'} className={`btn btn-sm ${tab === 'scanner' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('scanner')}>
          <Icon name="camera" size={16} /> Scanner
        </button>
        {isLeadRole && (
          <>
            <button type="button" role="tab" aria-selected={tab === 'staff'} className={`btn btn-sm ${tab === 'staff' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('staff')}>Staff & roster</button>
            <button type="button" role="tab" aria-selected={tab === 'cases'} className={`btn btn-sm ${tab === 'cases' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('cases')}>Cases ({cases.filter((c) => c.status === 'open').length})</button>
            <button type="button" role="tab" aria-selected={tab === 'sheets'} className={`btn btn-sm ${tab === 'sheets' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('sheets')}>
              <Icon name="sheet" size={16} /> Sheets & sync
            </button>
          </>
        )}
        <button type="button" role="tab" aria-selected={tab === 'workspace'} className={`btn btn-sm ${tab === 'workspace' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('workspace')}>Events & join</button>
      </div>

      {msg && <StatusBanner tone={msg.tone} icon={msg.tone === 'success' ? 'tick' : msg.tone === 'waiting' ? 'clock' : 'stop'} heading={msg.text} />}

      {/* O05 Control room & Faculty aggregate view */}
      {tab === 'control' && (
        <div className="stack-16">
          {clubEvents.length > 0 && (
            <div className="row-between">
              <div className="row-wrap">
                <label htmlFor="ev-select" className="field-label">Event</label>
                <select id="ev-select" className="field-select" style={{ width: 'auto' }} value={selectedEventId} onChange={(e) => setSelectedEventId(e.target.value)}>
                  {clubEvents.map((ev) => <option key={ev.eventId} value={ev.eventId}>{ev.title} ({ev.eventCode})</option>)}
                </select>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadEventDetails(selectedEventId)}>
                <Icon name="refresh" size={16} /> Refresh counts
              </button>
            </div>
          )}

          {selectedEvent?.lifecycle==='live' && <div className="row-wrap">
            <a className="btn btn-secondary" href={'/events/'+selectedEvent.eventCode}>View invitation</a>
            <button className="btn btn-quiet" onClick={async()=>{
              const url=location.origin+'/events/'+selectedEvent.eventCode;
              try {await navigator.clipboard.writeText(url);setMsg({tone:'success',text:'Invitation link copied.'});}
              catch{setMsg({tone:'waiting',text:url});}
            }}>Copy invitation</button>
            {isLeadRole && report?.eventId===selectedEvent.eventId && <details>
              <summary>Close event</summary>
              <p>{report.counts.confirmedDistinctPeople} confirmed · {report.counts.pendingApprovals} waiting · {report.counts.exportPending} exports pending</p>
              <p>New entry stops for every session. Prior requests and eligible offline scans can still settle. This cannot be undone.</p>
              <button className="btn btn-danger" onClick={async()=>{
                if(!window.confirm('Stop new entry for '+selectedEvent.title+'?'))return;
                try {
                  const r=await apiCommand('closeEvent',{eventId:selectedEvent.eventId,revision:selectedEvent.revision,acknowledge:true});
                  setMsg({tone:r.ok?'success':'blocked',text:r.message});
                  await onRefresh();await loadEventDetails(selectedEvent.eventId);
                } catch {setMsg({tone:'blocked',text:'Refresh to confirm whether entry closed.'});}
              }}>Confirm and stop new entry</button>
            </details>}
          </div>}
          {report ? (
            <>
              {report.roleScope === 'reviewer_aggregate' && (
                <StatusBanner
                  tone="waiting"
                  icon="shield"
                  heading="Aggregate reviewer view only"
                  body={report.suppressedSmallGroup
                    ? 'Fewer than 5 attendees confirmed — small-group totals are suppressed for privacy. Individual rows and CSV exports are restricted.'
                    : 'Your faculty reviewer role can inspect counts only. Individual student records and CSV downloads are blocked.'}
                />
              )}

              <div className="metrics-grid">
                <CountStat label="Confirmed people" value={report.counts.confirmedDistinctPeople} hero />
                <CountStat label="Session entries" value={report.counts.sessionEntries} />
                <CountStat label="Eligible for certificates" value={report.certificateEligibleCount??0} note={report.isProvisional?'Provisional count':'By confirmed sessions'}/>
                <CountStat label="Pending approval" value={report.counts.pendingApprovals} />
                <CountStat label="Duplicates" value={report.counts.duplicates} />
                <CountStat label="Unresolved cases" value={report.counts.unresolvedReviews} />
                <CountStat label="Sheet delivered" value={report.counts.exportDelivered} note={report.counts.exportPending > 0 ? `${report.counts.exportPending} pending` : 'Up to date'} />
                <CountStat label="Devices closed" value={`${report.counts.devicesReportedSinceClose}/${report.counts.devicesTotalAssigned}`} />
                <CountStat label="Last reported offline" value={report.counts.lastReportedOfflinePending} note="Not a live total" />
              </div>

              {report.roleScope==='lead' && !!report.devices?.length && <details className="surface-block stack-8">
                <summary>Device reconciliation · {report.devices.filter(d=>d.missingCloseout).length} awaiting closeout</summary>
                <p>Counts reflect the last contact. A device can hold new scans after it disconnects.</p>
                {report.devices.map(d=><div className="list-row" key={d.assignmentId}>
                  <div><strong>{d.operatorDisplayName} · {d.gateLabel}</strong>
                    <div className="support-text">{d.shiftLabel} · {d.lastContactAtMs?new Date(d.lastContactAtMs).toLocaleString():'No contact yet'} · {d.lastPendingCount} last reported pending</div>
                  </div>
                  <span>{d.lostFlagged?'Lost device':d.missingCloseout?'Check device':d.status}</span>
                </div>)}
              </details>}
              {report.isProvisional && (
                <StatusBanner
                  tone="waiting"
                  icon="clock"
                  heading="Report is provisional"
                  body={report.provisionalReasons.join(' ')}
                />
              )}

              {report.roleScope === 'lead' && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      const file = await apiDownloadCsv(selectedEventId);
                      if (!file.ok) {
                        setMsg({ tone: 'blocked', text: 'CSV export denied by policy or role.' });
                        return;
                      }
                      const blob = new Blob([file.text], { type: 'text/csv;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = file.filename;
                      a.click();
                      URL.revokeObjectURL(url);
                      setMsg({ tone: 'success', text: 'Safe CSV downloaded (formula-injection protected).' });
                    }}
                  >
                    <Icon name="download" size={16} /> Download safe CSV
                  </button>
                </div>
              )}

              {report.roleScope === 'lead' && report.records && (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Session</th>
                        <th>Status</th>
                        <th>Approved details</th>
                        <th>Export</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.records.length === 0 ? (
                        <tr><td colSpan={5} className="cell-blank">No confirmed check-ins yet.</td></tr>
                      ) : report.records.map((r) => (
                        <tr key={r.attendanceId}>
                          <td className="tabular">{r.receiptSuffix}</td>
                          <td>{r.sessionName}</td>
                          <td>{r.lifecycle} (rev {r.currentRevision})</td>
                          <td>{r.approvedValues && Object.keys(r.approvedValues).length > 0 ? Object.entries(r.approvedValues).map(([k, v]) => `${k}: ${v}`).join(' · ') : <span className="cell-blank">blank / redacted</span>}</td>
                          <td>{r.exportStatus}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <EmptyState title="Select or create an event" body="Counts, device status, and export health appear here." />
          )}
        </div>
      )}

      {/* O06 Scanner */}
      {tab === 'scanner' && (
        <div className="narrow-col stack-16">
          {!activeAssignment ? (
            <div className="surface-block stack-12">
              <h2>Join as volunteer</h2>
              <p className="support-text">Enter the 6-character code from your event lead. Lead approval is required before scanning opens.</p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiCommand('joinShift', { shortCode: inviteCode });
                  setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                  if (res.ok) {
                    setInviteCode('');
                    await onRefresh();
                  }
                }}
                className="row-wrap"
              >
                <label htmlFor="join-code" className="field-label" style={{ width: '100%' }}>Invite code</label>
                <input id="join-code" className="field-input" style={{ flex: 1 }} value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())} placeholder="AB23CD…" spellCheck={false} />
                <button type="submit" className="btn btn-primary">Request shift</button>
              </form>
            </div>
          ) : (
            <div className="scanner-shell">
              <select aria-label="Shift and session" className="field-select" disabled={scanning||!!uncertain} value={current?.key} onChange={e=>{setScanKey(e.target.value);setScanInput('');setLastOutcome(null);}}>
                {lanes.map(l=><option key={l.key} value={l.key}>{l.a.eventTitle} · {l.a.gateLabel} · {l.id}</option>)}
              </select>
              <div className="scanner-strip">
                <div>
                  <div style={{ fontWeight: 700 }}>{activeAssignment.eventTitle}</div>
                  <div style={{ fontSize: 13, color: 'var(--kwik-scanner-muted)' }}>
                    {activeAssignment.gateLabel} · {activeAssignment.offlineAllowed ? 'Offline permit supported' : 'Online only'}
                  </div>
                </div>
                <div className="row-wrap">
                  <button type="button" className={`btn btn-sm ${scanMode === 'entry' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setScanMode('entry')}>Entry</button>
                  <button type="button" className={`btn btn-sm ${scanMode === 'exit' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setScanMode('exit')}>Exit</button>
                </div>
              </div>
              <div className="scanner-body">
                {!scanning&&!uncertain && <GateCamera key={current?.key+scanMode} onRead={value=>void scan(value)}/>}
                {uncertain && <button type="button" className="btn btn-secondary" onClick={async()=>{
                  try {
                    const r=await apiGet<{receiptSuffix?:string;matchingPhrase?:string}>('/v1/attempts/'+uncertain);
                    if(r.data){setLastOutcome({code:r.code,message:r.message,receiptSuffix:r.data.receiptSuffix,phrase:r.data.matchingPhrase});setUncertain('');}
                    else setMsg({tone:'waiting',text:'No result yet. Check again or refer to the lead.'});
                  }catch{setMsg({tone:'waiting',text:'Connection unavailable. Try again.'});}
                }}>Check original scan</button>}
                <form onSubmit={e=>{e.preventDefault();void scan(scanInput);}} className="stack-12">
                  <label htmlFor="scanner-token-input" style={{ fontSize: 14, color: 'var(--kwik-scanner-ink)' }}>
                    Paste or scan an opaque kwik QR payload (`kwik:v1:…`)
                  </label>
                  <input
                    id="scanner-token-input"
                    className="field-input"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="kwik:v1:g:…"
                    spellCheck={false}
                    style={{ background: '#18221E', color: '#F4F6F2', borderColor: '#3A4D45' }}
                  />
                  <button type="submit" disabled={scanning||!!uncertain||!scanInput.trim()} className="btn btn-primary">Submit scan</button>
                </form>

                {lastOutcome && (() => {
                  const hint = getScannerPresentationHint(lastOutcome.code, activeAssignment.offlineMode);
                  return (
                    <StatusBanner
                      tone={hint.tone}
                      icon={hint.icon}
                      heading={hint.heading}
                      body={`${lastOutcome.message}${lastOutcome.receiptSuffix ? ` · Ref ${lastOutcome.receiptSuffix}` : ''}${lastOutcome.phrase ? ` · Match phrase: ${lastOutcome.phrase}` : ''}`}
                      live="assertive"
                    />
                  );
                })()}

                <div style={{ borderTop: '1px solid #2A3631', paddingTop: 12 }}>
                  <div style={{ fontSize: 13, color: 'var(--kwik-scanner-muted)', marginBottom: 8 }}>
                    Earlier scans · match each phrase before admitting anyone
                  </div>
                  {results.length === 0 ? (
                    <div style={{ fontSize: 14, color: 'var(--kwik-scanner-muted)' }}>No scans yet on this shift.</div>
                  ) : (
                    [...results.filter(p=>p.status==='pending'),...results.filter(p=>p.status!=='pending').slice(0,6)].map((p) => {
                      const h = getScannerPresentationHint(p.code);
                      return (
                        <div key={p.operationId} data-scan-status={p.status} style={{ padding: '8px 0', borderBottom: '1px solid #24302B', display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14 }}>
                          <span>{p.matchingPhrase} · {h.heading}</span>
                          <span className="tabular">{p.receiptSuffix ?? p.status}</span>
                        </div>
                      );
                    })
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    const res = await apiCommand('closeShift', { assignmentId: activeAssignment.assignmentId, pendingCount: 0 });
                    setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                    await onRefresh();
                  }}
                >
                  End shift & acknowledge closeout
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* O03 / O04 Staff, invites, roster, assisted desk */}
      {tab === 'staff' && isLeadRole && (
        <div className="grid-2">
          <div className="surface-block stack-12">
            <h2>Volunteer invites & active shifts</h2>
            <label>Session for invites, guest entry and roster
              <select className="field-select" value={chosen?.sessionId??''} onChange={e=>{setSlot(e.target.value);setDoor('');setInviteOut(null);setReviewed(false);setAccepted(false);}}>
                {sessions.map(s=><option key={s.sessionId} value={s.sessionId}>{s.name} · {s.status}</option>)}
              </select>
            </label>
            <label>Gate
              <select className="field-select" value={gate?.gateId??''} onChange={e=>{setDoor(e.target.value);setInviteOut(null);}}>
                {chosen?.gates.map(g=><option key={g.gateId} value={g.gateId}>{g.label}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!gate || chosen?.status==='cancelled'}
              onClick={async () => {
                if (!selectedEventId || !chosen || !gate) return;
                const res = await apiCommand<{ shortCode: string; inviteId: string }>('createInvite', {
                  eventId: selectedEventId,
                  sessionIds: [chosen.sessionId],
                  gateId: gate.gateId,
                  gateLabel: gate.label,
                  shiftLabel: 'Door shift',
                });
                if (!res.ok) setMsg({tone:'blocked',text:res.message});
                if (res.ok && res.data) {
                  setInviteOut(res.data);
                  setMsg({ tone: 'success', text: `Created one-use invite code ${res.data.shortCode}.` });
                }
              }}
            >
              <Icon name="plus" size={16} /> Create one-use invite
            </button>
            {inviteOut && (
              <div className="status-box status-waiting">
                <Icon name="clock" size={18} />
                <div className="status-text">
                  One-use code: <strong className="tabular">{inviteOut.shortCode}</strong> (expires in 12 hours; lead approval still required).
                </div>
              </div>
            )}
            <div className="list-plain">
              {staff.map((a) => (
                <div key={a.assignmentId} className="list-row">
                  <div>
                    <strong>{a.operatorDisplayName}</strong> <span className="pill">{a.status}</span>
                    <div className="support-text">{a.gateLabel} · {a.shiftLabel}</div>
                  </div>
                  <div className="row-wrap">
                    {a.status === 'pending' && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await apiCommand('approveShift', { assignmentId: a.assignmentId }); await loadEventDetails(selectedEventId); }}>Approve</button>
                    )}
                    {a.status !== 'revoked' && (
                      <button type="button" className="btn btn-danger btn-sm" onClick={async () => { await apiCommand('revokeShift', { assignmentId: a.assignmentId }); await loadEventDetails(selectedEventId); }}>Revoke</button>
                    )}
                    <button type="button" className="btn btn-quiet btn-sm" onClick={async () => { await apiCommand('revokeShift', { assignmentId: a.assignmentId, lostDevice: true }); await loadEventDetails(selectedEventId); }}>Lost phone</button>
                  </div>
                </div>
              ))}
            </div>
            {sessions.length > 0 && (
              <div style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }} className="stack-8">
                <h3>Sessions</h3>
                {sessions.map((ses) => (
                  <div key={ses.sessionId} className="row-between">
                    <span className="support-text"><strong>{ses.name}</strong> · {ses.status}</span>
                    {selectedEvent?.policy.waitlistEnabled && !['closed','cancelled'].includes(ses.status) && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={async ()=>{
                        if(!window.confirm('Offer the next waiting student up to 15 minutes to claim a seat?'))return;
                        try{
                          const r=await apiCommand('manageWaitlist',{action:'offer',eventId:selectedEventId,sessionId:ses.sessionId});
                          setMsg({tone:r.ok?'waiting':'blocked',text:r.message});
                        }catch{setMsg({tone:'blocked',text:'Connection lost. Check the waitlist before retrying.'});}
                      }}>Offer next seat</button>
                    )}
                    {ses.status !== 'cancelled' && (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={async () => {
                          if(!window.confirm('Cancel this session and revoke prepared passes?'))return;
                          const r = await apiCommand('cancelSession', { sessionId: ses.sessionId, reason: 'Session cancelled by lead.' });
                          setMsg({ tone: r.ok ? 'waiting' : 'blocked', text: r.message });
                          await loadEventDetails(selectedEventId);
                        }}
                      >
                        Cancel session
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="stack-16">
            <ClubOffice key={selectedClubId} clubId={selectedClubId} role={selectedMembership.role}/>
            <div className="surface-block stack-12">
              <h2>Assisted desk entry (no phone)</h2>
              <p className="support-text" style={{ marginBottom: 0 }}>Records minimal event-only entry in lead review. Never creates a fake profile.</p>
              <label htmlFor="guest-name" className="field-label">Guest name</label>
              <input id="guest-name" className="field-input" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Speaker or guest name…" />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={async () => {
                  if (!chosen || !guestName.trim() || !window.confirm('The guest heard the notice and agreed to share their name for this event?')) return;
                  const res = await apiCommand('recordAssistedArrival', { eventId: selectedEventId, sessionId: chosen.sessionId, guestName });
                  setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                  if(res.ok) setGuestName('');
                  await loadEventDetails(selectedEventId);
                }}
              >
                Record assisted entry
              </button>
            </div>

            <div className="surface-block stack-12">
              <h2>Import optional roster CSV</h2>
              <label htmlFor="roster-csv" className="field-label">CSV content (no extra columns, leading zeros preserved)</label>
              <textarea id="roster-csv" className="field-textarea" value={csvRoster} onChange={(e) => {setCsvRoster(e.target.value);setReviewed(false);setAccepted(false);}} />
              <label className="checkbox-row"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>I have permission to import these registrations.</label>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    if (!chosen) return;
                    const res = await apiCommand('importRoster', { eventId: selectedEventId, sessionId: chosen.sessionId, csv: csvRoster, previewOnly: true });
                    setReviewed(res.ok);
                    setMsg({ tone: res.ok ? 'waiting' : 'blocked', text: res.message });
                  }}
                >
                  Preview import
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!accepted || !reviewed || !chosen}
                  onClick={async () => {
                    if (!chosen) return;
                    const res = await apiCommand('importRoster', { eventId: selectedEventId, sessionId: chosen.sessionId, csv: csvRoster, basisConfirmed: accepted });
                    setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                  }}
                >
                  Commit roster
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cases & Corrections */}
      {tab === 'cases' && isLeadRole && (
        <div className="surface-block stack-12">
          <h2>Corrections, removals, and review queue</h2>
          {cases.length === 0 ? (
            <p className="support-text">No open cases for this event.</p>
          ) : (
            <div className="list-plain">
              {cases.map((c) => (
                <div key={c.caseId} className="list-row">
                  <div>
                    <strong>{c.type.replace('_', ' ')}</strong> · <span className="pill">{c.status}</span>
                    <div className="support-text">{c.oldSummary} — {c.reason}</div>
                    {Object.keys(c.proposedPatch ?? {}).length > 0 && (
                      <div className="muted-text">Proposed: {JSON.stringify(c.proposedPatch)}</div>
                    )}
                  </div>
                  {c.status === 'open' && (
                    <div className="row-wrap">
                      <button type="button" className="btn btn-primary btn-sm" onClick={async () => { const r = await apiCommand('resolveCase', { caseId: c.caseId, decision: 'approve' }); setMsg({ tone: r.ok ? 'success' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>Approve</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { await apiCommand('resolveCase', { caseId: c.caseId, decision: 'decline', resolutionNote: 'Needs desk verification.' }); await loadEventDetails(selectedEventId); }}>Decline</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* O08 Sheets & Local Test Sink */}
      {tab === 'sheets' && isLeadRole && (
        <div className="stack-16">
          {mock && <StatusBanner tone="waiting" icon="warning" heading="Local test register" body="Changes stay in the demo. No rows are sent to Google."/>}
          <p>{selectedEvent?.title ?? 'Select an event in the control room.'}</p>
          {integration && <p>Account · {String(integration['accountEmail']??'Unlinked')} · {String(integration['spreadsheetTitle']??'')} / {String(integration['sheetTabTitle']??'')}</p>}

          <div className="surface-block stack-12">
            <h2>Destination status & recovery</h2>
            <div className="support-text">
              Status: <strong>{String(integration?.['status'] ?? 'local_only')}</strong> · Sharing: <strong>{String(integration?.['sharingStatus'] ?? 'unknown')}</strong> · Pending jobs: <strong className="tabular">{String(integration?.['pendingJobsCount'] ?? 0)}</strong>
            </div>
            <div className="row-wrap">
              {integration && <><button type="button" className="btn btn-primary btn-sm" onClick={async () => { const r = await apiCommand('retryDelivery', { eventId: selectedEventId }); setMsg({ tone: r.ok ? 'success' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                <Icon name="refresh" size={16} /> Process / retry export queue
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await apiCommand<{ summary: ReconciliationSummary }>('reconcileExport', { eventId: selectedEventId }); if (r.data?.summary) setReconcileResult(r.data.summary); setMsg({ tone: r.ok ? 'waiting' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                Reconcile sheet
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const check=await apiCommand('rebuildManagedTab',{eventId:selectedEventId,confirm:false}); if(!check.ok){setMsg({tone:'blocked',text:check.message});return;} if(!window.confirm(check.message+' Create a new tab?'))return; const r = await apiCommand('rebuildManagedTab', { eventId: selectedEventId, confirm: true }); setMsg({ tone: r.ok ? 'success' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                Rebuild clean tab
              </button></>}
              {mock ? !integration && <button className="btn btn-secondary" disabled={!selectedEventId} onClick={async()=>{
                const r=await apiCommand('connectDestination',{eventId:selectedEventId,provider:'local_test_sink'});
                setMsg({tone:r.ok?'success':'blocked',text:r.message});await loadEventDetails(selectedEventId);
              }}>Connect test register</button> : selectedEvent?.policy.destinationType==='google_sheets' ?
                <button className="btn btn-primary" onClick={async()=>{
                  if (!window.confirm(integration?'Reconnect the original Google account for this event?':'Create a restricted attendance sheet for this event in your Google Drive?'))return;
                  try {
                    const r=await apiCommand<{authUrl:string}>('startGoogleOAuth',{eventId:selectedEventId,returnOrigin:location.origin,confirm:true});
                    if(r.ok && r.data && new URL(r.data.authUrl).origin==='https://accounts.google.com')location.assign(r.data.authUrl);
                    else setMsg({tone:'blocked',text:r.message});
                  }catch{setMsg({tone:'blocked',text:'Could not start the connection. Retry when online.'});}
                }}>{integration?'Reconnect Google':'Connect Google Sheets'}</button> :
                <p>This event has no Google destination in its sharing policy.</p>}
            </div>

            {mock && integration && typeof integration['spreadsheetId'] === 'string' && (
              <div className="row-wrap" style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }}>
                <span className="muted-text">Simulate fault (demo only):</span>
                {(['timeout_after_write', 'rate_limit', 'revoke', 'restore_grant', 'make_public', 'make_restricted', 'swap_rows', 'corrupt_headers'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      const r = await apiDevPost('/v1/dev/sinks/fault', { eventId: selectedEventId, spreadsheetId: integration['spreadsheetId'], sheetTabId: integration['sheetTabId'], kind: k });
                      setMsg({ tone: 'waiting', text: r.message });
                      await loadEventDetails(selectedEventId);
                    }}
                  >
                    {k.replaceAll('_', ' ')}
                  </button>
                ))}
              </div>
            )}
          </div>

          {reconcileResult && (
            <div className="surface-block stack-8">
              <h3>Reconciliation summary</h3>
              <div className="support-text tabular">
                Matched {reconcileResult.matchedCount}/{reconcileResult.expectedCount} · Headers valid: {String(reconcileResult.headersValid)} · Missing: {reconcileResult.missingRefs.length} · Stale: {reconcileResult.staleRefs.length} · Moved: {reconcileResult.movedRefs.length} · Public risk: {String(reconcileResult.publicRisk)}
              </div>
            </div>
          )}

          {sinks.map((s) => (
            <div key={s.spreadsheetId} className="surface-block stack-8">
              <div className="row-between">
                <strong>{s.spreadsheetTitle}</strong>
                <span className={`pill ${s.revoked || s.sharingStatus === 'public_warning' ? 'pill-red' : 'pill-green'}`}>
                  {s.revoked ? 'OAuth revoked' : s.sharingStatus}
                </span>
              </div>
              {s.tabs.map((t) => (
                <div key={t.sheetTabId} className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>{(t.rows['1'] ?? []).map((h, i) => <th key={i}>{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {Object.keys(t.rows).filter((k) => k !== '1').sort((a, b) => Number(a) - Number(b)).map((k) => (
                        <tr key={k}>
                          {(t.rows['1'] ?? []).map((_, ci) => {
                            const v = t.rows[k]?.[ci] ?? '';
                            return <td key={ci} className={v === '' ? 'cell-blank' : ''}>{v === '' ? '(blank)' : v}</td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* O01 / O02 Events & Create */}
      {tab === 'workspace' && (
        <div className="grid-2">
          {isLeadRole && <EventBuilder key={selectedClubId} clubId={selectedClubId} onPublished={async event=>{
            await onRefresh();setSelectedEventId(event.eventId);setTab('control');
            setMsg({tone:'success',text:'Published '+event.title+' · '+event.eventCode});
          }}/>}
          <div className="surface-block stack-12">
            <h2>Create independent club</h2>
            <p className="support-text" style={{ marginBottom: 0 }}>Starts as unverified student-run with restricted data collection.</p>
            <label htmlFor="new-club-name" className="field-label">Club name</label>
            <input id="new-club-name" className="field-input" value={newClubName} onChange={(e) => setNewClubName(e.target.value)} placeholder="Robotics Circle…" />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={async () => {
                const res = await apiCommand('createClub', { name: newClubName });
                setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                if (res.ok) {
                  setNewClubName('');
                  await onRefresh();
                }
              }}
            >
              Create club
            </button>

            <h3 style={{ marginTop: 12 }}>Existing events</h3>
            <div className="list-plain">
              {clubEvents.map((ev) => (
                <div key={ev.eventId} className="list-row">
                  <div>
                    <strong>{ev.title}</strong> <span className="pill">{ev.lifecycle}</span>
                    <div className="support-text tabular">{ev.eventCode} · {formatEventTime(ev.startAtMs, ev.timezone)}</div>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSelectedEventId(ev.eventId); setTab('control'); }}>Open</button>
                </div>
              ))}
            </div>

            {isLeadRole && selectedClubId && (
              <div style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }} className="stack-8">
                <h3>Emergency controls</h3>
                <p className="muted-text" style={{ marginBottom: 0 }}>
                  Stops new scans immediately while keeping existing receipts and reconciliation available.
                </p>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={async () => {
                      const res = await apiCommand('setEmergencyPause', { clubId: selectedClubId, scanningPaused: true, pauseReason: 'Coordinator paused scanning for incident check. Use the staffed help desk.' });
                      setMsg({ tone: res.ok ? 'waiting' : 'blocked', text: res.message });
                    }}
                  >
                    Pause global scanning
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      const res = await apiCommand('setEmergencyPause', { clubId: selectedClubId, scanningPaused: false });
                      setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                    }}
                  >
                    Resume scanning
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
