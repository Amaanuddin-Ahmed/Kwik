import { OUTCOME_CODES } from '@kwik/contracts';
import type { GateReadinessReport, LocalQueueStatus, OfflineCaptureRow, SqlDatabase } from './types.js';

export class StorageUnavailableError extends Error {
  readonly code = OUTCOME_CODES.STORAGE_UNAVAILABLE;
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export interface EnqueueCaptureInput {
  operationId: string;
  accountUid: string;
  deviceId: string;
  assignmentId: string;
  eventId: string;
  sessionId: string;
  gateId: string;
  action: 'entry' | 'exit';
  qrPayload: string;
  localDedupTag: string;
  claimedCapturedAtMs: number;
  monotonicSeq: number;
  lastServerOffsetMs: number;
  clockUncertain: boolean;
  policyVersion: number;
  nowMs: number;
}

/**
 * Protected, account-partitioned durable offline capture queue (Section 11).
 * - Refuses to accept captures unless SQLCipher encryption is active (zero silent memory fallback!).
 * - Partitions every read/write/delete strictly by `account_uid` (C05).
 * - Deduplicates identical prepared code on the same device/session/action using localDedupTag.
 * - Throws `StorageUnavailableError` on disk full or locked DB so scanner stops immediately (C06).
 */
export class OfflineQueueRepository {
  private readonly db: SqlDatabase;
  private readonly requireEncryption: boolean;

  constructor(db: SqlDatabase, options?: { requireEncryption?: boolean }) {
    this.db = db;
    this.requireEncryption = options?.requireEncryption ?? true;
  }

  private assertWritable(): void {
    if (this.requireEncryption && !this.db.isEncrypted()) {
      throw new StorageUnavailableError(
        'Encrypted storage is not active on this device. Offline capture is disabled to protect student tokens.'
      );
    }
  }

  async enqueueCapture(
    input: EnqueueCaptureInput
  ): Promise<{ saved: boolean; duplicateOfOperationId: string | null; row: OfflineCaptureRow }> {
    this.assertWritable();
    try {
      return await this.db.withTransaction(async () => {
        const existing = await this.db.get<OfflineCaptureRow>(
          `SELECT * FROM offline_captures
           WHERE account_uid = ? AND session_id = ? AND action = ? AND local_dedup_tag = ?
           LIMIT 1`,
          [input.accountUid, input.sessionId, input.action, input.localDedupTag]
        );
        if (existing) {
          return { saved: false, duplicateOfOperationId: existing.operation_id, row: existing };
        }

        const row: OfflineCaptureRow = {
          operation_id: input.operationId,
          account_uid: input.accountUid,
          device_id: input.deviceId,
          assignment_id: input.assignmentId,
          event_id: input.eventId,
          session_id: input.sessionId,
          gate_id: input.gateId,
          action: input.action,
          qr_payload: input.qrPayload,
          local_dedup_tag: input.localDedupTag,
          claimed_captured_at_ms: input.claimedCapturedAtMs,
          monotonic_seq: input.monotonicSeq,
          last_server_offset_ms: input.lastServerOffsetMs,
          clock_uncertain: input.clockUncertain ? 1 : 0,
          policy_version: input.policyVersion,
          status: 'saved',
          retry_count: 0,
          next_eligible_attempt_ms: input.nowMs,
          lease_owner: null,
          lease_expires_at_ms: null,
          server_ref: null,
          safe_error_code: null,
          created_at_ms: input.nowMs,
          updated_at_ms: input.nowMs,
        };

        await this.db.run(
          `INSERT INTO offline_captures (
            operation_id, account_uid, device_id, assignment_id, event_id, session_id, gate_id,
            action, qr_payload, local_dedup_tag, claimed_captured_at_ms, monotonic_seq,
            last_server_offset_ms, clock_uncertain, policy_version, status, retry_count,
            next_eligible_attempt_ms, lease_owner, lease_expires_at_ms, server_ref,
            safe_error_code, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.operation_id, row.account_uid, row.device_id, row.assignment_id, row.event_id,
            row.session_id, row.gate_id, row.action, row.qr_payload, row.local_dedup_tag,
            row.claimed_captured_at_ms, row.monotonic_seq, row.last_server_offset_ms,
            row.clock_uncertain, row.policy_version, row.status, row.retry_count,
            row.next_eligible_attempt_ms, row.lease_owner, row.lease_expires_at_ms,
            row.server_ref, row.safe_error_code, row.created_at_ms, row.updated_at_ms,
          ]
        );
        return { saved: true, duplicateOfOperationId: null, row };
      });
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError(
        `Scan was not saved (${err instanceof Error ? err.message : 'storage error'}). Stop taking captures and hand over to a spare phone.`
      );
    }
  }

  /**
   * Account-isolated listing: Operator B can NEVER see Operator A's queued items (C05)!
   */
  async listForAccount(accountUid: string, eventId?: string): Promise<OfflineCaptureRow[]> {
    if (eventId) {
      return this.db.all<OfflineCaptureRow>(
        `SELECT * FROM offline_captures WHERE account_uid = ? AND event_id = ? ORDER BY created_at_ms ASC`,
        [accountUid, eventId]
      );
    }
    return this.db.all<OfflineCaptureRow>(
      `SELECT * FROM offline_captures WHERE account_uid = ? ORDER BY created_at_ms ASC`,
      [accountUid]
    );
  }

  async countPendingForAccount(accountUid: string): Promise<number> {
    const row = await this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM offline_captures
       WHERE account_uid = ? AND status IN ('saved', 'uploading')`,
      [accountUid]
    );
    return Number(row?.cnt ?? 0);
  }

  async leaseBatch(params: {
    accountUid: string;
    workerId: string;
    nowMs: number;
    leaseDurationMs: number;
    maxBatchSize: number;
  }): Promise<OfflineCaptureRow[]> {
    return this.db.withTransaction(async () => {
      // Reclaim expired leases after a crash (C09)!
      const rows = await this.db.all<OfflineCaptureRow>(
        `SELECT * FROM offline_captures
         WHERE account_uid = ?
           AND (
             (status = 'saved' AND next_eligible_attempt_ms <= ?)
             OR (status = 'uploading' AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms <= ?)
           )
         ORDER BY created_at_ms ASC
         LIMIT ?`,
        [params.accountUid, params.nowMs, params.nowMs, params.maxBatchSize]
      );

      for (const r of rows) {
        await this.db.run(
          `UPDATE offline_captures
           SET status = 'uploading', lease_owner = ?, lease_expires_at_ms = ?, updated_at_ms = ?
           WHERE operation_id = ? AND account_uid = ?`,
          [params.workerId, params.nowMs + params.leaseDurationMs, params.nowMs, r.operation_id, params.accountUid]
        );
      }
      return rows.map((r) => ({
        ...r,
        status: 'uploading',
        lease_owner: params.workerId,
        lease_expires_at_ms: params.nowMs + params.leaseDurationMs,
      }));
    });
  }

  /**
   * Stores durable safe server reference BEFORE clearing the sensitive QR handle! (Section 11)
   */
  async markAcknowledged(params: {
    accountUid: string;
    operationId: string;
    status: Exclude<LocalQueueStatus, 'saved' | 'uploading'>;
    serverRef: string | null;
    safeErrorCode: string | null;
    nowMs: number;
  }): Promise<void> {
    await this.db.run(
      `UPDATE offline_captures
       SET status = ?, server_ref = ?, qr_payload = NULL, safe_error_code = ?,
           lease_owner = NULL, lease_expires_at_ms = NULL, updated_at_ms = ?
       WHERE operation_id = ? AND account_uid = ?`,
      [params.status, params.serverRef, params.safeErrorCode, params.nowMs, params.operationId, params.accountUid]
    );
  }

  async markRetryable(params: {
    accountUid: string;
    operationId: string;
    retryCount: number;
    nextAttemptMs: number;
    safeErrorCode: string;
    nowMs: number;
  }): Promise<void> {
    await this.db.run(
      `UPDATE offline_captures
       SET status = 'saved', retry_count = ?, next_eligible_attempt_ms = ?, safe_error_code = ?,
           lease_owner = NULL, lease_expires_at_ms = NULL, updated_at_ms = ?
       WHERE operation_id = ? AND account_uid = ?`,
      [params.retryCount, params.nextAttemptMs, params.safeErrorCode, params.nowMs, params.operationId, params.accountUid]
    );
  }

  async discardAccountQueueWithConfirmation(accountUid: string, confirmedLoss: boolean): Promise<number> {
    if (!confirmedLoss) {
      throw new Error('Explicit confirmation required before discarding unsent captures.');
    }
    const res = await this.db.run(`DELETE FROM offline_captures WHERE account_uid = ?`, [accountUid]);
    return res.changes;
  }

  /**
   * Gate readiness drill (Section 11): verifies real encrypted write, read, and delete!
   */
  async runGateReadinessCheck(params: {
    accountUid: string;
    eventId: string;
    assignmentId: string;
    assignmentExpiresAtMs: number;
    lastServerHandshakeMs: number | null;
    policyVersion: number;
    offlineMode: 'none' | 'provisional' | 'review_only';
    estimatedClockDriftMs: number;
    clockUncertain: boolean;
    nowMs: number;
  }): Promise<GateReadinessReport> {
    const warnings: string[] = [];
    const encryptedStorageActive = this.db.isEncrypted();
    let syntheticRoundTripOk = false;

    if (!encryptedStorageActive) {
      warnings.push('Encrypted SQLCipher storage is unavailable. Do not leave coverage with offline capture.');
    } else {
      try {
        const probeKey = `readiness_probe_${params.nowMs}`;
        await this.db.run(`INSERT INTO schema_meta (key, value) VALUES (?, 'ok')`, [probeKey]);
        const got = await this.db.get<{ value: string }>(`SELECT value FROM schema_meta WHERE key = ?`, [probeKey]);
        await this.db.run(`DELETE FROM schema_meta WHERE key = ?`, [probeKey]);
        syntheticRoundTripOk = got?.value === 'ok';
      } catch {
        warnings.push('Failed synthetic storage write/reopen test.');
      }
    }

    if (params.clockUncertain) {
      warnings.push('Phone clock differs noticeably from the last server sample.');
    }
    if (params.offlineMode === 'none') {
      warnings.push('Offline capture is disabled for this session policy.');
    }

    return {
      eventId: params.eventId,
      assignmentId: params.assignmentId,
      assignmentExpiresAtMs: params.assignmentExpiresAtMs,
      lastServerHandshakeMs: params.lastServerHandshakeMs,
      policyVersion: params.policyVersion,
      offlineMode: params.offlineMode,
      encryptedStorageActive,
      syntheticRoundTripOk,
      estimatedClockDriftMs: params.estimatedClockDriftMs,
      clockUncertain: params.clockUncertain,
      shiftReference: params.assignmentId.slice(-6).toUpperCase(),
      ready: encryptedStorageActive && syntheticRoundTripOk && params.offlineMode !== 'none' && !params.clockUncertain && params.lastServerHandshakeMs != null && params.lastServerHandshakeMs > 0 && params.assignmentExpiresAtMs > params.lastServerHandshakeMs,
      warnings,
    };
  }
}
