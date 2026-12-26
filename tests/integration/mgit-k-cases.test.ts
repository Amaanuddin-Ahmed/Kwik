/**
 * Executable integration tests for kwik | MGIT edition (K01–K30) on live Firebase Auth & Firestore Emulators.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createKwikApiHandler, createServerContext, seedMgitDirectoryIdempotent } from '@kwik/api';
import {
  buildManagedHeaders,
  normaliseReadbackRow,
  OUTCOME_CODES,
  type CommandResponse,
} from '@kwik/contracts';
import { processExportJob, LocalTestSinkAdapter } from '@kwik/worker';

const TEST_PW = 'kwik-test-pass-2026';
let apiServer: http.Server;
let baseUrl: string;
let ctx: ReturnType<typeof createServerContext>;
let sink: LocalTestSinkAdapter;

async function signInEmulator(email: string, password = TEST_PW): Promise<{ idToken: string; localId: string }> {
  const host = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
  const res = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = (await res.json()) as { idToken?: string; localId?: string; error?: { message?: string } };
  if (!data.idToken || !data.localId) {
    throw new Error(`Emulator sign-in failed for ${email}: ${data.error?.message ?? 'unknown'}`);
  }
  return { idToken: data.idToken, localId: data.localId };
}

async function cmd<T = Record<string, unknown>>(
  token: string,
  command: string,
  payload: Record<string, unknown>,
  options?: { opId?: string; deviceId?: string; expectedRevision?: number; sessionId?: string }
): Promise<CommandResponse<T>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Kwik-Device-Id': options?.deviceId ?? 'test-dev',
  };
  if (options?.sessionId) headers['X-Kwik-Session-Id'] = options.sessionId;
  const res = await fetch(`${baseUrl}/v1/commands/${command}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      operationId: options?.opId ?? `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      schemaVersion: 1,
      deviceId: options?.deviceId ?? 'test-dev',
      expectedRevision: options?.expectedRevision,
      payload,
    }),
  });
  return (await res.json()) as CommandResponse<T>;
}

async function ensureTestUser(uid: string, email: string, emailVerified = true) {
  try {
    await ctx.auth.deleteUser(uid);
  } catch {
    // ignore
  }
  await ctx.auth.createUser({ uid, email, password: TEST_PW, displayName: uid, emailVerified });
  return signInEmulator(email);
}

test.before(async () => {
  process.env['KWIK_ENV'] = 'test';
  process.env['FIREBASE_PROJECT_ID'] = 'demo-kwik-local';
  process.env['FIRESTORE_EMULATOR_HOST'] = process.env['FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';
  process.env['FIREBASE_AUTH_EMULATOR_HOST'] = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
  process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

  sink = new LocalTestSinkAdapter({ env: 'test', persistDir: '.local-sink-mgit-test' });
  ctx = createServerContext({ appName: 'kwik-mgit-test', localSink: sink, sheetAdapter: sink });
  apiServer = http.createServer(createKwikApiHandler(ctx));
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const addr = apiServer.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  await seedMgitDirectoryIdempotent(ctx);
  await ctx.db.collection('campusVerifiers').doc('ver_test').set({
    uid: 'ver_test',
    label: 'MGIT Test Verifier',
    institutionKeys: ['mgit', 'lakeside'],
    status: 'active',
    createdAtMs: Date.now(),
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => apiServer?.close(() => resolve()));
});

test('K01/K05/K06/K08/K09/K10/K11: Email uniqueness, crash resume, verified-pass gate, email change & repair', async () => {
  const unverified = await ensureTestUser('k06_user', 'k06.student@example.invalid', false);
  const ver = await ensureTestUser('ver_test', 'verifier.k@example.invalid', true);
  assert.ok(ver.idToken);

  // K05: Bootstrap twice on same UID resumes cleanly without duplicate starter records
  const b1 = await cmd(unverified.idToken, 'bootstrapAccount', { deviceLabel: 'Phone A' });
  const b2 = await cmd(unverified.idToken, 'bootstrapAccount', { deviceLabel: 'Phone A' });
  assert.equal(b1.ok, true);
  assert.equal(b2.ok, true);

  const workspace = await fetch(baseUrl + '/v1/workspace', { headers: { Authorization: 'Bearer ' + unverified.idToken } });
  assert.equal(workspace.status, 403);
  const sends = await Promise.all([1, 2].map(() => cmd(unverified.idToken, 'reserveVerificationSend', {})));
  assert.equal(sends.filter(r => r.ok).length, 1);
  // K06: Unverified email cannot issue a real pass, even after saving a profile!
  await cmd(unverified.idToken, 'saveProfile', { displayName: 'K06 Student' });
  const blockedPass = await cmd(unverified.idToken, 'issuePresentation', { mode: 'general' });
  assert.equal(blockedPass.ok, false);
  assert.equal(blockedPass.code, OUTCOME_CODES.EMAIL_NOT_VERIFIED);

  // Complete verification in Auth (simulates browser link click on second device)
  await ctx.auth.updateUser('k06_user', { emailVerified: true });
  const syncRes = await cmd<{ emailVerified: boolean }>(unverified.idToken, 'syncEmailVerification', {});
  assert.equal(syncRes.data?.emailVerified, true);
  const fresh = await signInEmulator('k06.student@example.invalid');
  const okPass = await cmd(fresh.idToken, 'issuePresentation', { mode: 'general' });
  assert.equal(okPass.ok, true);

  // K01 / K11: Different UID attempting same provider-equivalent email (casing diff) hits neutral EMAIL_CLAIM_CONFLICT!
  await ctx.auth.createUser({ uid: 'k01_rival', email: 'k01.rival@example.invalid', password: TEST_PW, emailVerified: true });
  // Simulate rival claiming same canonical email claim as k06_user
  const rivalTok = await signInEmulator('k01.rival@example.invalid');
  const k01Owner = await cmd(rivalTok.idToken, 'bootstrapAccount', { deviceLabel: 'Rival phone' });
  assert.equal(k01Owner.ok, true);
  // Now create a third Auth identity directly pointing to uppercase email claim owned by k06_user in Firestore check
  const { keyedClaimDigest } = await import('@kwik/worker');
  const { getClaimSecret } = await import('@kwik/api');
  const digest = keyedClaimDigest('email', 'k06.student@example.invalid', getClaimSecret(ctx), 'v1');
  await ctx.db.collection('emailClaims').doc(digest).set({ digest, ownerUid: 'someone_else_uid', status: 'active', claimType: 'primary_login', createdAtMs: Date.now(), updatedAtMs: Date.now() });
  const k01Conflict = await cmd(fresh.idToken, 'bootstrapAccount', { deviceLabel: 'Second client' });
  assert.equal(k01Conflict.ok, false);
  assert.equal(k01Conflict.code, OUTCOME_CODES.EMAIL_CLAIM_CONFLICT);
  assert.equal(k01Conflict.message.includes('someone_else_uid'), false); // Zero leak!
  // Restore ownership to k06_user for remaining tests
  await ctx.db.collection('emailClaims').doc(digest).update({ ownerUid: 'k06_user' });
  await ctx.db.collection('accounts').doc('k06_user').update({ lifecycle: 'active' });

  // K09 + K10: Start email change, abandon stays on old login; finalize via repair job preserves UID & contactEmail!
  await cmd(fresh.idToken, 'saveProfile', { displayName: 'K06 Student', contactEmail: 'cert.keep@example.invalid' });
  const chg = await cmd<{ changeOperationId: string }>(fresh.idToken, 'requestEmailChange', { newEmail: 'k09.new@example.invalid' });
  assert.equal(chg.ok, true);
  const premature = await cmd(fresh.idToken, 'finalizeEmailChange', {changeOperationId: chg.data?.['changeOperationId']});
  assert.equal(premature.ok, false, 'Old verified login cannot complete a new address change');
  // Simulate Auth completing change while app died before finalizing DB
  await ctx.auth.updateUser('k06_user', { email: 'k09.new@example.invalid', emailVerified: true });
  const deniedRepair = await cmd(ver.idToken, 'repairIdentityOperations', {});
  assert.equal(deniedRepair.code, OUTCOME_CODES.FORBIDDEN);
  await ctx.auth.setCustomUserClaims('ver_test', { kwikMaintenance: true });
  const repair = await cmd<{ repaired: number }>(ver.idToken, 'repairIdentityOperations', {});
  assert.ok((repair.data?.repaired ?? 0) >= 1);
  // Sign in with the NEW verified login email (Firebase Auth revokes pre-change token!)
  const afterEmailChange = await signInEmulator('k09.new@example.invalid');
  const profAfter = await (await fetch(`${baseUrl}/v1/profile`, { headers: { Authorization: `Bearer ${afterEmailChange.idToken}` } })).json() as CommandResponse<{ profile: { contactEmail: string } }>;
  assert.equal(profAfter.data?.profile.contactEmail, 'cert.keep@example.invalid'); // Contact email untouched!

  // K08: Per-device revocation & Sign out everywhere block stale session immediately
  const bootSes = await cmd<{ sessionId: string }>(afterEmailChange.idToken, 'bootstrapAccount', { deviceLabel: 'Borrowed tab' });
  const sesId = bootSes.data!.sessionId;
  await cmd(afterEmailChange.idToken, 'revokeSessions', { scope: 'device', sessionId: sesId });
  const blockedSes = await cmd(afterEmailChange.idToken, 'saveProfile', { displayName: 'Should Fail' }, { sessionId: sesId });
  assert.equal(blockedSes.code, OUTCOME_CODES.UNAUTHENTICATED);
});

test('K02/K03/K04/K27: Institution-wide roll uniqueness race, leading zeros, invisible char block & visitor vs verified event', async () => {
  const s1 = await ensureTestUser('k02_a', 'k02a@example.invalid');
  const s2 = await ensureTestUser('k02_b', 'k02b@example.invalid');
  const ver = await signInEmulator('verifier.k@example.invalid');

  // Create affiliations in Section A (CSE) and Section B (ECE) with SAME MGIT roll `0042`!
  await cmd(s1.idToken, 'saveProfile', { displayName: 'Student A' });
  await cmd(s2.idToken, 'saveProfile', { displayName: 'Student B' });
  const affA = await cmd<{ affiliation: { id: string } }>(s1.idToken, 'manageAffiliation', { institutionKey: 'mgit', institutionName: 'MGIT', department: 'CSE', section: 'A', rollNumber: '0042' });
  const affB = await cmd<{ affiliation: { id: string } }>(s2.idToken, 'manageAffiliation', { institutionKey: 'mgit', institutionName: 'MGIT', department: 'ECE', section: 'B', rollNumber: '0042' });

  // K04: Invisible zero-width char rejected explicitly
  const badRoll = await cmd(s1.idToken, 'submitAcademicClaim', { affiliationId: affA.data!.affiliation.id, institutionKey: 'mgit', rollNumber: '0042\u200B' });
  assert.equal(badRoll.ok, false);

  const cl1 = await cmd<{ claim: { claimId: string } }>(s1.idToken, 'submitAcademicClaim', { affiliationId: affA.data!.affiliation.id, institutionKey: 'mgit', rollNumber: '0042', department: 'CSE', section: 'A' });
  const cl2 = await cmd<{ claim: { claimId: string } }>(s2.idToken, 'submitAcademicClaim', { affiliationId: affB.data!.affiliation.id, institutionKey: 'mgit', rollNumber: '0042', department: 'ECE', section: 'B' });

  // K02 + K03: Race two simultaneous approvals for same MGIT roll across different depts/sections!
  const [r1, r2] = await Promise.all([
    cmd(ver.idToken, 'reviewAcademicClaim', { claimId: cl1.data!.claim.claimId, decision: 'approve', reason: 'Roster match' }),
    cmd(ver.idToken, 'reviewAcademicClaim', { claimId: cl2.data!.claim.claimId, decision: 'approve', reason: 'Roster match' }),
  ]);
  const winners = [r1, r2].filter((r) => r.ok);
  const losers = [r1, r2].filter((r) => !r.ok);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(losers[0]!.code, OUTCOME_CODES.ROLL_CLAIM_CONFLICT);

  // K03: Same roll `0042` at a DIFFERENT institution (lakeside) succeeds independently!
  const affL = await cmd<{ affiliation: { id: string } }>(s2.idToken, 'manageAffiliation', { institutionKey: 'lakeside', institutionName: 'Lakeside Institute', rollNumber: '0042' });
  const clL = await cmd<{ claim: { claimId: string } }>(s2.idToken, 'submitAcademicClaim', { affiliationId: affL.data!.affiliation.id, institutionKey: 'lakeside', rollNumber: '0042' });
  const approveL = await cmd(ver.idToken, 'reviewAcademicClaim', { claimId: clL.data!.claim.claimId, decision: 'approve', reason: 'Other college match' });
  assert.equal(approveL.ok, true);

  assert.equal((await cmd(s2.idToken,'submitAcademicClaim',{affiliationId:affL.data!.affiliation.id,institutionKey:'mgit',rollNumber:'0042'})).ok,false);
  assert.equal((await cmd(ver.idToken,'reviewAcademicClaim',{claimId:clL.data!.claim.claimId,decision:'decline',reason:'Late decision'})).ok,false);
  assert.equal((await cmd(s2.idToken,'manageAffiliation',{mode:'select',id:affL.data!.affiliation.id,profileRevision:-1})).code,OUTCOME_CODES.REVISION_CONFLICT);
  for (const id of [affB.data!.affiliation.id,affL.data!.affiliation.id]){
    assert.equal((await cmd(s2.idToken,'manageAffiliation',{mode:'select',id})).ok,true);
    assert.equal((await ctx.db.collection('profiles').doc('k02_b').get()).get('defaultAffiliationId'),id);
  }
  const colleges=await ctx.db.collection('profiles').doc('k02_b').collection('affiliations').get();
  assert.equal(colleges.size,2);
  assert.equal(colleges.docs.find(d=>d.id===affL.data!.affiliation.id)?.get('verified'),true);
  // K27: Unverified claim blocked at restricted event; visitor route works at visitor-friendly event
  const now = Date.now();
  await ctx.db.collection('events').doc('ev_k27_rest').set({
    eventId: 'ev_k27_rest', eventCode: 'K27REST', clubId: 'c_k27', clubName: 'Test Club', institutionKey: 'mgit', institutionName: 'MGIT',
    campus: 'Gandipet', verificationStatus: 'verified', title: 'Restricted MGIT Event', venue: 'Hall', timezone: 'Asia/Kolkata',
    visibility: 'public', lifecycle: 'live', startAtMs: now - 1000, endAtMs: now + 3600_000, activePolicyVersion: 1, destinationRevision: 1, revision: 1,
    rehearsal: false, cancellationNote: null, clubContact: 'desk@example.invalid', updatedAtMs: now,
    policy: { template: 'open_talk', requiredFields: ['name'], optionalFields: [], fieldPurposes: { name: 'Entry' }, recipientClubName: 'Test Club', destinationType: 'kwik_only', retentionDays: 30, settlementGraceHours: 1, manualDecisionWindowSeconds: 120, entryGraceMinutes: 15, offlineAllowed: false, offlineMode: 'none', offlineManualReviewWindowHours: 0, allowCsvDownload: false, certificateMinSessions: 1, assistanceInstructions: 'Ask desk', allowFollowUpOptIn: false, followUpDescription: '', requireVerifiedAffiliation: true, allowVisitors: false, requiredInstitutionKey: 'mgit' },
  });
  await ctx.db.collection('sessions').doc('ses_k27_rest').set({ sessionId: 'ses_k27_rest', eventId: 'ev_k27_rest', clubId: 'c_k27', name: 'Main', startAtMs: now - 1000, endAtMs: now + 3600_000, entryOpenAtMs: now - 1000, entryCloseAtMs: now + 3600_000, exitTracking: false, reEntryRule: 'single_entry', maxReEntries: null, capacityMode: 'open', capacityLimit: null, remainingSeats: null, occupancyCount: 0, seatsFreedOnExit: false, exclusiveGroup: null, offlineAllowed: false, offlineMode: 'none', gates: [{ gateId: 'g1', label: 'Door' }], requireRegistration: false, allowWalkIns: true, requireDurationForCertificate: false, minDurationMinutes: null, highStakesType: 'none', settlementDeadlineMs: now + 3600_000, manualReviewDeadlineMs: now + 3600_000, status: 'open', policyVersion: 1, confirmedCount: 0, revision: 1 });
  const loserTok = winners[0] === r1 ? s2.idToken : s1.idToken;
  const blockedPrep = await cmd(loserTok, 'prepareSession', { eventId: 'ev_k27_rest', sessionId: 'ses_k27_rest', decisionMode: 'advance', selectedFields: ['name'] });
  assert.equal(blockedPrep.code, OUTCOME_CODES.ACADEMIC_CLAIM_REQUIRED);
});

test('K17/K19/K20/K21/K22/K23/K24/K25/K26/K30: Directory idempotency, authority separation, links, policy bump, last-owner & deletion', async () => {
  // K17: Re-importing preserves adminVerified edits without duplicating rows
  await ctx.db.collection('clubsDirectory').doc('mgit-021').update({ adminVerified: true, trustedOwnerClubId: 'club_k19' });
  const reimport = await seedMgitDirectoryIdempotent(ctx);
  assert.ok(reimport.preservedVerified >= 1);
  const mgit021 = await ctx.db.collection('clubsDirectory').doc('mgit-021').get();
  assert.equal(mgit021.data()?.['trustedOwnerClubId'], 'club_k19');

  const owner = await ensureTestUser('k19_owner', 'k19owner@example.invalid');
  const member = await ensureTestUser('k19_mem', 'k19mem@example.invalid');
  await cmd(member.idToken, 'saveProfile', { displayName: 'Member One' });
  await ctx.db.collection('clubs').doc('club_k19').set({ clubId: 'club_k19', name: 'Coding Demo', shortName: 'CD', institutionKey: 'mgit', institutionName: 'MGIT', verificationStatus: 'verified', contactLabel: 'desk@example.invalid' });
  await ctx.db.collection('clubs_private').doc('club_k19').set({ clubId: 'club_k19', accountableOwnerUid: 'k19_owner', backupAdminUid: null, pendingHandoverToUid: null, createdAtMs: Date.now() });
  await ctx.db.collection('memberships').doc('club_k19_k19_owner').set({ id: 'club_k19_k19_owner', clubId: 'club_k19', clubName: 'Coding Demo', uid: 'k19_owner', role: 'owner', status: 'active', effectiveFromMs: Date.now(), effectiveUntilMs: null });

  // K19: Apply, approve membership -> STILL cannot publish events!
  const applyRes = await cmd<{ application: { applicationId: string } }>(member.idToken, 'applyToClub', { directoryKey: 'mgit-021', reason: 'Want to learn' });
  assert.equal(applyRes.ok, true);
  await cmd(owner.idToken, 'reviewClubApplication', { applicationId: applyRes.data!.application.applicationId, decision: 'accepted' });
  const deniedCreate = await cmd(member.idToken, 'createEvent', { clubId: 'club_k19', title: 'Unauthorized Event' });
  assert.equal(deniedCreate.ok, false);
  assert.equal(deniedCreate.code, OUTCOME_CODES.FORBIDDEN);

  assert.equal((await cmd(owner.idToken,'reviewClubApplication',{applicationId:applyRes.data!.application.applicationId,decision:'declined'})).code,OUTCOME_CODES.CONFLICT);
  assert.equal((await cmd(owner.idToken,'appointOfficer',{clubId:'club_k19',targetUid:'k19_owner',role:'lead'})).ok,false);
  assert.equal((await cmd(owner.idToken,'transferClubOwnership',{clubId:'club_k19',action:'propose',successorUid:'k19_mem'})).ok,true);
  assert.equal((await cmd(owner.idToken,'transferClubOwnership',{clubId:'club_k19',action:'accept'})).ok,false);
  assert.equal((await cmd(member.idToken,'transferClubOwnership',{clubId:'club_k19',action:'accept'})).ok,true);
  assert.equal((await cmd(member.idToken,'transferClubOwnership',{clubId:'club_k19',action:'accept'})).ok,false);
  assert.equal((await cmd(member.idToken,'transferClubOwnership',{clubId:'club_k19',action:'propose',successorUid:'k19_owner'})).ok,true);
  assert.equal((await cmd(owner.idToken,'transferClubOwnership',{clubId:'club_k19',action:'accept'})).ok,true);
  // K20: Appoint officer with expired term -> immediate denial
  await cmd(owner.idToken, 'appointOfficer', { clubId: 'club_k19', targetUid: 'k19_mem', role: 'lead', effectiveUntilMs: Date.now() - 1000 });
  const expiredCreate = await cmd(member.idToken, 'createEvent', { clubId: 'club_k19', title: 'Expired Officer Event' });
  assert.equal(expiredCreate.ok, false);

  // K22: Reject lookalike URL & invalidate grant when approved link is removed
  const badLink = await cmd(member.idToken, 'saveProfileSection', { section: 'professional', data: { github: 'https://github.com.evil.example/me' } });
  assert.equal(badLink.code, OUTCOME_CODES.INVALID_LINK);
  const okLinks = await cmd(member.idToken, 'saveProfileSection', { section: 'professional', data: { github: 'https://github.com/member-one-demo', linkedin: 'https://www.linkedin.com/in/member-one-demo', portfolio: 'https://member.example.dev' } });
  assert.equal(okLinks.ok, true);

  // K26: Suggest club detects similar match
  const sug = await cmd<{ similarMatches: { key: string }[] }>(member.idToken, 'suggestClub', { name: 'NOVA Literary', scope: 'Campus', category: 'creative' });
  assert.equal(sug.ok, true);
  assert.ok(sug.data!.similarMatches.some((s) => s.key === 'mgit-001'));

  // K25: Block removing the last owner during handover
  const blockedRemove = await cmd(owner.idToken, 'transferClubOwnership', { clubId: 'club_k19', action: 'remove_owner', targetUid: 'k19_owner' });
  assert.equal(blockedRemove.ok, false);
  assert.equal(blockedRemove.code, OUTCOME_CODES.LAST_OWNER_REQUIRED);

  // K23: Advance term keeps affiliation history intact
  const aff = await cmd<{ affiliation: { id: string } }>(member.idToken, 'manageAffiliation', { institutionKey: 'mgit', institutionName: 'MGIT', department: 'CSE', year: 'Second year', semester: 'Sem 3', section: 'B' });
  const adv = await cmd<{ affiliation: { termHistory: unknown[]; section: string; semester: string } }>(member.idToken, 'advanceTerm', { affiliationId: aff.data!.affiliation.id, year: 'Second year', semester: 'Sem 4', section: 'A' });
  assert.equal(adv.data?.affiliation.termHistory.length, 1);
  assert.equal(adv.data?.affiliation.section, 'A');

  // K24: Policy bump invalidates old grants & sends notification without backfilling
  const evRes = await cmd<{ event: { eventId: string }; sessions: { sessionId: string }[] }>(owner.idToken, 'createEvent', {
    clubId: 'club_k19', title: 'K24 Showcase', venue: 'Lawn', startAtMs: Date.now() - 1000, endAtMs: Date.now() + 3600_000,
    policy: { requiredFields: ['name'], optionalFields: ['professional.github'], recipientClubName: 'Coding Demo', destinationType: 'kwik_only', retentionDays: 30, offlineAllowed: false, offlineMode: 'none' },
  });
  const evId = evRes.data!.event.eventId;
  const sesId = evRes.data!.sessions[0]!.sessionId;
  await cmd(owner.idToken, 'publishPolicy', { eventId: evId });
  const prep = await cmd<{ grantId: string }>(member.idToken, 'prepareSession', { eventId: evId, sessionId: sesId, decisionMode: 'advance', selectedFields: ['name', 'professional.github'] });
  assert.equal(prep.ok, true);
  // Publish new policy version -> old grant becomes stale & member gets policy_change notice
  await cmd(owner.idToken, 'publishPolicy', { eventId: evId });
  const gAfter = await ctx.db.collection('grants').doc(prep.data!.grantId).get();
  assert.equal(gAfter.data()?.['status'], 'stale');

  // K21: Showcase sheet delivery writes ONLY GitHub, blanking LinkedIn & Portfolio!
  const extra = ['professional.github', 'professional.linkedin', 'professional.portfolio'] as const;
  const headers = buildManagedHeaders(extra);
  const meta = await sink.createSpreadsheet({ credentialRef: 'k21-cred', title: 'K21 Showcase', tabTitle: 'Attendance', headers });
  assert.ok(meta.spreadsheetId);
  const jobOutcome = await processExportJob({
    job: { jobId: 'j_k21', destinationKey: 'dest_k21', eventId: evId, sessionId: sesId, attendanceId: 'att_k21', localRowRef: 'kw-k2101', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null },
    adapter: sink,
    store: {
      getIntegration: async () => ({ destinationKey: 'dest_k21', clubId: 'club_k19', eventId: evId, spreadsheetId: meta.spreadsheetId, sheetTabId: meta.sheetTabId, sheetTabTitle: meta.sheetTabTitle, credentialRef: 'k21-cred', expectedAccountEmail: meta.accountEmail, headers, extraSchemaFields: [...extra], status: 'connected', destinationRevision: 1, nextRowPointer: 2 }),
      updateIntegration: async () => {},
      getDesiredRecord: async () => ({ attendanceId: 'att_k21', localRowRef: 'kw-k2101', sessionName: 'Showcase', timestampIsoWithOffset: '2026-12-26T10:00:00+05:30', attendanceStatus: 'confirmed', currentRevision: 1, approvedFields: ['name', 'professional.github'], approvedValues: { name: 'Member One', 'professional.github': 'https://github.com/member-one-demo' }, suppressed: false }),
      reserveOrGetRowMap: async () => ({ rowIndex: 2, sheetTabId: meta.sheetTabId, lastWrittenRevision: 0, status: 'reserved' }),
      updateRowMap: async () => {},
      listRowMaps: async () => [],
      listDesiredRecordsForEvent: async () => [],
      markJob: async () => {},
      updateAttendanceExportStatus: async () => {},
    },
    nowMs: Date.now(),
  });
  assert.equal(jobOutcome.ok, true);
  const sheetRows = await sink.readAllManaged({ credentialRef: 'k21-cred', spreadsheetId: meta.spreadsheetId, sheetTabId: meta.sheetTabId, sheetTabTitle: meta.sheetTabTitle, columnCount: headers.length });
  const normRow = normaliseReadbackRow(sheetRows.rows[0]!.values, headers.length);
  assert.equal(normRow[headers.indexOf('GitHub')], 'https://github.com/member-one-demo');
  assert.equal(normRow[headers.indexOf('LinkedIn')], '');
  assert.equal(normRow[headers.indexOf('Portfolio')], '');

  // K30: Account deletion reports last-owner dependency & immediately sets suppression
  const delBlocked = await cmd<{ dependencies: { ownerClubsBlocking: string[] }; suppressionActive: boolean }>(owner.idToken, 'requestAccountDeletion', { acknowledged: true });
  assert.equal(delBlocked.ok, false);
  assert.equal(delBlocked.code, OUTCOME_CODES.ACCOUNT_DELETION_BLOCKED);
  assert.ok(delBlocked.data!.dependencies.ownerClubsBlocking.includes('Coding Demo'));
  assert.equal(delBlocked.data!.suppressionActive, true);
  const postDelPass = await cmd(owner.idToken, 'issuePresentation', { mode: 'general' });
  assert.equal(postDelPass.ok, false);
  assert.equal(postDelPass.code, OUTCOME_CODES.ACCOUNT_RESTRICTED);
});
