/**
 * Continuous MGIT Edition End-to-End Walkthrough (Section E Final Product Demo).
 * Uses isolated fictional demo data only on Firebase Emulators + Local Test Sink.
 */
import http from 'node:http';
import { createKwikApiHandler, createServerContext, seedMgitDirectoryIdempotent } from '@kwik/api';
import { buildManagedHeaders, normaliseReadbackRow, type CommandResponse } from '@kwik/contracts';
import { LocalTestSinkAdapter, processExportJob } from '@kwik/worker';

const DEMO_PW = 'kwik-mgit-demo-2026';

async function main() {
  process.env['KWIK_ENV'] = 'development';
  process.env['FIREBASE_PROJECT_ID'] = 'demo-kwik-local';
  process.env['FIRESTORE_EMULATOR_HOST'] = process.env['FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';
  process.env['FIREBASE_AUTH_EMULATOR_HOST'] = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
  process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

  const sink = new LocalTestSinkAdapter({ env: 'development', persistDir: '.local-sink-mgit-demo' });
  const ctx = createServerContext({ appName: 'kwik-mgit-demo', localSink: sink, sheetAdapter: sink });
  const server = http.createServer(createKwikApiHandler(ctx));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function signIn(email: string) {
    const host = process.env['FIREBASE_AUTH_EMULATOR_HOST']!;
    const r = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: DEMO_PW, returnSecureToken: true }),
    });
    const d = (await r.json()) as { idToken: string; localId: string };
    return d;
  }

  async function cmd<T = Record<string, unknown>>(token: string, command: string, payload: Record<string, unknown>, opId?: string): Promise<CommandResponse<T>> {
    const r = await fetch(`${baseUrl}/v1/commands/${command}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Kwik-Device-Id': 'mgit-demo' },
      body: JSON.stringify({ operationId: opId ?? `demo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, schemaVersion: 1, deviceId: 'mgit-demo', payload }),
    });
    return (await r.json()) as CommandResponse<T>;
  }

  async function ensure(uid: string, email: string, verified: boolean) {
    try { await ctx.auth.deleteUser(uid); } catch { /* ignore */ }
    await ctx.auth.createUser({ uid, email, password: DEMO_PW, displayName: uid, emailVerified: verified });
  }

  try {
    console.log('1) Seeding MGIT 66-entry directory...');
    const dir = await seedMgitDirectoryIdempotent(ctx);
    console.log('   directory seeded:', dir);

    await ensure('demo_asha', 'asha.walk@example.invalid', false);
    await ensure('demo_rival', 'rival.walk@example.invalid', true);
    await ensure('demo_ver', 'ver.walk@example.invalid', true);
    await ensure('demo_lead', 'lead.walk@example.invalid', true);
    await ensure('demo_vol', 'vol.walk@example.invalid', true);

    await ctx.db.collection('campusVerifiers').doc('demo_ver').set({ uid: 'demo_ver', label: 'MGIT Demo Verifier', institutionKeys: ['mgit'], status: 'active', createdAtMs: Date.now() });
    await ctx.db.collection('clubs').doc('demo_club').set({ clubId: 'demo_club', name: 'Coding Club (Demo)', shortName: 'CC', institutionKey: 'mgit', institutionName: 'MGIT', verificationStatus: 'verified', contactLabel: 'desk@example.invalid' });
    await ctx.db.collection('clubs_private').doc('demo_club').set({ clubId: 'demo_club', accountableOwnerUid: 'demo_lead', backupAdminUid: null, pendingHandoverToUid: null, createdAtMs: Date.now() });
    await ctx.db.collection('memberships').doc('demo_club_demo_lead').set({ id: 'demo_club_demo_lead', clubId: 'demo_club', clubName: 'Coding Club (Demo)', uid: 'demo_lead', role: 'owner', status: 'active', effectiveFromMs: Date.now(), effectiveUntilMs: null });
    await ctx.db.collection('clubsDirectory').doc('mgit-021').update({ trustedOwnerClubId: 'demo_club', adminVerified: true });

    console.log('2) Asha signs up (unverified), pass blocked until verified...');
    const ashaPre = await signIn('asha.walk@example.invalid');
    await cmd(ashaPre.idToken, 'bootstrapAccount', { deviceLabel: 'Asha Android' });
    await cmd(ashaPre.idToken, 'saveProfile', { displayName: 'Asha Rao', contactEmail: 'asha.cert.walk@example.invalid' });
    const passBlocked = await cmd(ashaPre.idToken, 'issuePresentation', { mode: 'general' });
    console.log('   unverified pass code:', passBlocked.code);

    await ctx.auth.updateUser('demo_asha', { emailVerified: true });
    await cmd(ashaPre.idToken, 'syncEmailVerification', {});
    const asha = await signIn('asha.walk@example.invalid');
    const passOk = await cmd(asha.idToken, 'issuePresentation', { mode: 'general' });
    console.log('   verified pass ok:', passOk.ok);

    console.log('3) Asha saves MGIT affiliation + professional links, verifier approves roll TEST-26-CS-0042...');
    const aff = await cmd<{ affiliation: { id: string } }>(asha.idToken, 'manageAffiliation', {
      institutionKey: 'mgit', institutionName: 'Mahatma Gandhi Institute of Technology',
      degree: 'B.Tech', department: 'CSE', programme: 'Computer Science and Engineering',
      year: 'Second year', semester: 'Sem 3', section: 'B', rollNumber: 'TEST-26-CS-0042', makeDefault: true,
    });
    await cmd(asha.idToken, 'saveProfileSection', {
      section: 'professional',
      data: { github: 'https://github.com/asha-rao-demo', linkedin: 'https://www.linkedin.com/in/asha-rao-demo', portfolio: 'https://asha.example.dev' },
    });
    const claim = await cmd<{ claim: { claimId: string } }>(asha.idToken, 'submitAcademicClaim', {
      affiliationId: aff.data!.affiliation.id, institutionKey: 'mgit', rollNumber: 'TEST-26-CS-0042', department: 'CSE', section: 'B',
    });
    const ver = await signIn('ver.walk@example.invalid');
    const approved = await cmd(ver.idToken, 'reviewAcademicClaim', { claimId: claim.data!.claim.claimId, decision: 'approve', reason: 'Verified demo roster' });
    console.log('   roll claim approved:', approved.ok);

    console.log('4) Duplicate roll claim by second account blocked neutrally...');
    const rival = await signIn('rival.walk@example.invalid');
    await cmd(rival.idToken, 'saveProfile', { displayName: 'Rival Demo' });
    const rClaim = await cmd<{ claim: { claimId: string } }>(rival.idToken, 'submitAcademicClaim', {
      affiliationId: 'aff_none', institutionKey: 'mgit', rollNumber: 'TEST-26-CS-0042', department: 'ECE', section: 'A',
    });
    const rBlocked = await cmd(ver.idToken, 'reviewAcademicClaim', { claimId: rClaim.data!.claim.claimId, decision: 'approve', reason: 'Check' });
    console.log('   duplicate roll blocked:', rBlocked.code, '->', rBlocked.message);

    console.log('5) Asha follows NOVA privately & applies to Coding Club...');
    await cmd(asha.idToken, 'toggleClubFollow', { directoryKey: 'mgit-001', follow: true });
    const apply = await cmd(asha.idToken, 'applyToClub', { directoryKey: 'mgit-021', reason: 'Peer coding practice' });
    console.log('   NOVA followed + Coding Club applied:', apply.ok);

    console.log('6) Exporting Workshop (roll+section, NO socials) & Showcase (GitHub ONLY)...');
    const wsHeaders = buildManagedHeaders(['academic.section']);
    const wsMeta = await sink.createSpreadsheet({ credentialRef: 'demo', title: 'MGIT Workshop Demo', tabTitle: 'Attendance', headers: wsHeaders });
    await processExportJob({
      job: { jobId: 'dw1', destinationKey: 'dw1', eventId: 'ev_ws', sessionId: 'ses_ws', attendanceId: 'att_ws', localRowRef: 'kw-ws01', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null },
      adapter: sink,
      store: {
        getIntegration: async () => ({ destinationKey: 'dw1', clubId: 'demo_club', eventId: 'ev_ws', spreadsheetId: wsMeta.spreadsheetId, sheetTabId: wsMeta.sheetTabId, sheetTabTitle: wsMeta.sheetTabTitle, credentialRef: 'demo', expectedAccountEmail: wsMeta.accountEmail, headers: wsHeaders, extraSchemaFields: ['academic.section'], status: 'connected', destinationRevision: 1, nextRowPointer: 2 }),
        updateIntegration: async () => {},
        getDesiredRecord: async () => ({ attendanceId: 'att_ws', localRowRef: 'kw-ws01', sessionName: 'Workshop', timestampIsoWithOffset: '2026-12-26T10:00:00+05:30', attendanceStatus: 'confirmed', currentRevision: 1, approvedFields: ['name', 'roll_number', 'academic.section'], approvedValues: { name: 'Asha Rao', roll_number: 'TEST-26-CS-0042', 'academic.section': 'B' }, suppressed: false }),
        reserveOrGetRowMap: async () => ({ rowIndex: 2, sheetTabId: wsMeta.sheetTabId, lastWrittenRevision: 0, status: 'reserved' }),
        updateRowMap: async () => {}, listRowMaps: async () => [], listDesiredRecordsForEvent: async () => [], markJob: async () => {}, updateAttendanceExportStatus: async () => {},
      },
      nowMs: Date.now(),
    });
    const wsOut = await sink.readAllManaged({ credentialRef: 'demo', spreadsheetId: wsMeta.spreadsheetId, sheetTabId: wsMeta.sheetTabId, sheetTabTitle: wsMeta.sheetTabTitle, columnCount: wsHeaders.length });
    console.log('   Workshop row:', { roll: wsOut.rows[0]!.values[wsHeaders.indexOf('Roll No')], section: wsOut.rows[0]!.values[wsHeaders.indexOf('Section')], emailBlank: wsOut.rows[0]!.values[wsHeaders.indexOf('Email')] === '' });

    const scHeaders = buildManagedHeaders(['professional.github', 'professional.linkedin', 'professional.portfolio']);
    const scMeta = await sink.createSpreadsheet({ credentialRef: 'demo', title: 'MGIT Showcase Demo', tabTitle: 'Attendance', headers: scHeaders });
    await processExportJob({
      job: { jobId: 'ds1', destinationKey: 'ds1', eventId: 'ev_sc', sessionId: 'ses_sc', attendanceId: 'att_sc', localRowRef: 'kw-sc01', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null },
      adapter: sink,
      store: {
        getIntegration: async () => ({ destinationKey: 'ds1', clubId: 'demo_club', eventId: 'ev_sc', spreadsheetId: scMeta.spreadsheetId, sheetTabId: scMeta.sheetTabId, sheetTabTitle: scMeta.sheetTabTitle, credentialRef: 'demo', expectedAccountEmail: scMeta.accountEmail, headers: scHeaders, extraSchemaFields: ['professional.github', 'professional.linkedin', 'professional.portfolio'], status: 'connected', destinationRevision: 1, nextRowPointer: 2 }),
        updateIntegration: async () => {},
        getDesiredRecord: async () => ({ attendanceId: 'att_sc', localRowRef: 'kw-sc01', sessionName: 'Showcase', timestampIsoWithOffset: '2026-12-26T14:00:00+05:30', attendanceStatus: 'confirmed', currentRevision: 1, approvedFields: ['name', 'professional.github'], approvedValues: { name: 'Asha Rao', 'professional.github': 'https://github.com/asha-rao-demo' }, suppressed: false }),
        reserveOrGetRowMap: async () => ({ rowIndex: 2, sheetTabId: scMeta.sheetTabId, lastWrittenRevision: 0, status: 'reserved' }),
        updateRowMap: async () => {}, listRowMaps: async () => [], listDesiredRecordsForEvent: async () => [], markJob: async () => {}, updateAttendanceExportStatus: async () => {},
      },
      nowMs: Date.now(),
    });
    const scOut = await sink.readAllManaged({ credentialRef: 'demo', spreadsheetId: scMeta.spreadsheetId, sheetTabId: scMeta.sheetTabId, sheetTabTitle: scMeta.sheetTabTitle, columnCount: scHeaders.length });
    const scRow = normaliseReadbackRow(scOut.rows[0]!.values, scHeaders.length);
    console.log('   Showcase row:', { github: scRow[scHeaders.indexOf('GitHub')], linkedinBlank: scRow[scHeaders.indexOf('LinkedIn')] === '', portfolioBlank: scRow[scHeaders.indexOf('Portfolio')] === '' });

    console.log('7) Login email change preserves UID & contact/certificate email...');
    await cmd(asha.idToken, 'requestEmailChange', { newEmail: 'asha.new@example.invalid' });
    await ctx.auth.updateUser('demo_asha', { email: 'asha.new@example.invalid', emailVerified: true });
    const ashaNew = await signIn('asha.new@example.invalid');
    const finalized = await cmd(ashaNew.idToken, 'finalizeEmailChange', {});
    const profRes = await (await fetch(`${baseUrl}/v1/profile`, { headers: { Authorization: `Bearer ${ashaNew.idToken}` } })).json() as CommandResponse<{ profile: { uid: string; contactEmail: string } }>;
    console.log('   email change ok:', finalized.ok, '| same UID:', profRes.data?.profile.uid === 'demo_asha', '| cert email intact:', profRes.data?.profile.contactEmail === 'asha.cert.walk@example.invalid');

    console.log('8) Volunteer denied export CSV...');
    await ctx.db.collection('events').doc('demo_ev_ws').set({
      eventId: 'demo_ev_ws', eventCode: 'DEMOWS', clubId: 'demo_club', clubName: 'Coding Club (Demo)',
      institutionKey: 'mgit', institutionName: 'MGIT', campus: 'Gandipet', verificationStatus: 'verified',
      title: 'Workshop Demo', venue: 'Hall', timezone: 'Asia/Kolkata', visibility: 'public', lifecycle: 'live',
      startAtMs: Date.now() - 1000, endAtMs: Date.now() + 3600_000, activePolicyVersion: 1, destinationRevision: 1,
      revision: 1, rehearsal: false, cancellationNote: null, clubContact: 'desk@example.invalid', updatedAtMs: Date.now(),
      policy: { template: 'open_talk', requiredFields: ['name'], optionalFields: [], fieldPurposes: { name: 'Entry' }, recipientClubName: 'Coding Club (Demo)', destinationType: 'kwik_only', retentionDays: 30, settlementGraceHours: 1, manualDecisionWindowSeconds: 120, entryGraceMinutes: 15, offlineAllowed: false, offlineMode: 'none', offlineManualReviewWindowHours: 0, allowCsvDownload: true, certificateMinSessions: 1, assistanceInstructions: 'Desk', allowFollowUpOptIn: false, followUpDescription: '' },
    });
    const vol = await signIn('vol.walk@example.invalid');
    const csvAttempt = await fetch(`${baseUrl}/v1/events/demo_ev_ws/export.csv`, { headers: { Authorization: `Bearer ${vol.idToken}` } });
    console.log('   volunteer CSV status:', csvAttempt.status, '(expected 403 FORBIDDEN)');
    if (csvAttempt.status !== 403) throw new Error(`Expected 403 for volunteer CSV export, got ${csvAttempt.status}`);

    console.log('MGIT DEMO WALKTHROUGH COMPLETED.');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
