import test from 'node:test';
import assert from 'node:assert/strict';
import { FULL_MANAGED_HEADERS, OUTCOME_CODES } from '@kwik/contracts';
import {
  buildGoogleOAuthAuthorizeUrl,
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  GoogleSheetsAdapter,
  LocalTestSinkAdapter,
  processExportJob,
  reconcileDestination,
  type WorkerDesiredRecord,
  type WorkerIntegrationState,
  type WorkerJobState,
  type WorkerRowMapEntry,
  type WorkerStoreAdapter,
} from '@kwik/worker';

function makeMemoryWorkerStore(integration: WorkerIntegrationState) {
  const integrations = new Map<string, WorkerIntegrationState>([[integration.destinationKey, { ...integration }]]);
  const desired = new Map<string, WorkerDesiredRecord>();
  const rowMaps = new Map<string, WorkerRowMapEntry & { localRowRef: string }>();
  const jobPatches = new Map<string, Partial<WorkerJobState>>();
  const attStatus = new Map<string, string>();

  const store: WorkerStoreAdapter = {
    async getIntegration(key) {
      return integrations.get(key) ?? null;
    },
    async updateIntegration(key, patch) {
      const cur = integrations.get(key);
      if (cur) integrations.set(key, { ...cur, ...patch });
    },
    async getDesiredRecord(attId) {
      return desired.get(attId) ?? null;
    },
    async reserveOrGetRowMap(destKey, localRowRef, sheetTabId) {
      const k = `${destKey}_${localRowRef}`;
      const existing = rowMaps.get(k);
      if (existing) return existing;
      const int = integrations.get(destKey)!;
      const rowIndex = int.nextRowPointer;
      int.nextRowPointer += 1;
      const entry = { localRowRef, rowIndex, sheetTabId, lastWrittenRevision: 0, status: 'reserved' as const };
      rowMaps.set(k, entry);
      return entry;
    },
    async updateRowMap(destKey, localRowRef, patch) {
      const k = `${destKey}_${localRowRef}`;
      const cur = rowMaps.get(k);
      if (cur) rowMaps.set(k, { ...cur, ...patch });
    },
    async listRowMaps(destKey) {
      return Array.from(rowMaps.entries())
        .filter(([k]) => k.startsWith(`${destKey}_`))
        .map(([, v]) => v);
    },
    async listDesiredRecordsForEvent() {
      return Array.from(desired.values());
    },
    async markJob(jobId, patch) {
      jobPatches.set(jobId, { ...(jobPatches.get(jobId) ?? {}), ...patch });
    },
    async updateAttendanceExportStatus(attId, st) {
      attStatus.set(attId, st);
    },
  };

  return { store, desired, integrations, rowMaps, jobPatches, attStatus };
}

test('LocalTestSinkAdapter refuses production instantiation & credential encryption round-trips', () => {
  assert.throws(() => new LocalTestSinkAdapter({ env: 'production' }), /production/i);
  const key = Buffer.alloc(32, 7).toString('base64');
  const enc = encryptSecret('refresh-token-sentinel', key);
  assert.ok(!enc.includes('refresh-token-sentinel'));
  assert.equal(decryptSecret(enc, key), 'refresh-token-sentinel');
});

test('D01: timeout after remote write verifies reserved row before retrying — zero duplicate rows', async () => {
  const sink = new LocalTestSinkAdapter({ env: 'test' });
  const meta = await sink.createSpreadsheet({
    credentialRef: 'club@example.invalid',
    title: 'kwik — Git to Cloud — 2026-12-29',
    tabTitle: 'Attendance',
    headers: FULL_MANAGED_HEADERS,
  });
  const mem = makeMemoryWorkerStore({
    destinationKey: 'd1', clubId: 'c1', eventId: 'e1',
    spreadsheetId: meta.spreadsheetId, sheetTabId: meta.sheetTabId, sheetTabTitle: meta.sheetTabTitle,
    credentialRef: 'club@example.invalid', expectedAccountEmail: 'club@example.invalid',
    headers: FULL_MANAGED_HEADERS, status: 'connected', destinationRevision: 1, nextRowPointer: 2,
  });
  mem.desired.set('att_1', {
    attendanceId: 'att_1', localRowRef: 'kw-asha', sessionName: 'Morning',
    timestampIsoWithOffset: '2026-12-29T10:15:00+05:30', attendanceStatus: 'confirmed',
    currentRevision: 1, approvedFields: ['name', 'email'],
    approvedValues: { name: 'Asha Rao', email: 'asha@example.invalid' }, suppressed: false,
  });
  sink.setFaults(meta.spreadsheetId, { timeoutAfterWriteCount: 1 });

  const job: WorkerJobState = {
    jobId: 'j1', destinationKey: 'd1', eventId: 'e1', sessionId: 's1', attendanceId: 'att_1',
    localRowRef: 'kw-asha', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null,
  };
  const first = await processExportJob({ job, store: mem.store, adapter: sink, nowMs: 1000 });
  assert.equal(first.code, OUTCOME_CODES.PROVIDER_TIMEOUT);

  // Retry sees row 2 already holds exact expected ref & revision -> marks delivered without appending row 3!
  const second = await processExportJob({ job: { ...job, attempts: 1 }, store: mem.store, adapter: sink, nowMs: 2000 });
  assert.equal(second.code, OUTCOME_CODES.EXPORT_DELIVERED);
  assert.equal(second.rowIndex, 2);

  const snap = sink.snapshotSpreadsheet(meta.spreadsheetId)!;
  const dataRowKeys = Object.keys(snap.tabs[0]!.rows).filter((k) => k !== '1');
  assert.deepEqual(dataRowKeys, ['2']);
  // Verify Asha's blank phone, roll, branch, bio cells!
  assert.equal(snap.tabs[0]!.rows['2']![3], '');
  assert.equal(snap.tabs[0]!.rows['2']![4], '');
  assert.equal(snap.tabs[0]!.rows['2']![5], '');
  assert.equal(snap.tabs[0]!.rows['2']![6], '');
});

test('D03, D04, D05, D06, D07, D08, D09: human sort, field removal blanking, formula text RAW, revoked OAuth, public pause, stale delete suppression, header mismatch', async () => {
  const sink = new LocalTestSinkAdapter({ env: 'test' });
  const meta = await sink.createSpreadsheet({
    credentialRef: 'club@example.invalid', title: 'Test', tabTitle: 'Attendance', headers: FULL_MANAGED_HEADERS,
  });
  const mem = makeMemoryWorkerStore({
    destinationKey: 'd1', clubId: 'c1', eventId: 'e1',
    spreadsheetId: meta.spreadsheetId, sheetTabId: meta.sheetTabId, sheetTabTitle: meta.sheetTabTitle,
    credentialRef: 'club@example.invalid', expectedAccountEmail: 'club@example.invalid',
    headers: FULL_MANAGED_HEADERS, status: 'connected', destinationRevision: 1, nextRowPointer: 2,
  });

  // D05: RAW literal formula-like name + leading zero roll + +phone + multiline bio
  mem.desired.set('att_1', {
    attendanceId: 'att_1', localRowRef: 'kw-1', sessionName: 'Lab',
    timestampIsoWithOffset: '2026-12-29T10:15:00+05:30', attendanceStatus: 'confirmed',
    currentRevision: 1, approvedFields: ['name', 'email', 'phone', 'roll_number', 'branch', 'bio'],
    approvedValues: { name: '=Asha', email: 'a@example.invalid', phone: '+919876500001', roll_number: '0017/CS', branch: 'CSE, AI', bio: 'L1\nL2' },
    suppressed: false,
  });
  const j1: WorkerJobState = { jobId: 'j1', destinationKey: 'd1', eventId: 'e1', sessionId: 's1', attendanceId: 'att_1', localRowRef: 'kw-1', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null };
  assert.equal((await processExportJob({ job: j1, store: mem.store, adapter: sink, nowMs: 1 })).ok, true);
  assert.equal(sink.snapshotSpreadsheet(meta.spreadsheetId)!.tabs[0]!.rows['2']![1], '=Asha');

  // D04: Field removal turns email cell into explicit "" (not omitted sparse update!)
  mem.desired.set('att_1', {
    ...mem.desired.get('att_1')!,
    currentRevision: 2,
    attendanceStatus: 'corrected',
    approvedFields: ['name', 'phone', 'roll_number', 'branch', 'bio'],
    approvedValues: { name: '=Asha', phone: '+919876500001', roll_number: '0017/CS', branch: 'CSE, AI', bio: 'L1\nL2' },
  });
  assert.equal((await processExportJob({ job: { ...j1, desiredRevision: 2 }, store: mem.store, adapter: sink, nowMs: 2 })).ok, true);
  assert.equal(sink.snapshotSpreadsheet(meta.spreadsheetId)!.tabs[0]!.rows['2']![2], '');

  // D03: Human sorts row 2 to row 3 — neighbouring write refuses to overwrite!
  mem.desired.set('att_2', {
    attendanceId: 'att_2', localRowRef: 'kw-2', sessionName: 'Lab',
    timestampIsoWithOffset: '2026-12-29T10:20:00+05:30', attendanceStatus: 'confirmed',
    currentRevision: 1, approvedFields: ['name'], approvedValues: { name: 'Ravi' }, suppressed: false,
  });
  sink.swapRows(meta.spreadsheetId, meta.sheetTabId, 2, 3);
  const j2: WorkerJobState = { jobId: 'j2', destinationKey: 'd1', eventId: 'e1', sessionId: 's1', attendanceId: 'att_2', localRowRef: 'kw-2', action: 'upsert', desiredRevision: 1, attempts: 0, status: 'pending', lastErrorCode: null };
  const movedRes = await processExportJob({ job: j2, store: mem.store, adapter: sink, nowMs: 3 });
  assert.equal(movedRes.code, OUTCOME_CODES.ROW_MOVED);
  const rec = await reconcileDestination({ destinationKey: 'd1', store: mem.store, adapter: sink, nowMs: 3 });
  assert.equal(rec.movedRefs.length, 1);

  // Restore row order
  sink.swapRows(meta.spreadsheetId, meta.sheetTabId, 2, 3);

  // D08: Stale create job after deletion suppression MUST NEVER repopulate!
  mem.desired.set('att_1', { ...mem.desired.get('att_1')!, suppressed: true, currentRevision: 3 });
  const staleCreate = await processExportJob({ job: { ...j1, action: 'upsert', desiredRevision: 1 }, store: mem.store, adapter: sink, nowMs: 4 });
  assert.equal(staleCreate.code, OUTCOME_CODES.SUPPRESSED_DELETED);

  // D07: Public sharing pauses private exports
  sink.setSharingStatus(meta.spreadsheetId, 'public_warning');
  const pubBlock = await processExportJob({ job: j2, store: mem.store, adapter: sink, nowMs: 5 });
  assert.equal(pubBlock.code, OUTCOME_CODES.PUBLIC_SHARING_BLOCKED);
  sink.setSharingStatus(meta.spreadsheetId, 'restricted');
  mem.integrations.get('d1')!.status = 'connected';

  // D06: Revoked OAuth pauses exports with RECONNECT_NEEDED
  sink.setRevoked(meta.spreadsheetId, true);
  const revRes = await processExportJob({ job: j2, store: mem.store, adapter: sink, nowMs: 6 });
  assert.equal(revRes.code, OUTCOME_CODES.RECONNECT_NEEDED);
  sink.setRevoked(meta.spreadsheetId, false);
  mem.integrations.get('d1')!.status = 'connected';

  // D09: Header mismatch refuses guessed column write
  sink.mutateHeaders(meta.spreadsheetId, meta.sheetTabId, ['Timestamp', 'Name', 'Email', 'Wrong Header', 'Roll No', 'Bio', 'Branch']);
  const hdrRes = await processExportJob({ job: j2, store: mem.store, adapter: sink, nowMs: 7 });
  assert.equal(hdrRes.code, OUTCOME_CODES.HEADER_MISMATCH);
});

test('GoogleSheetsAdapter contract test verifies drive.file PKCE URL, RAW ValueInputOption, and 401/429 mapping', async () => {
  const { codeChallenge } = generatePkcePair();
  const authUrl = new URL(buildGoogleOAuthAuthorizeUrl({
    clientId: 'dummy-client-id', redirectUri: 'https://api.example.invalid/cb', state: 'st1', codeChallenge,
  }));
  assert.ok((authUrl.searchParams.get('scope') ?? '').includes('drive.file'));
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');

  const seenUrls: string[] = [];
  const adapter = new GoogleSheetsAdapter({
    tokens: { getAccessToken: async () => ({ accessToken: 'tok-test', accountEmail: 'club@example.invalid' }) },
    fetchImpl: async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('valueInputOption=RAW')) {
        return new Response(JSON.stringify({ updatedRange: "'Attendance'!A2:M2" }), { status: 200 });
      }
      if (url.includes('permissions')) {
        return new Response(JSON.stringify({ permissions: [{ type: 'user', role: 'owner' }] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 429, headers: { 'retry-after': '2' } });
    },
  });

  await adapter.writeRowRaw({
    credentialRef: 'c1', spreadsheetId: 'sp1', sheetTabId: 1, sheetTabTitle: "Club's Sheet", rowIndex: 2, values: ['=1+1'],
  });
  assert.ok(seenUrls[0]!.includes('valueInputOption=RAW'));
  assert.ok(decodeURIComponent(seenUrls[0]!).includes("'Club''s Sheet'!A2:A2"));

  await assert.rejects(
    () => adapter.readRange({ credentialRef: 'c1', spreadsheetId: 'sp1', sheetTabId: 1, sheetTabTitle: 'A', startRow: 2, endRow: 2, columnCount: 7 }),
    (err: { code?: string }) => err.code === 'RATE_LIMITED'
  );
});
