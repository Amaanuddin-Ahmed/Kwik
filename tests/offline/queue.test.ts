import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { OUTCOME_CODES } from '@kwik/contracts';
import { probeBackendConnectivity } from '@kwik/domain';
import { runOfflineMigrations } from '../../apps/mobile/dist-test/offline/migrations.js';
import { OfflineQueueRepository, StorageUnavailableError } from '../../apps/mobile/dist-test/offline/queue.js';
import { AccountDrainCoordinator } from '../../apps/mobile/dist-test/offline/drain.js';
import type { SqlDatabase } from '../../apps/mobile/dist-test/offline/types.js';

function createSqliteAdapter(options?: { encrypted?: boolean; failWrites?: boolean }): SqlDatabase {
  const db = new DatabaseSync(':memory:');
  const encrypted = options?.encrypted ?? true;
  let inTx = false;
  return {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params = []) {
      if (options?.failWrites && /INSERT INTO offline_captures/i.test(sql)) {
        throw new Error('SQLITE_FULL: database or disk is full');
      }
      const stmt = db.prepare(sql);
      const res = stmt.run(...params);
      return { changes: Number(res.changes ?? 0) };
    },
    async all<T>(sql: string, params: (string | number | null)[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: (string | number | null)[] = []) {
      const row = db.prepare(sql).get(...params);
      return (row as T | undefined) ?? null;
    },
    async withTransaction<T>(fn: () => Promise<T>) {
      if (inTx) return fn();
      inTx = true;
      db.exec('BEGIN');
      try {
        const result = await fn();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      } finally {
        inTx = false;
      }
    },
    isEncrypted() {
      return encrypted;
    },
  };
}

test('C01 & C02: connectivity probe detects captive portal redirect/HTML vs real kwik backend', async () => {
  const portal = await probeBackendConnectivity('http://127.0.0.1:5005', async () =>
    new Response('<html>Login to Wi-Fi</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  );
  assert.equal(portal.reachable, false);
  assert.equal(portal.classification, 'captive_portal');

  const ok = await probeBackendConnectivity('http://127.0.0.1:5005', async () =>
    new Response(JSON.stringify({ service: 'kwik-api', serverTimeMs: 12345 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  );
  assert.equal(ok.reachable, true);
  assert.equal(ok.classification, 'online');
  assert.equal(ok.serverTimeMs, 12345);
});

test('C04, C05, C06: durability, unencrypted refusal, disk-full stop, and strict operator partitioning', async () => {
  // Refuse plaintext storage
  const plain = createSqliteAdapter({ encrypted: false });
  await runOfflineMigrations(plain);
  const plainRepo = new OfflineQueueRepository(plain, { requireEncryption: true });
  await assert.rejects(
    () => plainRepo.enqueueCapture({
      operationId: 'op_plain', accountUid: 'vol_a', deviceId: 'd1', assignmentId: 'a1', eventId: 'e1',
      sessionId: 's1', gateId: 'g1', action: 'entry', qrPayload: 'kwik:v1:o:HANDLE_12345678901234567890',
      localDedupTag: 'tag1', claimedCapturedAtMs: 1000, monotonicSeq: 1, lastServerOffsetMs: 0,
      clockUncertain: false, policyVersion: 1, nowMs: 1000,
    }),
    StorageUnavailableError
  );

  // Disk-full throws StorageUnavailableError without corrupting existing count
  const fullDb = createSqliteAdapter({ encrypted: true, failWrites: true });
  await runOfflineMigrations(fullDb);
  const fullRepo = new OfflineQueueRepository(fullDb);
  await assert.rejects(
    () => fullRepo.enqueueCapture({
      operationId: 'op_full', accountUid: 'vol_a', deviceId: 'd1', assignmentId: 'a1', eventId: 'e1',
      sessionId: 's1', gateId: 'g1', action: 'entry', qrPayload: 'kwik:v1:o:HANDLE_12345678901234567890',
      localDedupTag: 'tag2', claimedCapturedAtMs: 1000, monotonicSeq: 1, lastServerOffsetMs: 0,
      clockUncertain: false, policyVersion: 1, nowMs: 1000,
    }),
    StorageUnavailableError
  );
  assert.equal(await fullRepo.countPendingForAccount('vol_a'), 0);

  // C05: Partition isolation between Operator A and Operator B
  const db = createSqliteAdapter({ encrypted: true });
  await runOfflineMigrations(db);
  const repo = new OfflineQueueRepository(db);
  for (let i = 0; i < 2; i += 1) {
    await repo.enqueueCapture({
      operationId: `op_a_${i}`, accountUid: 'vol_a', deviceId: 'd1', assignmentId: 'a1', eventId: 'e1',
      sessionId: 's1', gateId: 'g1', action: 'entry', qrPayload: `kwik:v1:o:HANDLE_A_${i}_123456789012345`,
      localDedupTag: `tag_a_${i}`, claimedCapturedAtMs: 1000 + i, monotonicSeq: i + 1, lastServerOffsetMs: 0,
      clockUncertain: false, policyVersion: 1, nowMs: 1000 + i,
    });
  }
  assert.equal((await repo.listForAccount('vol_a')).length, 2);
  assert.equal((await repo.listForAccount('vol_b')).length, 0);
  assert.equal(await repo.countPendingForAccount('vol_b'), 0);
});

test('C11 & Phase E exit: 50-capture queue survives v1->v2 migration and rolls back cleanly on failed migration', async () => {
  const db = createSqliteAdapter({ encrypted: true });
  // Simulate v1-only install
  await db.exec(`
    CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE offline_captures (
      operation_id TEXT PRIMARY KEY, account_uid TEXT NOT NULL, device_id TEXT NOT NULL, assignment_id TEXT NOT NULL,
      event_id TEXT NOT NULL, session_id TEXT NOT NULL, gate_id TEXT NOT NULL, action TEXT NOT NULL, qr_payload TEXT,
      local_dedup_tag TEXT NOT NULL, claimed_captured_at_ms INTEGER NOT NULL, monotonic_seq INTEGER NOT NULL,
      last_server_offset_ms INTEGER NOT NULL DEFAULT 0, clock_uncertain INTEGER NOT NULL DEFAULT 0,
      policy_version INTEGER NOT NULL, status TEXT NOT NULL, retry_count INTEGER NOT NULL DEFAULT 0,
      next_eligible_attempt_ms INTEGER NOT NULL DEFAULT 0, lease_owner TEXT, lease_expires_at_ms INTEGER,
      server_ref TEXT, safe_error_code TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL
    );
    INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1');
  `);

  const repo = new OfflineQueueRepository(db);
  for (let i = 0; i < 50; i += 1) {
    const res = await repo.enqueueCapture({
      operationId: `op_50_${i}`, accountUid: 'vol_karan', deviceId: 'dev_1', assignmentId: 'asg_1', eventId: 'ev_1',
      sessionId: 'ses_1', gateId: 'west', action: 'entry', qrPayload: `kwik:v1:o:OFFLINE_HANDLE_${String(i).padStart(8, '0')}_XYZ`,
      localDedupTag: `tag_${i}`, claimedCapturedAtMs: 5000 + i, monotonicSeq: i + 1, lastServerOffsetMs: 0,
      clockUncertain: false, policyVersion: 1, nowMs: 5000 + i,
    });
    assert.equal(res.saved, true);
  }

  // Duplicate on same device/session/action rejected locally
  const dup = await repo.enqueueCapture({
    operationId: 'op_dup', accountUid: 'vol_karan', deviceId: 'dev_1', assignmentId: 'asg_1', eventId: 'ev_1',
    sessionId: 'ses_1', gateId: 'west', action: 'entry', qrPayload: 'kwik:v1:o:OFFLINE_HANDLE_00000000_XYZ',
    localDedupTag: 'tag_0', claimedCapturedAtMs: 6000, monotonicSeq: 99, lastServerOffsetMs: 0,
    clockUncertain: false, policyVersion: 1, nowMs: 6000,
  });
  assert.equal(dup.saved, false);
  assert.equal(dup.duplicateOfOperationId, 'op_50_0');

  // Failed v2 migration rolls back safely and preserves all 50 captures!
  await assert.rejects(() => runOfflineMigrations(db, { failOnVersion: 2 }));
  assert.equal(await repo.countPendingForAccount('vol_karan'), 50);

  // Successful v2 upgrade keeps all 50 captures intact
  const mig = await runOfflineMigrations(db);
  assert.equal(mig.currentVersion, 2);
  assert.equal(await repo.countPendingForAccount('vol_karan'), 50);
});

test('C09: single active drain per account, expired lease reclaim, and clearing raw handle after server ack', async () => {
  const db = createSqliteAdapter({ encrypted: true });
  await runOfflineMigrations(db);
  const repo = new OfflineQueueRepository(db);
  await repo.enqueueCapture({
    operationId: 'op_lease_1', accountUid: 'vol_a', deviceId: 'd1', assignmentId: 'a1', eventId: 'e1',
    sessionId: 's1', gateId: 'g1', action: 'entry', qrPayload: 'kwik:v1:o:HANDLE_LEASE_12345678901234',
    localDedupTag: 't1', claimedCapturedAtMs: 1000, monotonicSeq: 1, lastServerOffsetMs: 0,
    clockUncertain: false, policyVersion: 1, nowMs: 1000,
  });

  // Simulate crashed worker holding an expired lease
  const leased = await repo.leaseBatch({ accountUid: 'vol_a', workerId: 'crashed', nowMs: 1000, leaseDurationMs: 5000, maxBatchSize: 10 });
  assert.equal(leased.length, 1);

  const coord = new AccountDrainCoordinator(repo, async (_asgId, items) => {
    await new Promise((r) => setTimeout(r, 40));
    return items.map((i) => ({ operationId: i.operationId, ok: true, code: OUTCOME_CODES.CHECKED_IN, message: 'ok', receiptSuffix: 'ABC123' }));
  });

  // Fire two drains concurrently at t=10_000 (lease expired!)
  const [r1, r2] = await Promise.all([
    coord.drainOnce({ accountUid: 'vol_a', workerId: 'w1', nowMs: 10_000 }),
    coord.drainOnce({ accountUid: 'vol_a', workerId: 'w2', nowMs: 10_000 }),
  ]);
  assert.equal(r1.processed + r2.processed, 1);
  assert.ok(r1.skippedConcurrent || r2.skippedConcurrent);

  // Sensitive QR payload MUST be cleared after durable server ref is saved!
  const rows = await repo.listForAccount('vol_a');
  assert.equal(rows[0]?.status, 'confirmed');
  assert.equal(rows[0]?.server_ref, 'ABC123');
  assert.equal(rows[0]?.qr_payload, null);
});
