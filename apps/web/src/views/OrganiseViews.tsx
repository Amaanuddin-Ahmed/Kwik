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
  const [tab, setTab] = useState<OrgTab>(memberships.length > 0 ? 'control' : 'scanner');
  const [selectedClubId, setSelectedClubId] = useState<string>(clubs[0]?.clubId ?? '');
  const [selectedEventId, setSelectedEventId] = useState<string>('');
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
  const activeAssignment = assignments.find((a) => a.status === 'active') ?? null;
  const [scanInput, setScanInput] = useState('');
  const [scanMode, setScanMode] = useState<'entry' | 'exit'>('entry');
  const [lastOutcome, setLastOutcome] = useState<{ code: OutcomeCode; message: string; receiptSuffix?: string; phrase?: string } | null>(null);
  const [debounce] = useState(() => new ScannerDebounceController());

  // Event creator
  const [newTitle, setNewTitle] = useState('');
  const [newTemplate, setNewTemplate] = useState('registered_workshop');
  const [newVenue, setNewVenue] = useState('Auditorium');
  const [newClubName, setNewClubName] = useState('');
  const [inviteOut, setInviteOut] = useState<{ shortCode: string; inviteId: string } | null>(null);
  const [csvRoster, setCsvRoster] = useState('registration_ref,name,email,roll_number,institution_key\nREG-01,Asha Rao,asha@example.invalid,0017/CS,lakeside\nREG-02,Ravi Teja,ravi.cert@example.invalid,0042,meridian');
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

  async function loadEventDetails(eventId: string) {
    if (!eventId) return;
    const rep = await apiGet<{ report: EventReport }>(`/v1/events/${eventId}/report`);
    if (rep.ok && rep.data?.report) setReport(rep.data.report);

    if (isLeadRole) {
      const [st, cs, ig, sk] = await Promise.all([
        apiGet<{ assignments: AssignmentRecord[]; sessions: SessionRecord[] }>(`/v1/events/${eventId}/staff`),
        apiGet<{ cases: CaseRecord[] }>(`/v1/events/${eventId}/cases`),
        apiGet<{ integration: Record<string, unknown> | null; pendingJobsCount: number; failedJobsCount: number }>(`/v1/events/${eventId}/integration`),
        apiGet<{ spreadsheets: typeof sinks }>('/v1/dev/sinks'),
      ]);
      if (st.ok && st.data) {
        setStaff(st.data.assignments);
        setSessions(st.data.sessions);
      }
      if (cs.ok && cs.data) setCases(cs.data.cases);
      if (ig.ok && ig.data) setIntegration(ig.data.integration ? { ...ig.data.integration, pendingJobsCount: ig.data.pendingJobsCount, failedJobsCount: ig.data.failedJobsCount } : null);
      if (sk.ok && sk.data) setSinks(sk.data.spreadsheets);
    }
  }

  useEffect(() => {
    if (selectedEventId) void loadEventDetails(selectedEventId);
  }, [selectedEventId, tab, selectedMembership?.role]);

  async function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAssignment) return;
    debounce.rearm(false);
    const check = debounce.evaluateFrame([scanInput], Date.now());
    if (check.action === 'reject_invalid' || check.action === 'multi_code_warning') {
      setLastOutcome({ code: OUTCOME_CODES.INVALID_CODE, message: check.reason ?? 'This code cannot be used here.' });
      return;
    }
    const res = await apiCommand<{ receiptSuffix?: string; matchingPhrase?: string; sessionName?: string }>(
      'submitScan',
      {
        qrPayload: scanInput.trim(),
        assignmentId: activeAssignment.assignmentId,
        sessionId: activeAssignment.sessionIds[0] ?? '',
        gateId: activeAssignment.gateId,
        action: scanMode,
      },
      { operationId: newOperationId('scn'), deviceId: activeAssignment.deviceId }
    );
    setLastOutcome({
      code: res.code,
      message: res.message,
      receiptSuffix: res.data?.receiptSuffix,
      phrase: res.data?.matchingPhrase,
    });
    setScanInput('');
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
                <CountStat label="Pending approval" value={report.counts.pendingApprovals} />
                <CountStat label="Duplicates" value={report.counts.duplicates} />
                <CountStat label="Unresolved cases" value={report.counts.unresolvedReviews} />
                <CountStat label="Sheet delivered" value={report.counts.exportDelivered} note={report.counts.exportPending > 0 ? `${report.counts.exportPending} pending` : 'Up to date'} />
                <CountStat label="Devices closed" value={`${report.counts.devicesReportedSinceClose}/${report.counts.devicesTotalAssigned}`} />
                <CountStat label="Last reported offline" value={report.counts.lastReportedOfflinePending} note="Not a live total" />
              </div>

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
                <form onSubmit={handleScanSubmit} className="stack-12">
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
                  <button type="submit" className="btn btn-primary">Submit scan</button>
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
                    Your lane outcomes (never shows student contact details)
                  </div>
                  {scannerProjections.length === 0 ? (
                    <div style={{ fontSize: 14, color: 'var(--kwik-scanner-muted)' }}>No scans yet on this shift.</div>
                  ) : (
                    scannerProjections.slice(0, 6).map((p) => {
                      const h = getScannerPresentationHint(p.code);
                      return (
                        <div key={p.operationId} style={{ padding: '8px 0', borderBottom: '1px solid #24302B', display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14 }}>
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
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                if (!selectedEventId || sessions.length === 0) return;
                const res = await apiCommand<{ shortCode: string; inviteId: string }>('createInvite', {
                  eventId: selectedEventId,
                  sessionIds: [sessions[0]!.sessionId],
                  gateId: sessions[0]!.gates[0]?.gateId ?? 'west',
                  gateLabel: sessions[0]!.gates[0]?.label ?? 'West Hall door',
                  shiftLabel: 'Door shift',
                });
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
                    {ses.status !== 'cancelled' && (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={async () => {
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
            <div className="surface-block stack-12">
              <h2>Assisted desk entry (no phone)</h2>
              <p className="support-text" style={{ marginBottom: 0 }}>Records minimal event-only entry in lead review. Never creates a fake profile.</p>
              <label htmlFor="guest-name" className="field-label">Guest name</label>
              <input id="guest-name" className="field-input" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Speaker or guest name…" />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={async () => {
                  if (!sessions[0] || !guestName.trim()) return;
                  const res = await apiCommand('recordAssistedArrival', { eventId: selectedEventId, sessionId: sessions[0].sessionId, guestName });
                  setMsg({ tone: res.ok ? 'success' : 'blocked', text: res.message });
                  setGuestName('');
                  await loadEventDetails(selectedEventId);
                }}
              >
                Record assisted entry
              </button>
            </div>

            <div className="surface-block stack-12">
              <h2>Import optional roster CSV</h2>
              <label htmlFor="roster-csv" className="field-label">CSV content (no extra columns, leading zeros preserved)</label>
              <textarea id="roster-csv" className="field-textarea" value={csvRoster} onChange={(e) => setCsvRoster(e.target.value)} />
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    if (!sessions[0]) return;
                    const res = await apiCommand('importRoster', { eventId: selectedEventId, sessionId: sessions[0].sessionId, csv: csvRoster, previewOnly: true });
                    setMsg({ tone: res.ok ? 'waiting' : 'blocked', text: res.message });
                  }}
                >
                  Preview import
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!sessions[0]) return;
                    const res = await apiCommand('importRoster', { eventId: selectedEventId, sessionId: sessions[0].sessionId, csv: csvRoster, basisConfirmed: true });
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
          <StatusBanner
            tone="waiting"
            icon="warning"
            heading="Local test sink active (NOT real Google Sheets)"
            body="Real Google OAuth credentials are not configured locally. The durable outbox worker, rowMap reservation, timeout recovery, and reconciliation run against this isolated local test sink."
          />

          <div className="surface-block stack-12">
            <h2>Destination status & recovery</h2>
            <div className="support-text">
              Status: <strong>{String(integration?.['status'] ?? 'local_only')}</strong> · Sharing: <strong>{String(integration?.['sharingStatus'] ?? 'unknown')}</strong> · Pending jobs: <strong className="tabular">{String(integration?.['pendingJobsCount'] ?? 0)}</strong>
            </div>
            <div className="row-wrap">
              <button type="button" className="btn btn-primary btn-sm" onClick={async () => { const r = await apiCommand('retryDelivery', { eventId: selectedEventId }); setMsg({ tone: r.ok ? 'success' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                <Icon name="refresh" size={16} /> Process / retry export queue
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await apiCommand<{ summary: ReconciliationSummary }>('reconcileExport', { eventId: selectedEventId }); if (r.data?.summary) setReconcileResult(r.data.summary); setMsg({ tone: r.ok ? 'waiting' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                Reconcile sheet
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await apiCommand('rebuildManagedTab', { eventId: selectedEventId, confirm: true }); setMsg({ tone: r.ok ? 'success' : 'blocked', text: r.message }); await loadEventDetails(selectedEventId); }}>
                Rebuild clean tab
              </button>
              <button type="button" className="btn btn-quiet btn-sm" onClick={async () => { const r = await apiCommand('startGoogleOAuth', { eventId: selectedEventId, returnOrigin: window.location.origin }); setMsg({ tone: r.ok ? 'success' : 'waiting', text: r.message }); }}>
                Connect real Google account…
              </button>
            </div>

            {integration && typeof integration['spreadsheetId'] === 'string' && (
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
          <div className="surface-block stack-12">
            <h2>Create event</h2>
            <label htmlFor="ev-title" className="field-label">Event title</label>
            <input id="ev-title" className="field-input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Cloud Study Jam…" />
            <label htmlFor="ev-venue" className="field-label">Venue</label>
            <input id="ev-venue" className="field-input" value={newVenue} onChange={(e) => setNewVenue(e.target.value)} />
            <label htmlFor="ev-tpl" className="field-label">Template</label>
            <select id="ev-tpl" className="field-select" value={newTemplate} onChange={(e) => setNewTemplate(e.target.value)}>
              <option value="open_talk">Open talk (name only, offline provisional)</option>
              <option value="registered_workshop">Registered workshop (name + optional email)</option>
              <option value="lab">Restricted lab (30-seat hard cap, online only)</option>
              <option value="festival">Festival</option>
              <option value="hackathon_team">Hackathon / team event</option>
            </select>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedClubId || !newTitle.trim()}
              onClick={async () => {
                const res = await apiCommand<{ event: EventRecord }>('createEvent', {
                  clubId: selectedClubId,
                  title: newTitle,
                  venue: newVenue,
                  template: newTemplate,
                });
                if (res.ok && res.data?.event) {
                  const pub = await apiCommand('publishPolicy', { eventId: res.data.event.eventId });
                  setMsg({ tone: pub.ok ? 'success' : 'blocked', text: pub.message });
                  setNewTitle('');
                  await onRefresh();
                } else {
                  setMsg({ tone: 'blocked', text: res.message });
                }
              }}
            >
              Create & publish event
            </button>
          </div>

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
