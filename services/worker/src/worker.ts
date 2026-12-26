import {
  FULL_MANAGED_HEADERS,
  normaliseReadbackRow,
  OUTCOME_CODES,
  projectRowValues,
  rowsEqual,
  type OutcomeCode,
  type ReconciliationSummary,
  type SheetAdapter,
  type DisclosableFieldId,
} from '@kwik/contracts';
import { SheetAdapterError } from './local-test-sink.js';

export interface WorkerIntegrationState {
  destinationKey: string;
  clubId: string;
  eventId: string;
  spreadsheetId: string;
  sheetTabId: number;
  sheetTabTitle: string;
  credentialRef: string;
  expectedAccountEmail: string | null;
  headers: readonly string[];
  extraSchemaFields?: readonly DisclosableFieldId[];
  status: 'connected' | 'paused' | 'reconnect_needed' | 'disconnected' | 'local_only';
  destinationRevision: number;
  nextRowPointer: number; // starts at 2 (row 1 is header)
}

export interface WorkerJobState {
  jobId: string;
  destinationKey: string;
  eventId: string;
  sessionId: string;
  attendanceId: string;
  localRowRef: string;
  action: 'upsert' | 'clear';
  desiredRevision: number;
  attempts: number;
  status: 'pending' | 'leased' | 'delivered' | 'deferred' | 'failed' | 'paused' | 'quarantined';
  lastErrorCode: string | null;
}

export interface WorkerDesiredRecord {
  attendanceId: string;
  localRowRef: string;
  sessionName: string;
  timestampIsoWithOffset: string;
  attendanceStatus: 'confirmed' | 'corrected' | 'provisional' | 'redacted' | 'cleared';
  currentRevision: number;
  approvedFields: readonly DisclosableFieldId[];
  approvedValues: Partial<Record<DisclosableFieldId, string>>;
  suppressed: boolean;
}

export interface WorkerRowMapEntry {
  rowIndex: number;
  sheetTabId: number;
  lastWrittenRevision: number;
  status: 'reserved' | 'written' | 'cleared' | 'quarantined';
}

export interface WorkerStoreAdapter {
  getIntegration(destinationKey: string): Promise<WorkerIntegrationState | null>;
  updateIntegration(destinationKey: string, patch: Partial<WorkerIntegrationState> & { lastVerifiedAtMs?: number; lastWriteAtMs?: number; lastErrorCode?: string | null; sharingStatus?: string }): Promise<void>;
  getDesiredRecord(attendanceId: string): Promise<WorkerDesiredRecord | null>;
  reserveOrGetRowMap(destinationKey: string, localRowRef: string, sheetTabId: number): Promise<WorkerRowMapEntry>;
  updateRowMap(destinationKey: string, localRowRef: string, patch: Partial<WorkerRowMapEntry>): Promise<void>;
  listRowMaps(destinationKey: string): Promise<(WorkerRowMapEntry & { localRowRef: string; attendanceId?: string })[]>;
  listDesiredRecordsForEvent(eventId: string): Promise<WorkerDesiredRecord[]>;
  markJob(jobId: string, patch: { status: WorkerJobState['status']; lastErrorCode?: string | null; nextAttemptAtMs?: number; leaseExpiresAtMs?: number | null; attempts?: number; updatedAtMs: number }): Promise<void>;
  updateAttendanceExportStatus(attendanceId: string, exportStatus: 'pending' | 'delivered' | 'paused' | 'failed' | 'cleared'): Promise<void>;
}

export interface ProcessJobOutcome {
  ok: boolean;
  code: OutcomeCode;
  status: WorkerJobState['status'];
  rowIndex?: number;
  message: string;
  retryAfterMs?: number;
}

export function computeBackoffMs(attempts: number, baseMs: number = 1000, capMs: number = 60_000, jitterRatio: number = 0.2): number {
  const exp = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempts - 1)));
  const jitter = Math.floor(exp * jitterRatio * Math.random());
  return Math.min(capMs, exp + jitter);
}

/**
 * Validates managed tab headers match the exact agreed positional schema (D09).
 */
export function validateHeaders(actualHeaders: readonly string[], expectedHeaders: readonly string[]): {
  valid: boolean;
  mismatches: string[];
} {
  const mismatches: string[] = [];
  for (let i = 0; i < expectedHeaders.length; i += 1) {
    const exp = expectedHeaders[i] ?? '';
    const act = (actualHeaders[i] ?? '').trim();
    if (act !== exp) {
      mismatches.push(`Column ${i + 1}: expected "${exp}", found "${act || '(empty)'}".`);
    }
  }
  return { valid: mismatches.length === 0, mismatches };
}

/**
 * Processes a single durable export job safely (Section 12):
 * 1. Verifies binding is active & sharing is not public (D02, D07).
 * 2. Honors deletion suppression markers so delayed create jobs NEVER repopulate cleared rows (D08).
 * 3. Defers obsolete revisions in favor of the latest desired attendance state.
 * 4. Validates header schema before writing (D09).
 * 5. Reserves one deterministic row position (never blind `values.append`).
 * 6. Reads back the reserved row before writing — if already matches expected ref & revision, marks delivered! (D01).
 * 7. Refuses to overwrite a foreign row or moved row (`ROW_CONFLICT` / `ROW_MOVED` -> D03).
 * 8. Writes explicit `""` for every unapproved/denied/cleared cell using `RAW` input (D04, D05).
 * 9. Re-reads after write with trailing-empty normalisation to confirm delivery.
 */
export async function processExportJob(params: {
  job: WorkerJobState;
  store: WorkerStoreAdapter;
  adapter: SheetAdapter;
  nowMs: number;
}): Promise<ProcessJobOutcome> {
  const { job, store, adapter, nowMs } = params;
  const integration = await store.getIntegration(job.destinationKey);
  if (!integration || integration.status === 'disconnected' || integration.status === 'local_only') {
    await store.markJob(job.jobId, {
      status: 'paused',
      lastErrorCode: OUTCOME_CODES.EXPORT_PAUSED,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    return { ok: false, code: OUTCOME_CODES.EXPORT_PAUSED, status: 'paused', message: 'Destination is disconnected or paused.' };
  }
  if (integration.status === 'paused' || integration.status === 'reconnect_needed') {
    await store.markJob(job.jobId, {
      status: 'paused',
      lastErrorCode: integration.status === 'reconnect_needed' ? OUTCOME_CODES.RECONNECT_NEEDED : OUTCOME_CODES.EXPORT_PAUSED,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    await store.updateAttendanceExportStatus(job.attendanceId, 'paused');
    return {
      ok: false,
      code: integration.status === 'reconnect_needed' ? OUTCOME_CODES.RECONNECT_NEEDED : OUTCOME_CODES.EXPORT_PAUSED,
      status: 'paused',
      message: 'Export paused until destination is reconnected or resumed.',
    };
  }

  const desired = await store.getDesiredRecord(job.attendanceId);
  if (!desired) {
    await store.markJob(job.jobId, {
      status: 'quarantined',
      lastErrorCode: OUTCOME_CODES.NOT_FOUND,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    return { ok: false, code: OUTCOME_CODES.NOT_FOUND, status: 'quarantined', message: 'Attendance record no longer exists.' };
  }

  // D08: Never let a stale create/upsert job repopulate a deleted/suppressed record!
  if (desired.suppressed && job.action === 'upsert') {
    await store.markJob(job.jobId, {
      status: 'deferred',
      lastErrorCode: OUTCOME_CODES.SUPPRESSED_DELETED,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    return {
      ok: true,
      code: OUTCOME_CODES.SUPPRESSED_DELETED,
      status: 'deferred',
      message: 'Skipped stale create job because record was deliberately removed.',
    };
  }

  // Coalesce stale revision jobs in favor of latest desired revision
  if (job.action === 'upsert' && job.desiredRevision < desired.currentRevision) {
    await store.markJob(job.jobId, {
      status: 'deferred',
      lastErrorCode: null,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    return {
      ok: true,
      code: OUTCOME_CODES.OK,
      status: 'deferred',
      message: 'Superseded by a newer attendance revision.',
    };
  }

  const headers = integration.headers.length > 0 ? integration.headers : FULL_MANAGED_HEADERS;
  const colCount = headers.length;
  const localRefColIdx = headers.indexOf('Local Ref');
  const revisionColIdx = headers.indexOf('Revision');

  try {
    // 1. Inspect destination & sharing posture (D02, D06, D07)
    const meta = await adapter.inspectDestination({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: integration.sheetTabId,
      sheetTabTitle: integration.sheetTabTitle,
    });

    if (integration.expectedAccountEmail && meta.accountEmail.toLowerCase() !== integration.expectedAccountEmail.toLowerCase()) {
      await store.updateIntegration(job.destinationKey, { status: 'reconnect_needed', lastErrorCode: OUTCOME_CODES.RECONNECT_NEEDED });
      await store.markJob(job.jobId, { status: 'paused', lastErrorCode: OUTCOME_CODES.RECONNECT_NEEDED, updatedAtMs: nowMs, leaseExpiresAtMs: null });
      return { ok: false, code: OUTCOME_CODES.RECONNECT_NEEDED, status: 'paused', message: 'Connected account does not match authorised club account.' };
    }

    if (meta.sharingStatus === 'public_warning') {
      await store.updateIntegration(job.destinationKey, {
        status: 'paused',
        sharingStatus: 'public_warning',
        lastErrorCode: OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,
      });
      await store.markJob(job.jobId, {
        status: 'paused',
        lastErrorCode: OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      await store.updateAttendanceExportStatus(job.attendanceId, 'paused');
      return {
        ok: false,
        code: OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,
        status: 'paused',
        message: 'Spreadsheet is publicly accessible. Private exports are paused until sharing is restricted.',
      };
    }

    // 2. Verify header row before touching any data row (D09)
    const headerRows = await adapter.readRange({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: meta.sheetTabId,
      sheetTabTitle: meta.sheetTabTitle,
      startRow: 1,
      endRow: 1,
      columnCount: colCount,
    });
    const headerCheck = validateHeaders(headerRows[0] ?? [], headers);
    if (!headerCheck.valid) {
      await store.updateIntegration(job.destinationKey, {
        status: 'paused',
        lastErrorCode: OUTCOME_CODES.HEADER_MISMATCH,
      });
      await store.markJob(job.jobId, {
        status: 'quarantined',
        lastErrorCode: OUTCOME_CODES.HEADER_MISMATCH,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      return {
        ok: false,
        code: OUTCOME_CODES.HEADER_MISMATCH,
        status: 'quarantined',
        message: `Header mismatch detected: ${headerCheck.mismatches.join(' ')}`,
      };
    }

    // 3. Reserve or retrieve deterministic row position in rowMap
    const rowMap = await store.reserveOrGetRowMap(job.destinationKey, desired.localRowRef, meta.sheetTabId);
    const effectiveStatus = desired.suppressed || job.action === 'clear' ? 'cleared' : desired.attendanceStatus;
    const expectedValues = projectRowValues({
      timestampIsoWithOffset: desired.timestampIsoWithOffset,
      approvedFields: desired.approvedFields,
      approvedValues: desired.approvedValues,
      sessionName: desired.sessionName,
      attendanceStatus: effectiveStatus,
      localRowRef: desired.localRowRef,
      revision: desired.currentRevision,
      includeExtended: headers.length > 7,
      extraSchemaFields: integration.extraSchemaFields,
    });

    // 4. Read reserved row BEFORE writing (D01, D03)
    const existingRows = await adapter.readRange({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: meta.sheetTabId,
      sheetTabTitle: meta.sheetTabTitle,
      startRow: rowMap.rowIndex,
      endRow: rowMap.rowIndex,
      columnCount: colCount,
    });
    const existing = normaliseReadbackRow(existingRows[0] ?? [], colCount);
    const isBlankRow = existing.every((c) => c === '');
    const existingRef = localRefColIdx >= 0 ? existing[localRefColIdx] : '';

    // D01: If an earlier timed-out write ALREADY landed exact expected values, mark delivered without writing again!
    if (rowsEqual(existing, expectedValues, colCount)) {
      await store.updateRowMap(job.destinationKey, desired.localRowRef, {
        lastWrittenRevision: desired.currentRevision,
        status: effectiveStatus === 'cleared' ? 'cleared' : 'written',
      });
      await store.markJob(job.jobId, {
        status: 'delivered',
        lastErrorCode: null,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      await store.updateIntegration(job.destinationKey, {
        lastVerifiedAtMs: nowMs,
        lastErrorCode: null,
        sharingStatus: meta.sharingStatus,
      });
      await store.updateAttendanceExportStatus(job.attendanceId, effectiveStatus === 'cleared' ? 'cleared' : 'delivered');
      return {
        ok: true,
        code: OUTCOME_CODES.EXPORT_DELIVERED,
        status: 'delivered',
        rowIndex: rowMap.rowIndex,
        message: `Verified existing row ${rowMap.rowIndex} matches revision ${desired.currentRevision} (no duplicate write).`,
      };
    }

    // D03: Refuse to overwrite another attendee's row or unrelated content!
    if (!isBlankRow && existingRef !== desired.localRowRef) {
      await store.updateRowMap(job.destinationKey, desired.localRowRef, { status: 'quarantined' });
      await store.markJob(job.jobId, {
        status: 'quarantined',
        lastErrorCode: existingRef ? OUTCOME_CODES.ROW_MOVED : OUTCOME_CODES.ROW_CONFLICT,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      return {
        ok: false,
        code: existingRef ? OUTCOME_CODES.ROW_MOVED : OUTCOME_CODES.ROW_CONFLICT,
        status: 'quarantined',
        rowIndex: rowMap.rowIndex,
        message: `Row ${rowMap.rowIndex} holds a different record (${existingRef || 'foreign content'}). Reconcile before writing.`,
      };
    }

    // 5. Write complete deterministic RAW row (explicit "" for every blank/denied/removed cell -> D04, D05)
    await adapter.writeRowRaw({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: meta.sheetTabId,
      sheetTabTitle: meta.sheetTabTitle,
      rowIndex: rowMap.rowIndex,
      values: expectedValues,
    });

    // 6. Read back to verify exact persisted cells (normalising trailing empties)
    const verifyRows = await adapter.readRange({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: meta.sheetTabId,
      sheetTabTitle: meta.sheetTabTitle,
      startRow: rowMap.rowIndex,
      endRow: rowMap.rowIndex,
      columnCount: colCount,
    });
    const verifiedRow = normaliseReadbackRow(verifyRows[0] ?? [], colCount);
    const matches = rowsEqual(verifiedRow, expectedValues, colCount);
    const verifiedRev = revisionColIdx >= 0 ? Number(verifiedRow[revisionColIdx]) : desired.currentRevision;

    if (!matches && Number.isFinite(verifiedRev) && verifiedRev !== desired.currentRevision) {
      await store.markJob(job.jobId, {
        status: 'quarantined',
        lastErrorCode: OUTCOME_CODES.ROW_CONFLICT,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      return {
        ok: false,
        code: OUTCOME_CODES.ROW_CONFLICT,
        status: 'quarantined',
        rowIndex: rowMap.rowIndex,
        message: 'Post-write verification detected concurrent modification. Reconcile required.',
      };
    }

    await store.updateRowMap(job.destinationKey, desired.localRowRef, {
      lastWrittenRevision: desired.currentRevision,
      status: effectiveStatus === 'cleared' ? 'cleared' : 'written',
    });
    await store.markJob(job.jobId, {
      status: 'delivered',
      lastErrorCode: null,
      updatedAtMs: nowMs,
      leaseExpiresAtMs: null,
    });
    await store.updateIntegration(job.destinationKey, {
      lastWriteAtMs: nowMs,
      lastVerifiedAtMs: nowMs,
      lastErrorCode: null,
      sharingStatus: meta.sharingStatus,
      sheetTabTitle: meta.sheetTabTitle,
    });
    await store.updateAttendanceExportStatus(job.attendanceId, effectiveStatus === 'cleared' ? 'cleared' : 'delivered');

    return {
      ok: true,
      code: OUTCOME_CODES.EXPORT_DELIVERED,
      status: 'delivered',
      rowIndex: rowMap.rowIndex,
      message: effectiveStatus === 'cleared' ? `Cleared row ${rowMap.rowIndex}.` : `Delivered row ${rowMap.rowIndex} (rev ${desired.currentRevision}).`,
    };
  } catch (err) {
    if (err instanceof SheetAdapterError) {
      const nextAttempts = job.attempts + 1;
      if (err.code === 'REVOKED' || err.code === 'FORBIDDEN') {
        await store.updateIntegration(job.destinationKey, {
          status: 'reconnect_needed',
          lastErrorCode: OUTCOME_CODES.RECONNECT_NEEDED,
        });
        await store.markJob(job.jobId, {
          status: 'paused',
          lastErrorCode: OUTCOME_CODES.RECONNECT_NEEDED,
          attempts: nextAttempts,
          updatedAtMs: nowMs,
          leaseExpiresAtMs: null,
        });
        await store.updateAttendanceExportStatus(job.attendanceId, 'paused');
        return {
          ok: false,
          code: OUTCOME_CODES.RECONNECT_NEEDED,
          status: 'paused',
          message: err.message,
        };
      }
      if (err.retryable) {
        const delay = err.retryAfterMs ?? computeBackoffMs(nextAttempts);
        await store.markJob(job.jobId, {
          status: 'pending',
          lastErrorCode:
            err.code === 'RATE_LIMITED'
              ? OUTCOME_CODES.PROVIDER_RATE_LIMITED
              : err.code === 'TIMEOUT'
                ? OUTCOME_CODES.PROVIDER_TIMEOUT
                : OUTCOME_CODES.PROVIDER_ERROR,
          attempts: nextAttempts,
          nextAttemptAtMs: nowMs + delay,
          updatedAtMs: nowMs,
          leaseExpiresAtMs: null,
        });
        return {
          ok: false,
          code:
            err.code === 'RATE_LIMITED'
              ? OUTCOME_CODES.PROVIDER_RATE_LIMITED
              : err.code === 'TIMEOUT'
                ? OUTCOME_CODES.PROVIDER_TIMEOUT
                : OUTCOME_CODES.PROVIDER_ERROR,
          status: 'pending',
          message: err.message,
          retryAfterMs: delay,
        };
      }
      await store.markJob(job.jobId, {
        status: 'failed',
        lastErrorCode: OUTCOME_CODES.PROVIDER_ERROR,
        attempts: nextAttempts,
        updatedAtMs: nowMs,
        leaseExpiresAtMs: null,
      });
      await store.updateAttendanceExportStatus(job.attendanceId, 'failed');
      return { ok: false, code: OUTCOME_CODES.PROVIDER_ERROR, status: 'failed', message: err.message };
    }
    throw err;
  }
}

/**
 * Reconciles expected attendance records & revisions against the managed spreadsheet tab.
 */
export async function reconcileDestination(params: {
  destinationKey: string;
  store: WorkerStoreAdapter;
  adapter: SheetAdapter;
  nowMs: number;
}): Promise<ReconciliationSummary> {
  const { destinationKey, store, adapter, nowMs } = params;
  const integration = await store.getIntegration(destinationKey);
  if (!integration) {
    throw new Error(`Integration "${destinationKey}" not found.`);
  }
  const headers = integration.headers.length > 0 ? integration.headers : FULL_MANAGED_HEADERS;
  const colCount = headers.length;
  const localRefIdx = headers.indexOf('Local Ref');
  const revIdx = headers.indexOf('Revision');

  const meta = await adapter.inspectDestination({
    credentialRef: integration.credentialRef,
    spreadsheetId: integration.spreadsheetId,
    sheetTabId: integration.sheetTabId,
    sheetTabTitle: integration.sheetTabTitle,
  });
  const read = await adapter.readAllManaged({
    credentialRef: integration.credentialRef,
    spreadsheetId: integration.spreadsheetId,
    sheetTabId: meta.sheetTabId,
    sheetTabTitle: meta.sheetTabTitle,
    columnCount: colCount,
  });

  const headerCheck = validateHeaders(read.headers, headers);
  const desiredRecords = await store.listDesiredRecordsForEvent(integration.eventId);
  const rowMaps = await store.listRowMaps(destinationKey);
  const expectedRowByRef = new Map<string, number>();
  for (const rm of rowMaps) {
    expectedRowByRef.set(rm.localRowRef, rm.rowIndex);
  }

  const foundByRef = new Map<string, { rowIndex: number; values: string[] }[]>();
  const foreignRows: { rowIndex: number; actualRef: string }[] = [];
  const desiredByRef = new Map<string, WorkerDesiredRecord>();
  for (const d of desiredRecords) desiredByRef.set(d.localRowRef, d);

  for (const r of read.rows) {
    const norm = normaliseReadbackRow(r.values, colCount);
    if (norm.every((c) => c === '')) continue;
    const ref = localRefIdx >= 0 ? norm[localRefIdx] ?? '' : '';
    if (!ref || !desiredByRef.has(ref)) {
      foreignRows.push({ rowIndex: r.rowIndex, actualRef: ref || '(no ref)' });
      continue;
    }
    const list = foundByRef.get(ref) ?? [];
    list.push({ rowIndex: r.rowIndex, values: norm });
    foundByRef.set(ref, list);
  }

  const missingRefs: string[] = [];
  const staleRefs: ReconciliationSummary['staleRefs'] = [];
  const movedRefs: ReconciliationSummary['movedRefs'] = [];
  const duplicatedRefs: ReconciliationSummary['duplicatedRefs'] = [];
  const clearedRefs: string[] = [];
  let matchedCount = 0;

  for (const d of desiredRecords) {
    const hits = foundByRef.get(d.localRowRef) ?? [];
    if (d.suppressed) {
      if (hits.length === 0 || hits.every((h) => h.values.every((c) => c === ''))) {
        clearedRefs.push(d.localRowRef);
      } else {
        // Stale suppressed row still visible — flag as stale so repair clears it!
        staleRefs.push({
          localRowRef: d.localRowRef,
          expectedRevision: d.currentRevision,
          actualRevision: revIdx >= 0 ? Number(hits[0]!.values[revIdx]) : null,
          rowIndex: hits[0]!.rowIndex,
        });
      }
      continue;
    }

    if (hits.length === 0) {
      missingRefs.push(d.localRowRef);
      continue;
    }
    if (hits.length > 1) {
      duplicatedRefs.push({ localRowRef: d.localRowRef, rows: hits.map((h) => h.rowIndex) });
      continue;
    }
    const hit = hits[0]!;
    const expectedRow = expectedRowByRef.get(d.localRowRef);
    if (expectedRow != null && hit.rowIndex !== expectedRow) {
      movedRefs.push({ localRowRef: d.localRowRef, expectedRow, actualRow: hit.rowIndex });
    }
    const expectedVals = projectRowValues({
      timestampIsoWithOffset: d.timestampIsoWithOffset,
      approvedFields: d.approvedFields,
      approvedValues: d.approvedValues,
      sessionName: d.sessionName,
      attendanceStatus: d.attendanceStatus,
      localRowRef: d.localRowRef,
      revision: d.currentRevision,
      includeExtended: headers.length > 7,
      extraSchemaFields: integration.extraSchemaFields,
    });
    if (!rowsEqual(hit.values, expectedVals, colCount)) {
      const actualRev = revIdx >= 0 ? Number(hit.values[revIdx]) : null;
      staleRefs.push({
        localRowRef: d.localRowRef,
        expectedRevision: d.currentRevision,
        actualRevision: Number.isFinite(actualRev) ? actualRev : null,
        rowIndex: hit.rowIndex,
      });
      continue;
    }
    matchedCount += 1;
  }

  const publicRisk = meta.sharingStatus === 'public_warning';
  if (publicRisk) {
    await store.updateIntegration(destinationKey, {
      status: 'paused',
      sharingStatus: 'public_warning',
      lastErrorCode: OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,
      lastVerifiedAtMs: nowMs,
    });
  } else {
    await store.updateIntegration(destinationKey, {
      sharingStatus: meta.sharingStatus,
      lastVerifiedAtMs: nowMs,
    });
  }

  return {
    destinationKey,
    checkedAtIso: new Date(nowMs).toISOString(),
    sharingStatus: meta.sharingStatus,
    headersValid: headerCheck.valid,
    headerMismatchDetails: headerCheck.mismatches,
    expectedCount: desiredRecords.filter((d) => !d.suppressed).length,
    matchedCount,
    missingRefs,
    staleRefs,
    movedRefs,
    duplicatedRefs,
    foreignRows,
    clearedRefs,
    publicRisk,
  };
}
