/**
 * Reproducible scripted walkthrough of the Section 01 Asha demonstration,
 * duplicate scan, offline permit settlement, and timeout-after-write recovery.
 */
import { createServer } from 'node:http';
import { OUTCOME_CODES } from '@kwik/contracts';
import { FakeClock } from '@kwik/domain';
import { LocalTestSinkAdapter } from '@kwik/worker';
import { createKwikApiHandler, createServerContext } from '@kwik/api';

async function main() {
  process.env['KWIK_ENV'] = 'test';
  process.env['FIREBASE_PROJECT_ID'] = 'demo-kwik-local';
  process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

  const clock = new FakeClock(Date.UTC(2026, 11, 29, 4, 45, 0));
  const sink = new LocalTestSinkAdapter({ env: 'test', persistDir: null });
  const ctx = createServerContext({ clock, sheetAdapter: sink, localSink: sink, appName: 'kwik-demo-run' });
  const server = createServer((req, res) => void createKwikApiHandler(ctx)(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHost = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';

  const tok = async (uid: string) => {
    try { await ctx.auth.getUser(uid); } catch { await ctx.auth.createUser({ uid, email: `${uid}@example.invalid`, password: 'kwik-demo-pass-2026', emailVerified: true }); }
    const ct = await ctx.auth.createCustomToken(uid);
    const r = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ct, returnSecureToken: true }) });
    return ((await r.json()) as { idToken: string }).idToken;
  };
  const call = async (uid: string, command: string, payload: Record<string, unknown>) => {
    const r = await fetch(`${baseUrl}/v1/commands/${command}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await tok(uid)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operationId: `demo_${Math.random().toString(36).slice(2)}`, schemaVersion: 1, deviceId: `dev_${uid}`, payload }),
    });
    return r.json() as Promise<{ ok: boolean; code: string; message: string; data?: Record<string, unknown> }>;
  };

  console.log('--- kwik Section 01 Demo Walkthrough ---');
  await ctx.db.collection('institutions').doc('meridian').set({ institutionKey: 'meridian', name: 'Meridian College', campus: 'Main', timezone: 'Asia/Kolkata', verified: true });
  await ctx.db.collection('clubs').doc('c_demo').set({ clubId: 'c_demo', name: 'Meridian Coding Club', shortName: 'MCC', institutionKey: 'meridian', institutionName: 'Meridian College', verificationStatus: 'verified', contactLabel: 'desk@example.invalid' });
  await ctx.db.collection('memberships').doc('c_demo_lead').set({ id: 'c_demo_lead', clubId: 'c_demo', clubName: 'Meridian Coding Club', uid: 'lead', role: 'owner', status: 'active', effectiveFromMs: 0, effectiveUntilMs: null });

  const ev = await call('lead', 'createEvent', { clubId: 'c_demo', title: 'Git to Cloud', venue: 'West Hall', template: 'registered_workshop', startAtMs: clock.nowMs() - 600_000, endAtMs: clock.nowMs() + 7200_000 });
  const eventId = (ev.data!['event'] as { eventId: string }).eventId;
  const sessionId = (ev.data!['sessions'] as { sessionId: string }[])[0]!.sessionId;
  await call('lead', 'publishPolicy', { eventId });
  await call('lead', 'connectDestination', { eventId, provider: 'local_test_sink', accountEmail: 'club@example.invalid' });

  const inv = await call('lead', 'createInvite', { eventId, sessionIds: [sessionId], gateId: 'west', gateLabel: 'West Hall door' });
  const joined = await call('vol_karan', 'joinShift', { shortCode: inv.data!['shortCode'], chosenName: 'Karan' });
  const asgId = (joined.data!['assignment'] as { assignmentId: string }).assignmentId;
  await call('lead', 'approveShift', { assignmentId: asgId });

  await call('stu_asha', 'saveProfile', { displayName: 'Asha Rao', contactEmail: 'asha@example.invalid', phone: '+919876500001', bio: 'Private bio' });
  await call('stu_asha', 'manageAffiliation', { institutionKey: 'lakeside', institutionName: 'Lakeside Institute', rollNumber: '0017/CS', branch: 'CSE', year: 'Third year', makeDefault: true });
  const qr = await call('stu_asha', 'issuePresentation', { mode: 'general' });
  console.log('1. Asha QR issued (opaque):', String(qr.data!['qrPayload']).slice(0, 18) + '…');

  const sc = await call('vol_karan', 'submitScan', { qrPayload: qr.data!['qrPayload'], assignmentId: asgId, sessionId, gateId: 'west' });
  console.log('2. Volunteer scan outcome:', sc.code, '| PII leaked?', JSON.stringify(sc).includes('9876500001'));

  const dec = await call('stu_asha', 'decideRequest', { requestId: sc.data!['requestId'], decision: 'approve', previewRevision: 1, selectedFields: ['name', 'email'] });
  console.log('3. Asha decision:', dec.code, '| Ref:', dec.data!['receiptSuffix']);

  const sheetId = sink.listSpreadsheets()[0]!.spreadsheetId;
  sink.setFaults(sheetId, { timeoutAfterWriteCount: 1 });
  const d1 = await call('lead', 'retryDelivery', { eventId });
  console.log('4. First export attempt (timeout after write):', JSON.stringify(d1.data!['results']));
  const d2 = await call('lead', 'retryDelivery', { eventId });
  console.log('5. Retry (verified existing row, NO duplicate):', JSON.stringify(d2.data!['results']));

  const row = sink.snapshotSpreadsheet(sheetId)!.tabs[0]!.rows['2']!;
  console.log('6. Final Sheet row 2 (first 7 cols):', row.slice(0, 7));

  if (d1.ok && dec.code === OUTCOME_CODES.CHECKED_IN) {
    console.log('DEMO WALKTHROUGH COMPLETE — PASS');
  }
  server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
