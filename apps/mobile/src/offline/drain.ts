import { OUTCOME_CODES, type OutcomeCode } from '@kwik/contracts';
import type { OfflineQueueRepository } from './queue.js';
import type { LocalQueueStatus, OfflineCaptureRow } from './types.js';

export interface BatchUploadOutcome {
  operationId: string;
  ok: boolean;
  code: OutcomeCode;
  message: string;
  receiptSuffix?: string | null;
  requestId?: string | null;
  retryable?: boolean;
}

export type UploadBatchFn = (
  assignmentId: string,
  items: {
    operationId: string;
    qrPayload: string;
    sessionId: string;
    gateId: string;
    claimedCapturedAtMs: number;
    clockUncertain: boolean;
  }[]
) => Promise<BatchUploadOutcome[]>;

/**
 * Single drain coordinator per account partition (C09).
 * Prevents reconnect storms & concurrent duplicate uploads while reclaiming expired leases.
 */
export class AccountDrainCoordinator {
  private readonly activeAccounts = new Set<string>();
  private readonly repo: OfflineQueueRepository;
  private readonly uploadBatch: UploadBatchFn;

  constructor(repo: OfflineQueueRepository, uploadBatch: UploadBatchFn) {
    this.repo = repo;
    this.uploadBatch = uploadBatch;
  }

  isDraining(accountUid: string): boolean {
    return this.activeAccounts.has(accountUid);
  }

  async drainOnce(params: {
    accountUid: string;
    workerId: string;
    nowMs: number;
    maxBatchSize?: number;
    leaseDurationMs?: number;
  }): Promise<{ skippedConcurrent: boolean; processed: number; counts: Partial<Record<LocalQueueStatus, number>> }> {
    if (this.activeAccounts.has(params.accountUid)) {
      return { skippedConcurrent: true, processed: 0, counts: {} };
    }
    this.activeAccounts.add(params.accountUid);

    const counts: Partial<Record<LocalQueueStatus, number>> = {};
    let processed = 0;

    try {
      const batch = await this.repo.leaseBatch({
        accountUid: params.accountUid,
        workerId: params.workerId,
        nowMs: params.nowMs,
        leaseDurationMs: params.leaseDurationMs ?? 30_000,
        maxBatchSize: params.maxBatchSize ?? 25,
      });
      if (batch.length === 0) return { skippedConcurrent: false, processed: 0, counts };

      // Group by assignmentId
      const byAsg = new Map<string, OfflineCaptureRow[]>();
      for (const item of batch) {
        const list = byAsg.get(item.assignment_id) ?? [];
        list.push(item);
        byAsg.set(item.assignment_id, list);
      }

      for (const [assignmentId, rows] of byAsg.entries()) {
        const deliverable = rows.filter((r) => r.qr_payload != null);
        if (deliverable.length === 0) continue;

        let outcomes: BatchUploadOutcome[];
        try {
          outcomes = await this.uploadBatch(
            assignmentId,
            deliverable.map((r) => ({
              operationId: r.operation_id,
              qrPayload: r.qr_payload!,
              sessionId: r.session_id,
              gateId: r.gate_id,
              claimedCapturedAtMs: r.claimed_captured_at_ms,
              clockUncertain: r.clock_uncertain === 1,
            }))
          );
        } catch {
          // Network failure before response: revert all leased items with capped exponential backoff + jitter
          for (const r of deliverable) {
            const nextRetry = r.retry_count + 1;
            const delay = Math.min(60_000, 1000 * Math.pow(2, nextRetry)) + Math.floor(Math.random() * 500);
            await this.repo.markRetryable({
              accountUid: params.accountUid,
              operationId: r.operation_id,
              retryCount: nextRetry,
              nextAttemptMs: params.nowMs + delay,
              safeErrorCode: OUTCOME_CODES.OUTCOME_UNKNOWN,
              nowMs: params.nowMs,
            });
          }
          continue;
        }

        const outcomeByOp = new Map(outcomes.map((o) => [o.operationId, o]));
        for (const r of deliverable) {
          const out = outcomeByOp.get(r.operation_id);
          if (!out) {
            const nextRetry = r.retry_count + 1;
            await this.repo.markRetryable({
              accountUid: params.accountUid,
              operationId: r.operation_id,
              retryCount: nextRetry,
              nextAttemptMs: params.nowMs + Math.min(60_000, 1000 * Math.pow(2, nextRetry)),
              safeErrorCode: OUTCOME_CODES.OUTCOME_UNKNOWN,
              nowMs: params.nowMs,
            });
            continue;
          }

          if (out.retryable) {
            const nextRetry = r.retry_count + 1;
            await this.repo.markRetryable({
              accountUid: params.accountUid,
              operationId: r.operation_id,
              retryCount: nextRetry,
              nextAttemptMs: params.nowMs + Math.min(60_000, 1000 * Math.pow(2, nextRetry)),
              safeErrorCode: out.code,
              nowMs: params.nowMs,
            });
            continue;
          }

          const mapped = mapOutcomeToLocalStatus(out.code);
          await this.repo.markAcknowledged({
            accountUid: params.accountUid,
            operationId: r.operation_id,
            status: mapped,
            serverRef: out.receiptSuffix ?? out.requestId ?? null,
            safeErrorCode: mapped === 'confirmed' || mapped === 'duplicate' ? null : out.code,
            nowMs: params.nowMs,
          });
          counts[mapped] = (counts[mapped] ?? 0) + 1;
          processed += 1;
        }
      }

      return { skippedConcurrent: false, processed, counts };
    } finally {
      this.activeAccounts.delete(params.accountUid);
    }
  }
}

function mapOutcomeToLocalStatus(code: OutcomeCode): Exclude<LocalQueueStatus, 'saved' | 'uploading'> {
  switch (code) {
    case OUTCOME_CODES.CHECKED_IN:
    case OUTCOME_CODES.CHECKED_IN_PROVISIONAL:
      return 'confirmed';
    case OUTCOME_CODES.ALREADY_CHECKED_IN:
      return 'duplicate';
    case OUTCOME_CODES.WAIT_FOR_APPROVAL:
    case OUTCOME_CODES.REQUEST_PENDING:
      return 'awaiting_attendee';
    case OUTCOME_CODES.DECLINED:
      return 'declined';
    case OUTCOME_CODES.EXPIRED:
    case OUTCOME_CODES.SETTLEMENT_EXPIRED:
      return 'expired';
    case OUTCOME_CODES.CLOCK_UNCERTAIN:
    case OUTCOME_CODES.SHIFT_REVOKED:
    case OUTCOME_CODES.NEEDS_REVIEW:
      return 'needs_review';
    default:
      return 'rejected';
  }
}
