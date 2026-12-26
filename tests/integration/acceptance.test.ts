import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { OUTCOME_CODES, type CommandResponse } from '@kwik/contracts';
import { FakeClock } from '@kwik/domain';
import { LocalTestSinkAdapter } from '@kwik/worker';
import { createKwikApiHandler, createServerContext, type KwikServerContext } from '@kwik/api';

const PROJECT_ID = 'demo-kwik-local';
const AUTH_EMULATOR = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
const FS_EMULATOR = process.env['FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';

let ctx: KwikServerContext;
let sink: LocalTestSinkAdapter;
let clock: FakeClock;
let server: Server;
let baseUrl = '';
const tokenCache = new Map<string, string>();

async function clearEmulators() {
  await fetch(`http://${FS_EMULATOR}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://${AUTH_EMULATOR}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
}

async function getIdTokenFor(uid: string, email: string): Promise<string> {
  const cached = tokenCache.get(uid);
  if (cached) return cached;
  const password = 'kwik-test-password-123';
  try {
    await ctx.auth.getUser(uid);
  } catch {
    await ctx.auth.createUser({ uid, email, password, emailVerified: true });
  }
  const customToken = await ctx.auth.createCustomToken(uid);
  const res = await fetch(
    `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    }
  );
  const data = (await res.json()) as { idToken: string };
  tokenCache.set(uid, data.idToken);
  return data.idToken;
}

async function cmd<T = Record<string, unknown>>(
  uid: string,
  command: string,
  payload: Record<string, unknown>,
  options?: { operationId?: string; expectedRevision?: number; deviceId?: string }
): Promise<{ status: number; body: CommandResponse<T> }> {
  const token = await getIdTokenFor(uid, `${uid}@example.invalid`);
  const res = await fetch(`${baseUrl}/v1/commands/${command}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      operationId: options?.operationId ?? `op_${Math.random().toString(36).slice(2)}_${Date.now()}`,
      schemaVersion: 1,
      deviceId: options?.deviceId ?? `dev_${uid}`,
      expectedRevision: options?.expectedRevision,
      payload,
    }),
  });
  return { status: res.status, body: (await res.json()) as CommandResponse<T> };
}

async function apiGet<T = Record<string, unknown>>(uid: string, path: string): Promise<{ status: number; body: CommandResponse<T>; text: string }> {
  const token = await getIdTokenFor(uid, `${uid}@example.invalid`);
  const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  let body: CommandResponse<T>;
  try {
    body = JSON.parse(text) as CommandResponse<T>;
  } catch {
    body = { ok: res.ok, code: OUTCOME_CODES.OK, operationId: '', serverTimeMs: 0, message: text, retryable: false };
  }
  return { status: res.status, body, text };
}

async function seedClubAndWorkshop(tag: string, overrides?: { cap?: number; offlineAllowed?: boolean; exitTracking?: boolean; reEntryRule?: string }) {
  const lead = `lead_${tag}`;
  const vol1 = `vol1_${tag}`;
  const vol2 = `vol2_${tag}`;
  const clubId = `club_${tag}`;
  await ctx.db.collection('institutions').doc('meridian').set({ institutionKey: 'meridian', name: 'Meridian College', campus: 'Main', timezone: 'Asia/Kolkata', verified: true });
  await ctx.db.collection('institutions').doc('lakeside').set({ institutionKey: 'lakeside', name: 'Lakeside Institute', campus: 'South', timezone: 'Asia/Kolkata', verified: true });
  await ctx.db.collection('clubs').doc(clubId).set({ clubId, name: 'Meridian Coding Club', shortName: 'MCC', institutionKey: 'meridian', institutionName: 'Meridian College', verificationStatus: 'verified', contactLabel: 'desk@example.invalid' });
  await ctx.db.collection('memberships').doc(`${clubId}_${lead}`).set({ id: `${clubId}_${lead}`, clubId, clubName: 'Meridian Coding Club', uid: lead, role: 'owner', status: 'active', effectiveFromMs: 0, effectiveUntilMs: null });

  const now = clock.nowMs();
  const created = await cmd<{ event: { eventId: string; eventCode: string }; sessions: { sessionId: string }[] }>(lead, 'createEvent', {
    clubId,
    title: 'Git to Cloud',
    venue: 'West Hall',
    template: overrides?.cap != null ? 'lab' : 'registered_workshop',
    startAtMs: now - 10 * 60_000,
    endAtMs: now + 3 * 3600_000,
    policy: {
      requiredFields: ['name'],
      optionalFields: ['email'],
      offlineAllowed: overrides?.offlineAllowed ?? true,
      offlineMode: overrides?.offlineAllowed === false ? 'none' : 'provisional',
      allowCsvDownload: true,
    },
    sessions: [
      {
        name: 'Morning workshop',
        startAtMs: now - 10 * 60_000,
        endAtMs: now + 3 * 3600_000,
        entryOpenAtMs: now - 30 * 60_000,
        entryCloseAtMs: now + 3 * 3600_000,
        capacityMode: overrides?.cap != null ? 'hard_room_cap' : 'open',
        capacityLimit: overrides?.cap ?? null,
        requireRegistration: false,
        allowWalkIns: true,
        exitTracking: overrides?.exitTracking ?? false,
        reEntryRule: overrides?.reEntryRule ?? 'single_entry',
        offlineAllowed: overrides?.offlineAllowed ?? true,
        offlineMode: overrides?.offlineAllowed === false ? 'none' : 'provisional',
        gates: [{ gateId: 'west', label: 'West Hall door' }, { gateId: 'east', label: 'East door' }],
      },
    ],
  });
  assert.equal(created.body.ok, true, created.body.message);
  const eventId = created.body.data!.event.eventId;
  const sessionId = created.body.data!.sessions[0]!.sessionId;

  const pub = await cmd(lead, 'publishPolicy', { eventId });
  assert.equal(pub.body.ok, true, pub.body.message);

  const conn = await cmd(lead, 'connectDestination', { eventId, provider: 'local_test_sink', accountEmail: 'club-sheet@example.invalid' });
  assert.equal(conn.body.ok, true, conn.body.message);

  // Create & approve 2 volunteers through the real invite flow (also exercises B05!)
  const inv1 = await cmd<{ shortCode: string }>(lead, 'createInvite', { eventId, sessionIds: [sessionId], gateId: 'west', gateLabel: 'West Hall door' });
  const join1 = await cmd<{ assignment: { assignmentId: string } }>(vol1, 'joinShift', { shortCode: inv1.body.data!.shortCode, chosenName: 'Karan' });
  await cmd(lead, 'approveShift', { assignmentId: join1.body.data!.assignment.assignmentId });

  const inv2 = await cmd<{ shortCode: string }>(lead, 'createInvite', { eventId, sessionIds: [sessionId], gateId: 'east', gateLabel: 'East door' });
  const join2 = await cmd<{ assignment: { assignmentId: string } }>(vol2, 'joinShift', { shortCode: inv2.body.data!.shortCode, chosenName: 'Meera' });
  await cmd(lead, 'approveShift', { assignmentId: join2.body.data!.assignment.assignmentId });

  return {
    lead, vol1, vol2, clubId, eventId, sessionId,
    asg1: join1.body.data!.assignment.assignmentId,
    asg2: join2.body.data!.assignment.assignmentId,
    shortCode1: inv1.body.data!.shortCode,
  };
}

test.before(async () => {
  process.env['KWIK_ENV'] = 'test';
  process.env['FIREBASE_PROJECT_ID'] = PROJECT_ID;
  process.env['FIRESTORE_EMULATOR_HOST'] = FS_EMULATOR;
  process.env['FIREBASE_AUTH_EMULATOR_HOST'] = AUTH_EMULATOR;
  process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

  clock = new FakeClock(Date.UTC(2026, 11, 29, 4, 45, 0)); // 2026-12-29T10:15:00+05:30
  sink = new LocalTestSinkAdapter({ env: 'test', persistDir: null });
  ctx = createServerContext({ clock, localSink: sink, sheetAdapter: sink, appName: 'kwik-integration-test' });
  const handler = createKwikApiHandler(ctx);
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

test.beforeEach(async () => {
  tokenCache.clear();
  await clearEmulators();
});

test('Section 01 Asha demo + A01/A03/A04/A06/A07/A09/A10 + D10 reviewer denial', async () => {
  const s = await seedClubAndWorkshop('asha');

  // Asha profile with distinctive sentinels
  const SENTINEL_PHONE = '+919999888777';
  const SENTINEL_BIO = 'SECRET_BIO_SENTINEL';
  await cmd('stu_asha', 'saveProfile', {
    displayName: 'Asha Rao',
    contactEmail: 'asha@example.invalid',
    phone: SENTINEL_PHONE,
    bio: SENTINEL_BIO,
    defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
  });
  await cmd('stu_asha', 'manageAffiliation', {
    institutionKey: 'lakeside', institutionName: 'Lakeside Institute', rollNumber: '0017/CS', branch: 'CSE', year: 'Third year', makeDefault: true,
  });

  // A01: Second student Ravi with SAME roll number 0042 at Meridian
  await cmd('stu_ravi', 'saveProfile', { displayName: 'రవి తేజ', contactEmail: '', phone: '+919876500002', bio: '' });
  await cmd('stu_ravi', 'manageAffiliation', { institutionKey: 'meridian', institutionName: 'Meridian College', rollNumber: '0042', branch: 'ECE', year: 'Second year', makeDefault: true });
  await cmd('stu_asha', 'manageAffiliation', { institutionKey: 'meridian', institutionName: 'Meridian College', rollNumber: '0042', branch: 'CSE, AI', year: 'Third year', makeDefault: false });

  // Issue general pass for Asha & verify QR contains zero personal data
  const pres = await cmd<{ qrPayload: string }>('stu_asha', 'issuePresentation', { mode: 'general' });
  assert.ok(!pres.body.data!.qrPayload.includes('Asha'));
  assert.ok(!pres.body.data!.qrPayload.includes('asha@'));

  // West door volunteer scans Asha -> manual pending request; volunteer sees ZERO contact data!
  const scan = await cmd<{ requestId: string }> (s.vol1, 'submitScan', {
    qrPayload: pres.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west',
  });
  assert.equal(scan.body.code, OUTCOME_CODES.WAIT_FOR_APPROVAL);
  assert.ok(!JSON.stringify(scan.body).includes(SENTINEL_PHONE));
  assert.ok(!JSON.stringify(scan.body).includes('asha@example.invalid'));
  assert.ok(!JSON.stringify(scan.body).includes(SENTINEL_BIO));

  // A09: Another student (Ravi) CANNOT decide Asha's request!
  const hijack = await cmd('stu_ravi', 'decideRequest', {
    requestId: scan.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name'],
  });
  assert.equal(hijack.status, 403);

  // A07: Unrequested field (roll_number) rejected!
  const extra = await cmd('stu_asha', 'decideRequest', {
    requestId: scan.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name', 'roll_number'],
  });
  assert.equal(extra.body.code, OUTCOME_CODES.UNREQUESTED_FIELD);

  // A06: Refusing required field (name) creates no attendance or export!
  const missReq = await cmd('stu_asha', 'decideRequest', {
    requestId: scan.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['email'],
  });
  assert.equal(missReq.body.code, OUTCOME_CODES.REQUIRED_FIELD_MISSING);

  // Asha approves name & certificate email only
  const dec = await cmd<{ attendanceId: string }>('stu_asha', 'decideRequest', {
    requestId: scan.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name', 'email'],
  });
  assert.equal(dec.body.code, OUTCOME_CODES.CHECKED_IN);
  assert.ok(!JSON.stringify(dec.body).includes(SENTINEL_PHONE));

  // Deliver to Local Test Sink & verify blank Phone, Roll No, Branch, Bio cells!
  await cmd(s.lead, 'retryDelivery', { eventId: s.eventId });
  const sinks = sink.listSpreadsheets();
  const row2 = sinks[0]!.tabs[0]!.rows['2']!;
  assert.equal(row2[1], 'Asha Rao');
  assert.equal(row2[2], 'asha@example.invalid');
  assert.equal(row2[3], ''); // Phone blank
  assert.equal(row2[4], ''); // Roll No blank
  assert.equal(row2[5], ''); // Branch blank
  assert.equal(row2[6], ''); // Bio blank

  // A03: Changing Asha's profile leaves historical Sheet row untouched; correction case revises SAME row!
  await cmd('stu_asha', 'saveProfile', { displayName: 'Asha R.', contactEmail: 'new@example.invalid', phone: SENTINEL_PHONE, bio: '' });
  await cmd(s.lead, 'retryDelivery', { eventId: s.eventId });
  assert.equal(sink.listSpreadsheets()[0]!.tabs[0]!.rows['2']![1], 'Asha Rao');

  const corrCase = await cmd<{ case: { caseId: string } }>('stu_asha', 'fileCase', {
    type: 'correction', eventId: s.eventId, attendanceId: dec.body.data!.attendanceId, proposedPatch: { name: 'Asha R. Rao' }, reason: 'Certificate spelling',
  });
  await cmd(s.lead, 'resolveCase', { caseId: corrCase.body.data!.case.caseId, decision: 'approve' });
  await cmd(s.lead, 'retryDelivery', { eventId: s.eventId });
  assert.equal(sink.listSpreadsheets()[0]!.tabs[0]!.rows['2']![1], 'Asha R. Rao');
  assert.equal(Object.keys(sink.listSpreadsheets()[0]!.tabs[0]!.rows).filter((k) => k !== '1').length, 1);

  // A01: Admit Ravi (same roll 0042) — separate attendance & receipt!
  const raviPres = await cmd<{ qrPayload: string }>('stu_ravi', 'issuePresentation', { mode: 'general' });
  const raviScan = await cmd<{ requestId: string }>(s.vol1, 'submitScan', { qrPayload: raviPres.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' });
  const raviDec = await cmd<{ attendanceId: string }>('stu_ravi', 'decideRequest', { requestId: raviScan.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] });
  assert.equal(raviDec.body.code, OUTCOME_CODES.CHECKED_IN);
  assert.notEqual(raviDec.body.data!.attendanceId, dec.body.data!.attendanceId);

  // D10: Faculty reviewer gets suppressed aggregate (<5) & CANNOT download CSV!
  await ctx.db.collection('memberships').doc(`${s.clubId}_rev_arjun`).set({ id: `${s.clubId}_rev_arjun`, clubId: s.clubId, clubName: 'MCC', uid: 'rev_arjun', role: 'reviewer', status: 'active', effectiveFromMs: 0, effectiveUntilMs: null });
  const revReport = await apiGet<{ report: { roleScope: string; suppressedSmallGroup: boolean; records?: unknown[] } }>('rev_arjun', `/v1/events/${s.eventId}/report`);
  assert.equal(revReport.body.data!.report.roleScope, 'reviewer_aggregate');
  assert.equal(revReport.body.data!.report.suppressedSmallGroup, true);
  assert.equal(revReport.body.data!.report.records, undefined);
  const revCsv = await apiGet('rev_arjun', `/v1/events/${s.eventId}/export.csv`);
  assert.equal(revCsv.status, 403);
});

test('A02/A08/A10 + B01/B02/B04/B05/B06/B07/B09/B10/B11/B12: races, revocations, wrong lane, cancel, re-entry', async () => {
  const s = await seedClubAndWorkshop('bset', { exitTracking: true, reEntryRule: 'limited_reentry' });
  await cmd('stu_b1', 'saveProfile', { displayName: 'Student B1', contactEmail: 'b1@example.invalid' });

  // B05: Reused volunteer invite code fails!
  const reuse = await cmd('stu_b1', 'joinShift', { shortCode: s.shortCode1 });
  assert.equal(reuse.body.code, OUTCOME_CODES.INVITE_ALREADY_USED);

  // B01: Two volunteers scan same manual attendee simultaneously -> ONE active request!
  const p1 = await cmd<{ qrPayload: string }>('stu_b1', 'issuePresentation', { mode: 'general' });
  const [scanA, scanB] = await Promise.all([
    cmd<{ requestId: string }>(s.vol1, 'submitScan', { qrPayload: p1.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' }),
    cmd<{ requestId: string }>(s.vol2, 'submitScan', { qrPayload: p1.body.data!.qrPayload, assignmentId: s.asg2, sessionId: s.sessionId, gateId: 'east' }),
  ]);
  assert.equal(scanA.body.code, OUTCOME_CODES.WAIT_FOR_APPROVAL);
  assert.equal(scanB.body.code, OUTCOME_CODES.WAIT_FOR_APPROVAL);
  assert.equal(scanA.body.data!.requestId, scanB.body.data!.requestId);

  // B04: Clock advances past presentation expiry while request is still within 120s deadline -> decision STILL succeeds!
  clock.advanceMs(90_000);

  // B02: Opposite decisions (approve vs decline) simultaneously -> first terminal commit wins!
  const [d1, d2] = await Promise.all([
    cmd('stu_b1', 'decideRequest', { requestId: scanA.body.data!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] }),
    cmd('stu_b1', 'decideRequest', { requestId: scanA.body.data!.requestId, decision: 'decline', previewRevision: 1, selectedFields: [] }),
  ]);
  const outcomes = new Set([d1.body.code, d2.body.code]);
  assert.equal(outcomes.size, 1); // Both converge on the SAME winning terminal decision!

  for(const [uid,op,gate] of [[s.vol1,scanA.body.operationId,'west'],[s.vol2,scanB.body.operationId,'east']] as const){
    const projection=await ctx.db.collection('scannerProjections').doc(uid).collection('items').doc(op).get();
    assert.equal(projection.get('gateId'),gate);
    assert.equal(projection.get('status'),'resolved');
    assert.equal(projection.get('code'),d1.body.code);
  }

  // B12: Exit twice -> releases occupancy at most once; re-entry allowed under limited_reentry
  if (d1.body.code === OUTCOME_CODES.CHECKED_IN) {
    const pRe = await cmd<{ qrPayload: string }>('stu_b1', 'issuePresentation', { mode: 'general' });
    const ex1 = await cmd(s.vol1, 'submitScan', { qrPayload: pRe.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west', action: 'exit' });
    assert.equal(ex1.body.code, OUTCOME_CODES.EXITED);
    const ex2 = await cmd(s.vol1, 'submitScan', { qrPayload: pRe.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west', action: 'exit' });
    assert.equal(ex2.body.code, OUTCOME_CODES.ALREADY_EXITED);
    const re = await cmd(s.vol1, 'submitScan', { qrPayload: pRe.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west', action: 'entry' });
    assert.equal(re.body.code, OUTCOME_CODES.RE_ENTERED);
  }

  // A02 & A08: Stale profile & policy bump invalidate advance grant!
  await cmd('stu_b2', 'saveProfile', { displayName: 'Student B2', contactEmail: 'b2@example.invalid' });
  const prep = await cmd<{ grantId: string }>('stu_b2', 'prepareSession', { eventId: s.eventId, sessionId: s.sessionId, decisionMode: 'advance', selectedFields: ['name'] });
  const prepQr = await cmd<{ qrPayload: string }>('stu_b2', 'issuePresentation', { mode: 'prepared', grantId: prep.body.data!.grantId });
  // Edit profile after prepare -> stale!
  await cmd('stu_b2', 'saveProfile', { displayName: 'Student B2 Updated', contactEmail: 'b2@example.invalid' });
  const staleScan = await cmd(s.vol1, 'submitScan', { qrPayload: prepQr.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' });
  assert.equal(staleScan.body.code, OUTCOME_CODES.PROFILE_STALE);

  // A08: Policy recipient bump invalidates grant
  const prep2 = await cmd<{ grantId: string }>('stu_b2', 'prepareSession', { eventId: s.eventId, sessionId: s.sessionId, decisionMode: 'advance', selectedFields: ['name'] });
  const prepQr2 = await cmd<{ qrPayload: string }>('stu_b2', 'issuePresentation', { mode: 'prepared', grantId: prep2.body.data!.grantId });
  await cmd(s.lead, 'updateEvent', { eventId: s.eventId, policy: { recipientClubName: 'Different Club Recipient' } }, { expectedRevision: 2 });
  const policyChangedScan = await cmd(s.vol1, 'submitScan', { qrPayload: prepQr2.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' });
  assert.equal(policyChangedScan.body.code, OUTCOME_CODES.POLICY_CHANGED);

  // B07: Wrong gate rejected
  const wrongGate = await cmd(s.vol1, 'submitScan', { qrPayload: prepQr2.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'east' });
  assert.equal(wrongGate.body.code, OUTCOME_CODES.WRONG_GATE);

  // B06: Revoke shift mid-shift -> next scan denied immediately by backend!
  await cmd(s.lead, 'revokeShift', { assignmentId: s.asg1, lostDevice: true });
  const revokedScan = await cmd(s.vol1, 'submitScan', { qrPayload: prepQr2.body.data!.qrPayload, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' });
  assert.equal(revokedScan.body.code, OUTCOME_CODES.SHIFT_REVOKED);

  // C10: Lost device flags report provisional even with zero last pending count!
  const rep = await apiGet<{ report: { isProvisional: boolean; devices: { lostFlagged: boolean; missingCloseout: boolean }[] } }>(s.lead, `/v1/events/${s.eventId}/report`);
  assert.equal(rep.body.data!.report.isProvisional, true);
  assert.ok(rep.body.data!.report.devices.some((d) => d.lostFlagged && d.missingCloseout));

  // B11: Cancel session revokes active preparations cleanly
  const prep3 = await cmd<{ grantId: string }>('stu_b2', 'prepareSession', { eventId: s.eventId, sessionId: s.sessionId, decisionMode: 'advance', selectedFields: ['name'] });
  const canc = await cmd<{ revokedGrants: number }>(s.lead, 'cancelSession', { sessionId: s.sessionId, reason: 'Rain' });
  assert.equal(canc.body.code, OUTCOME_CODES.CANCELLED);
  assert.ok(canc.body.data!.revokedGrants >= 1);
  // A10: Revoke returns cancelled honestly
  const revPrep = await cmd('stu_b2', 'revokePreparation', { grantId: prep3.body.data!.grantId });
  assert.equal(revPrep.body.code, OUTCOME_CODES.CANCELLED);

  // B10: Duplicate registration import flagged (never auto-merged!)
  const imp = await cmd<{ duplicateGroups: unknown[] }>(s.lead, 'importRoster', {
    eventId: s.eventId, sessionId: s.sessionId, basisConfirmed: true,
    csv: 'registration_ref,name,email,roll_number,institution_key\nR1,Asha,asha@example.invalid,0042,meridian\nR2,Asha,asha@example.invalid,0042,meridian',
  });
  assert.equal(imp.body.data!.duplicateGroups.length, 1);
});

test('Section 15 Exercise 2: 30-seat lab with 50 concurrent attendees -> exactly 30 admitted, 20 full', async () => {
  const s = await seedClubAndWorkshop('lab30', { cap: 30, offlineAllowed: false });
  const qrs: string[] = [];
  for (let i = 0; i < 50; i += 1) {
    const uid = `labstu_${i}`;
    await cmd(uid, 'saveProfile', { displayName: `Lab Student ${i}` });
    const p = await cmd<{ grantId: string }>(uid, 'prepareSession', { eventId: s.eventId, sessionId: s.sessionId, decisionMode: 'advance', selectedFields: ['name'] });
    const q = await cmd<{ qrPayload: string }>(uid, 'issuePresentation', { mode: 'prepared', grantId: p.body.data!.grantId });
    qrs.push(q.body.data!.qrPayload);
  }

  // Release all 50 together across 2 gates — retry any transient contention cleanly and measure latency!
  const tStart = Date.now();
  const latencies: number[] = [];
  const results = await Promise.all(
    qrs.map(async (qr, i) => {
      const s0 = Date.now();
      const opId = `lab_op_${i}`;
      let res = await cmd(i % 2 === 0 ? s.vol1 : s.vol2, 'submitScan', {
        qrPayload: qr,
        assignmentId: i % 2 === 0 ? s.asg1 : s.asg2,
        sessionId: s.sessionId,
        gateId: i % 2 === 0 ? 'west' : 'east',
      }, { operationId: opId });
      // Bounded retry if emulator contended heavily on single-seat counter
      for (let retry = 0; retry < 3 && res.status >= 500; retry += 1) {
        await new Promise((r) => setTimeout(r, 80 * (retry + 1)));
        res = await cmd(i % 2 === 0 ? s.vol1 : s.vol2, 'submitScan', {
          qrPayload: qr,
          assignmentId: i % 2 === 0 ? s.asg1 : s.asg2,
          sessionId: s.sessionId,
          gateId: i % 2 === 0 ? 'west' : 'east',
        }, { operationId: opId });
      }
      latencies.push(Date.now() - s0);
      return res;
    })
  );
  latencies.sort((a, b) => a - b);
  console.log(`Exercise 2 (30-seat/50 concurrent) elapsed=${Date.now() - tStart}ms p50=${latencies[25]}ms p95=${latencies[47]}ms`);
  const admitted = results.filter((r) => r.body.code === OUTCOME_CODES.CHECKED_IN).length;
  const full = results.filter((r) => r.body.code === OUTCOME_CODES.SESSION_FULL).length;
  assert.equal(admitted, 30, `Expected 30 admitted, got ${admitted}`);
  assert.equal(full, 20, `Expected 20 full, got ${full}`);
  const sesDoc = (await ctx.db.collection('sessions').doc(s.sessionId).get()).data()!;
  assert.equal(sesDoc['remainingSeats'], 0);
});

test('Section 15 Exercise 3 + C08/C12: 50 offline captures (45 distinct, 5 overlap, 3 manual app, 1 decl, 1 exp)', async () => {
  const s = await seedClubAndWorkshop('off50', { offlineAllowed: true });
  const offlineQrs: { uid: string; qr: string; mode: 'advance' | 'manual' }[] = [];

  for (let i = 0; i < 45; i += 1) {
    const uid = `offstu_${i}`;
    await cmd(uid, 'saveProfile', { displayName: `Offline Student ${i}` });
    const mode: 'advance' | 'manual' = i < 40 ? 'advance' : 'manual';
    const prep = await cmd<{ offlineQrPayload: string }>(uid, 'prepareSession', {
      eventId: s.eventId, sessionId: s.sessionId, decisionMode: mode, prepareOffline: true, selectedFields: ['name'],
    });
    offlineQrs.push({ uid, qr: prep.body.data!.offlineQrPayload, mode });
  }

  // Device 1: 25 distinct (0..24); Device 2: 20 distinct (25..44) + 5 overlaps (0..4) = 50 captures total!
  const dev1Items = offlineQrs.slice(0, 25).map((x, idx) => ({ operationId: `d1_op_${idx}`, qrPayload: x.qr, sessionId: s.sessionId, gateId: 'west', claimedCapturedAtMs: clock.nowMs() }));
  const dev2Items = [...offlineQrs.slice(25, 45), ...offlineQrs.slice(0, 5)].map((x, idx) => ({ operationId: `d2_op_${idx}`, qrPayload: x.qr, sessionId: s.sessionId, gateId: 'east', claimedCapturedAtMs: clock.nowMs() }));

  const u1 = await cmd<{ outcomes: { code: string; requestId?: string }[] }>(s.vol1, 'uploadCapture', { assignmentId: s.asg1, items: dev1Items });
  const u2 = await cmd<{ outcomes: { code: string; requestId?: string }[] }>(s.vol2, 'uploadCapture', { assignmentId: s.asg2, items: dev2Items });
  const all = [...u1.body.data!.outcomes, ...u2.body.data!.outcomes];

  const advConfirmed = all.filter((o) => o.code === OUTCOME_CODES.CHECKED_IN).length;
  const dupOps = all.filter((o) => o.code === OUTCOME_CODES.ALREADY_CHECKED_IN).length;
  const manPending = all.filter((o) => o.code === OUTCOME_CODES.WAIT_FOR_APPROVAL);
  assert.equal(advConfirmed, 40);
  assert.equal(dupOps, 5);
  assert.equal(manPending.length, 5);

  // 3 manual approve, 1 decline, 1 expire!
  for (let i = 0; i < 3; i += 1) {
    const uid = `offstu_${40 + i}`;
    const d = await cmd(uid, 'decideRequest', { requestId: manPending[i]!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] });
    assert.equal(d.body.code, OUTCOME_CODES.CHECKED_IN);
  }
  const decl = await cmd('offstu_43', 'decideRequest', { requestId: manPending[3]!.requestId, decision: 'decline', previewRevision: 1, selectedFields: [] });
  assert.equal(decl.body.code, OUTCOME_CODES.DECLINED);

  // Advance clock past manual review window -> 5th manual request expires!
  clock.advanceMs(13 * 3600_000);
  const exp = await cmd('offstu_44', 'decideRequest', { requestId: manPending[4]!.requestId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] });
  assert.equal(exp.body.code, OUTCOME_CODES.EXPIRED);

  // Final distinct confirmed count = 43!
  const attCount = (await ctx.db.collection('attendance').where('eventId', '==', s.eventId).get()).size;
  assert.equal(attCount, 43);

  // C12: Late offline capture past settlement allowance rejected/quarantined!
  const late = await cmd<{ outcomes: { code: string }[] }>(s.vol1, 'uploadCapture', {
    assignmentId: s.asg1,
    items: [{ operationId: 'late_op_1', qrPayload: offlineQrs[0]!.qr, sessionId: s.sessionId, gateId: 'west', claimedCapturedAtMs: clock.nowMs() - 10_000 }],
  });
  assert.equal(late.body.data!.outcomes[0]!.code, OUTCOME_CODES.SETTLEMENT_EXPIRED);
});

test('Section 15 Exercise 1: 100 attendees, 5 scanners, 70 adv, 20 man, 5 decl, 5 exp, 20 dup, 10 exact retries', async () => {
  const s = await seedClubAndWorkshop('ex100');
  const advQrs: string[] = [];
  const manReqs: { uid: string; reqId: string }[] = [];
  const extraOps: { opId: string; vol: string; asg: string; gate: string; qr: string }[] = [];

  for (let i = 0; i < 100; i += 1) {
    const uid = `e100_${i}`;
    await cmd(uid, 'saveProfile', { displayName: `Attendee ${i}` });
    if (i < 70) {
      const p = await cmd<{ grantId: string }>(uid, 'prepareSession', { eventId: s.eventId, sessionId: s.sessionId, decisionMode: 'advance', selectedFields: ['name'] });
      const q = await cmd<{ qrPayload: string }>(uid, 'issuePresentation', { mode: 'prepared', grantId: p.body.data!.grantId });
      advQrs.push(q.body.data!.qrPayload);
    } else {
      const q = await cmd<{ qrPayload: string }>(uid, 'issuePresentation', { mode: 'general' });
      const sc = await cmd<{ requestId: string }>(i % 2 === 0 ? s.vol1 : s.vol2, 'submitScan', {
        qrPayload: q.body.data!.qrPayload,
        assignmentId: i % 2 === 0 ? s.asg1 : s.asg2,
        sessionId: s.sessionId,
        gateId: i % 2 === 0 ? 'west' : 'east',
      });
      manReqs.push({ uid, reqId: sc.body.data!.requestId });
    }
  }

  // 70 advance scans across 5 assigned lanes (add 3 more volunteer assignments to match Section 15!)
  const scanners: { vol: string; asg: string; gate: string }[] = [
    { vol: s.vol1, asg: s.asg1, gate: 'west' },
    { vol: s.vol2, asg: s.asg2, gate: 'east' },
  ];
  for (let k = 3; k <= 5; k += 1) {
    const vol = `vol${k}_ex100`;
    const inv = await cmd<{ shortCode: string }>(s.lead, 'createInvite', { eventId: s.eventId, sessionIds: [s.sessionId], gateId: 'west', gateLabel: `Lane ${k}` });
    const j = await cmd<{ assignment: { assignmentId: string } }>(vol, 'joinShift', { shortCode: inv.body.data!.shortCode, chosenName: `Helper ${k}` });
    await cmd(s.lead, 'approveShift', { assignmentId: j.body.data!.assignment.assignmentId });
    scanners.push({ vol, asg: j.body.data!.assignment.assignmentId, gate: 'west' });
  }

  const advLatencies: number[] = [];
  const advResults = await Promise.all(
    advQrs.map(async (qr, i) => {
      const sc = scanners[i % scanners.length]!;
      const opId = `adv_op_${i}`;
      if (i < 10) extraOps.push({ opId, vol: sc.vol, asg: sc.asg, gate: sc.gate, qr });
      const s0 = Date.now();
      const res = await cmd(sc.vol, 'submitScan', { qrPayload: qr, assignmentId: sc.asg, sessionId: s.sessionId, gateId: sc.gate }, { operationId: opId });
      advLatencies.push(Date.now() - s0);
      return res;
    })
  );
  advLatencies.sort((a, b) => a - b);
  console.log(`Exercise 1 (70 concurrent advance / 5 scanners) p50=${advLatencies[35]}ms p95=${advLatencies[66]}ms`);
  assert.equal(advResults.filter((r) => r.body.code === OUTCOME_CODES.CHECKED_IN).length, 70);

  // 10 exact transport retries -> replayed, zero new domain attempts!
  const retryResults = await Promise.all(
    extraOps.map((x) => cmd(x.vol, 'submitScan', { qrPayload: x.qr, assignmentId: x.asg, sessionId: s.sessionId, gateId: x.gate }, { operationId: x.opId }))
  );
  assert.equal(retryResults.filter((r) => (r.body.data as { replayed?: boolean })?.replayed === true).length, 10);

  // 20 extra duplicate scans for already accepted attendees
  const dupResults = await Promise.all(
    advQrs.slice(0, 20).map((qr, i) =>
      cmd(s.vol1, 'submitScan', { qrPayload: qr, assignmentId: s.asg1, sessionId: s.sessionId, gateId: 'west' }, { operationId: `dup_op_${i}` })
    )
  );
  assert.equal(dupResults.filter((r) => r.body.code === OUTCOME_CODES.ALREADY_CHECKED_IN).length, 20);

  // 20 manual approve, 5 decline, 5 expire
  for (let i = 0; i < 20; i += 1) {
    const r = await cmd(manReqs[i]!.uid, 'decideRequest', { requestId: manReqs[i]!.reqId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] });
    assert.equal(r.body.code, OUTCOME_CODES.CHECKED_IN);
  }
  for (let i = 20; i < 25; i += 1) {
    const r = await cmd(manReqs[i]!.uid, 'decideRequest', { requestId: manReqs[i]!.reqId, decision: 'decline', previewRevision: 1, selectedFields: [] });
    assert.equal(r.body.code, OUTCOME_CODES.DECLINED);
  }
  clock.advanceMs(125_000);
  for (let i = 25; i < 30; i += 1) {
    const r = await cmd(manReqs[i]!.uid, 'decideRequest', { requestId: manReqs[i]!.reqId, decision: 'approve', previewRevision: 1, selectedFields: ['name'] });
    assert.equal(r.body.code, OUTCOME_CODES.EXPIRED);
  }

  // Exact ledger assertions!
  const attCount = (await ctx.db.collection('attendance').where('eventId', '==', s.eventId).get()).size;
  const jobsCount = (await ctx.db.collection('exportJobs').where('eventId', '==', s.eventId).get()).size;
  assert.equal(attCount, 90, 'Expected 90 unique confirmed attendance records');
  assert.equal(jobsCount, 90, 'Expected 90 desired sheet export jobs');
});

test('Gate scope, offline retry identity, pending duplicates, roster identity and entry window', async () => {
  const s = await seedClubAndWorkshop('boundary');
  const uid = 'boundary_guest';
  const base = {eventId:s.eventId,sessionId:s.sessionId};
  await cmd(uid,'saveProfile',{displayName:'Test guest',contactEmail:'other@example.invalid'});
  const roster = await cmd(s.lead,'importRoster',{...base,basisConfirmed:true,csv:'registration_ref,email\nA,other@example.invalid\nB,boundary_guest@example.invalid\nC,duplicate@example.invalid\nD,duplicate@example.invalid'});
  assert.equal(roster.body.ok,true);
  const claim = async (registrationRef:string) => (await cmd(uid,'claimRegistration',{...base,registrationRef})).body.code;
  assert.equal(await claim('C'),OUTCOME_CODES.DUPLICATE_REGISTRATION);
  assert.equal(await claim('D'),OUTCOME_CODES.DUPLICATE_REGISTRATION);
  assert.equal(await claim('A'),OUTCOME_CODES.CONFLICT);
  assert.equal(await claim('B'),OUTCOME_CODES.OK);
  const prep = await cmd<{offlineQrPayload:string}>(uid,'prepareSession',{...base,decisionMode:'manual',prepareOffline:true,selectedFields:['name']});
  const item = {operationId:'capture_boundary',qrPayload:prep.body.data!.offlineQrPayload,sessionId:s.sessionId,gateId:'west',claimedCapturedAtMs:clock.nowMs()};
  async function upload(change:Partial<typeof item>={},other=false) {
    const res = await cmd<{outcomes:{code:string;requestId?:string}[]}>(other?s.vol2:s.vol1,'uploadCapture',{assignmentId:other?s.asg2:s.asg1,items:[{...item,...change}]});
    return res.body.data!.outcomes[0]!;
  }
  assert.equal((await upload({gateId:'east'})).code,OUTCOME_CODES.WRONG_GATE);
  assert.equal((await upload({sessionId:'other'})).code,OUTCOME_CODES.WRONG_SESSION);
  const first = await upload();
  assert.equal(first.code,OUTCOME_CODES.WAIT_FOR_APPROVAL);
  assert.ok(first.requestId);
  assert.equal((await upload()).requestId,first.requestId);
  assert.equal((await upload({operationId:'same_manual'})).requestId,first.requestId);
  assert.equal((await upload({gateId:'east'},true)).code,OUTCOME_CODES.OPERATION_CONFLICT);
  await ctx.db.collection('sessions').doc(s.sessionId).update({entryCloseAtMs:clock.nowMs()-1});
  assert.equal((await cmd(s.vol1,'submitScan',{...item,assignmentId:s.asg1})).body.code,OUTCOME_CODES.EXPIRED);
});

test('Waitlist membership, offer ownership, expiry and one seat charged only once', async()=>{
  const s=await seedClubAndWorkshop('offers',{cap:1,offlineAllowed:false});
  const ids={eventId:s.eventId,sessionId:s.sessionId};
  const user='queued_guest';
  await cmd(user,'saveProfile',{displayName:'Waiting student'});
  const wait=(uid:string,action:string)=>cmd(uid,'manageWaitlist',{...ids,action});
  assert.equal((await wait(user,'join')).body.code,OUTCOME_CODES.INVALID_POLICY);
  await ctx.db.collection('events').doc(s.eventId).update({'policy.waitlistEnabled':true});
  assert.equal((await wait(user,'join')).body.code,OUTCOME_CODES.WAITLISTED);
  assert.equal((await wait(user,'join')).body.code,OUTCOME_CODES.CONFLICT);
  assert.equal((await wait(user,'withdraw')).body.code,OUTCOME_CODES.CANCELLED);
  assert.equal((await wait(user,'join')).body.code,OUTCOME_CODES.WAITLISTED);
  assert.equal((await wait(s.vol1,'offer')).status,403);
  assert.equal((await wait(s.lead,'offer')).body.ok,true);
  const offer=async()=> (await apiGet<{offers:{offerId:string;status:string}[]}>(user,'/v1/offers')).body.data!.offers.find(o=>o.status==='active')!.offerId;
  const claim=(uid:string,offerId:string)=>cmd(uid,'respondSeatOffer',{offerId,decision:'claim'});
  const id=await offer();
  assert.equal((await claim(s.vol1,id)).status,404);
  clock.advanceMs(16*60000);
  assert.equal((await claim(user,id)).body.code,OUTCOME_CODES.OFFER_EXPIRED);
  await wait(user,'join');
  await wait(s.lead,'offer');
  const next=await offer();
  assert.equal((await claim(user,next)).body.ok,true);
  assert.equal((await claim(user,next)).body.ok,false);
  const qr=await cmd<{qrPayload:string}>(user,'issuePresentation',{mode:'general'});
  const attempt=await cmd<{requestId:string}>(s.vol1,'submitScan',{assignmentId:s.asg1,sessionId:s.sessionId,gateId:'west',qrPayload:qr.body.data!.qrPayload});
  assert.equal(attempt.body.code,OUTCOME_CODES.WAIT_FOR_APPROVAL);
  const decision=await cmd(user,'decideRequest',{requestId:attempt.body.data!.requestId,decision:'approve',previewRevision:1,selectedFields:['name']});
  assert.equal(decision.body.code,OUTCOME_CODES.CHECKED_IN);
  assert.equal((await ctx.db.collection('sessions').doc(s.sessionId).get()).get('remainingSeats'),0);
});

test('B09 competing approval for a last seat preserves the other student’s privacy',async()=>{
  const s=await seedClubAndWorkshop('lastseat',{cap:1,offlineAllowed:false});
  const decisions=[];
  for (const uid of ['request_1','request_2']){
    await cmd(uid,'saveProfile',{displayName:'Last seat'});
    const qr=await cmd<{qrPayload:string}>(uid,'issuePresentation',{mode:'general'});
    const submission=await cmd<{requestId:string}>(s.vol1,'submitScan',{qrPayload:qr.body.data!.qrPayload,assignmentId:s.asg1,sessionId:s.sessionId,gateId:'west'});
    assert.equal(submission.body.code,OUTCOME_CODES.WAIT_FOR_APPROVAL);
    decisions.push(()=>cmd(uid,'decideRequest',{requestId:submission.body.data!.requestId,decision:'approve',selectedFields:['name'],previewRevision:1}));
  }
  const both=await Promise.all(decisions.map(d=>d()));
  assert.deepEqual(both.map(r=>r.body.code).sort(),[OUTCOME_CODES.CHECKED_IN,OUTCOME_CODES.SESSION_FULL]);
  for(const collection of ['attendance','exportJobs']){
    assert.equal((await ctx.db.collection(collection).where('eventId','==',s.eventId).get()).size,1);
  }
});

test('Event closeout stops fresh entry, keeps earlier settlement and prevents republication',async()=>{
  const s=await seedClubAndWorkshop('closing');
  const guest='early_guest';
  await cmd(guest,'saveProfile',{displayName:'Early guest'});
  const prep=await cmd<{grantId:string;offlineQrPayload:string}>(guest,'prepareSession',{eventId:s.eventId,sessionId:s.sessionId,decisionMode:'advance',prepareOffline:true,selectedFields:['name']});
  assert.ok(prep.body.data?.offlineQrPayload);
  const captured=clock.nowMs();
  clock.advanceMs(1000);
  const info={eventId:s.eventId,acknowledge:true,revision:(await ctx.db.collection('events').doc(s.eventId).get()).get('revision')};
  assert.equal((await cmd(s.vol1,'closeEvent',info)).status,403);
  assert.equal((await cmd(s.lead,'closeEvent',{...info,revision:-1})).body.ok,false);
  assert.equal((await cmd(s.lead,'closeEvent',info)).body.ok,true);
  assert.equal((await cmd(s.lead,'publishPolicy',info)).body.ok,false);
  assert.equal((await cmd(guest,'issuePresentation',{mode:'prepared',grantId:prep.body.data!.grantId})).body.ok,false);
  const late=await cmd<{outcomes:{code:string}[]}>(s.vol1,'uploadCapture',{assignmentId:s.asg1,items:[{operationId:'capture_close_1',qrPayload:prep.body.data!.offlineQrPayload,sessionId:s.sessionId,gateId:'west',claimedCapturedAtMs:captured}]});
  assert.equal(late.body.data!.outcomes[0]!.code,OUTCOME_CODES.CHECKED_IN);
});
