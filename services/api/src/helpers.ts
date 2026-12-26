import {
  OUTCOME_CODES,
  type ClubRole,
  type CommandResponse,
  type OutcomeCode,
  type DisclosableFieldId,
} from '@kwik/contracts';
import { formatIsoWithOffset } from '@kwik/domain';
import {
  randomTokenBase64Url,
  sha256Hex,
  type WorkerDesiredRecord,
  type WorkerIntegrationState,
  type WorkerJobState,
  type WorkerRowMapEntry,
  type WorkerStoreAdapter,
} from '@kwik/worker';
import type { KwikServerContext } from './firebase.js';

export class ApiError extends Error {
  readonly status: number;
  readonly code: OutcomeCode;
  readonly retryable: boolean;
  readonly nextAction?: string;

  constructor(status: number, code: OutcomeCode, message: string, retryable: boolean = false, nextAction?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.nextAction = nextAction;
  }
}

export interface AuthPrincipal {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  authTimeMs: number;
  displayName: string | null;
  sessionId?: string | null;
}

export async function authenticateRequest(
  ctx: KwikServerContext,
  authHeader: string | undefined,
  sessionHeader?: string | undefined
): Promise<AuthPrincipal> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'Sign in to continue.');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'Sign in to continue.');
  }
  try {
    const decoded = await ctx.auth.verifyIdToken(token, true);
    const authTimeMs = typeof decoded.auth_time === 'number' ? decoded.auth_time * 1000 : ctx.clock.nowMs();

    // Check server-side global revocation marker (K08) and per-device session registry (A7)
    const accSnap = await ctx.db.collection('accounts').doc(decoded.uid).get();
    if (accSnap.exists) {
      if (['locked', 'deletion_pending', 'closed', 'limited_pending_review'].includes(String(accSnap.data()?.['lifecycle']))) {
        throw new ApiError(403, OUTCOME_CODES.ACCOUNT_RESTRICTED, 'This account needs review. Contact support.');
      }
      const revokedAfterMs = Number(accSnap.data()?.['revokedAfterMs'] ?? 0);
      if (revokedAfterMs > 0 && authTimeMs < revokedAfterMs) {
        throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'This session was signed out. Sign in again.');
      }
    }

    const sessionId = typeof sessionHeader === 'string' && sessionHeader.trim() ? sessionHeader.trim() : null;
    if (sessionId) {
      const sesSnap = await ctx.db
        .collection('sessionRegistry')
        .doc(decoded.uid)
        .collection('sessions')
        .doc(sessionId)
        .get();
      if (!sesSnap.exists || sesSnap.data()?.['status'] !== 'active') {
        throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'This device session was revoked. Sign in again.');
      }
    }

    return {
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: Boolean(decoded.email_verified),
      authTimeMs,
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
      sessionId,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'Your session expired. Sign in again.');
  }
}

export function requireRecentAuth(principal: AuthPrincipal, nowMs: number, maxAgeMs: number = 10 * 60_000): void {
  if (nowMs - principal.authTimeMs > maxAgeMs) {
    throw new ApiError(
      403,
      OUTCOME_CODES.RECENT_AUTH_REQUIRED,
      'Please verify your sign-in again before completing this sensitive action.'
    );
  }
}

export async function requireClubRole(
  ctx: KwikServerContext,
  uid: string,
  clubId: string,
  allowedRoles: readonly ClubRole[]
): Promise<ClubRole> {
  const doc = await ctx.db.collection('memberships').doc(`${clubId}_${uid}`).get();
  if (!doc.exists) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'You do not have access to this club.');
  }
  const data = doc.data() as { role: ClubRole; status: string; effectiveFromMs?:number; effectiveUntilMs?: number | null };
  if (data.status !== 'active' || (data.effectiveFromMs && data.effectiveFromMs>ctx.clock.nowMs())) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Your club membership is not active.');
  }
  if (data.effectiveUntilMs != null && data.effectiveUntilMs <= ctx.clock.nowMs()) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Your club membership has ended.');
  }
  if (!allowedRoles.includes(data.role)) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Your role does not permit this action.');
  }
  return data.role;
}

const memoryRateBuckets = new Map<string, { windowStartMs: number; count: number }>();

/**
 * Sliding-window rate limiter (avoids hot-document Firestore transaction contention
 * during legitimate multi-scanner arrival waves while still capping abuse).
 */
export async function enforceRateLimit(
  ctx: KwikServerContext,
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): Promise<void> {
  const nowMs = ctx.clock.nowMs();
  const key = sha256Hex(bucketKey).slice(0, 32);
  const data = memoryRateBuckets.get(key);
  if (!data || nowMs - data.windowStartMs >= windowMs) {
    if (memoryRateBuckets.size > 5000) memoryRateBuckets.clear();
    memoryRateBuckets.set(key, { windowStartMs: nowMs, count: 1 });
    return;
  }
  if (data.count >= maxRequests) {
    ctx.metrics.rateLimitedTotal += 1;
    throw new ApiError(429, OUTCOME_CODES.RATE_LIMITED, 'Too many attempts. Wait a moment and try again.', true);
  }
  data.count += 1;
}

export function makeResponse<T>(params: {
  ok: boolean;
  code: OutcomeCode;
  operationId: string;
  serverTimeMs: number;
  message: string;
  retryable?: boolean;
  retryAfterMs?: number;
  nextAction?: string;
  data?: T;
}): CommandResponse<T> {
  return {
    ok: params.ok,
    code: params.code,
    operationId: params.operationId,
    serverTimeMs: params.serverTimeMs,
    message: params.message,
    retryable: params.retryable ?? false,
    retryAfterMs: params.retryAfterMs,
    nextAction: params.nextAction,
    data: params.data,
  };
}

export function fingerprintPayload(actorUid: string, action: string, payload: unknown): string {
  const canonical = JSON.stringify(sortKeys(payload));
  return sha256Hex(`${actorUid}|${action}|${canonical}`);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = sortKeys(v);
    }
    return out;
  }
  return value;
}

export function shortReceiptSuffix(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const raw = randomTokenBase64Url(6).toUpperCase().replace(/[^A-Z0-9]/g, '');
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    const ch = raw[i];
    out += ch && chars.includes(ch) ? ch : chars[(i * 7 + raw.length) % chars.length];
  }
  return out;
}

export function generateLocalRowRef(): string {
  return `kw-${randomTokenBase64Url(9).replace(/[-_]/g, '').slice(0, 10)}`;
}

export function generateEventCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = Buffer.from(randomTokenBase64Url(8), 'base64url');
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += chars[(bytes[i] ?? i) % chars.length];
  }
  return out;
}

export function generateShortInviteCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = Buffer.from(randomTokenBase64Url(6), 'base64url');
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[(bytes[i] ?? i) % chars.length];
  }
  return out;
}

export async function writeAuditRecord(
  ctx: KwikServerContext,
  entry: {
    actorUid: string;
    clubId?: string | null;
    eventId?: string | null;
    action: string;
    resourceRef: string;
    result: string;
    metadata?: Record<string, string | number | boolean | null>;
  }
): Promise<void> {
  const id = `aud_${ctx.clock.nowMs()}_${randomTokenBase64Url(5)}`;
  await ctx.db.collection('audit').doc(id).set({
    auditId: id,
    actorUid: entry.actorUid,
    clubId: entry.clubId ?? null,
    eventId: entry.eventId ?? null,
    action: entry.action,
    resourceRef: entry.resourceRef,
    result: entry.result,
    metadata: entry.metadata ?? {},
    atMs: ctx.clock.nowMs(),
  });
}

export async function assertScanningNotPaused(ctx: KwikServerContext): Promise<void> {
  const doc = await ctx.db.collection('systemState').doc('controls').get();
  if (doc.exists && doc.data()?.['scanningPaused'] === true) {
    const reason = String(doc.data()?.['pauseReason'] ?? 'Scanning is temporarily paused by the coordinator.');
    throw new ApiError(503, OUTCOME_CODES.SCANNING_PAUSED, reason, true, 'Direct attendees to the staffed help desk.');
  }
}

export function createFirestoreWorkerStore(ctx: KwikServerContext): WorkerStoreAdapter {
  return {
    async getIntegration(destinationKey: string): Promise<WorkerIntegrationState | null> {
      const snap = await ctx.db.collection('integrations').doc(destinationKey).get();
      if (!snap.exists) return null;
      const d = snap.data() as Record<string, unknown>;
      if (d['provider']==='none' || !d['spreadsheetId'] || !d['credentialRef']) return null;
      return {
        destinationKey,
        clubId: String(d['clubId']),
        eventId: String(d['eventId']),
        spreadsheetId: String(d['spreadsheetId']),
        sheetTabId: Number(d['sheetTabId'] ?? 1),
        sheetTabTitle: String(d['sheetTabTitle'] ?? 'Attendance'),
        credentialRef: String(d['credentialRef']),
        expectedAccountEmail: d['accountEmail'] ? String(d['accountEmail']) : null,
        headers: Array.isArray(d['columns']) ? (d['columns'] as string[]) : [],
        extraSchemaFields: Array.isArray(d['extraSchemaFields'])
          ? (d['extraSchemaFields'] as DisclosableFieldId[])
          : undefined,
        status: (d['status'] as WorkerIntegrationState['status']) ?? 'local_only',
        destinationRevision: Number(d['destinationRevision'] ?? 1),
        nextRowPointer: Number(d['nextRowPointer'] ?? 2),
      };
    },
    async updateIntegration(destinationKey, patch): Promise<void> {
      await ctx.db.collection('integrations').doc(destinationKey).set(patch, { merge: true });
    },
    async getDesiredRecord(attendanceId: string): Promise<WorkerDesiredRecord | null> {
      const [attSnap, supSnap] = await Promise.all([
        ctx.db.collection('attendance').doc(attendanceId).get(),
        ctx.db.collection('suppressions').doc(attendanceId).get(),
      ]);
      if (!attSnap.exists) return null;
      const att = attSnap.data() as {
        attendanceId: string;
        localRowRef: string;
        sessionName: string;
        acceptedAtMs: number;
        timezone: string;
        evidenceQuality: string;
        lifecycle: string;
        currentRevision: number;
        snapshotId: string;
        approvedFields: DisclosableFieldId[];
      };
      const snapDoc = await ctx.db.collection('snapshots').doc(att.snapshotId).get();
      const snapData = snapDoc.exists
        ? (snapDoc.data() as {
            approvedFields: DisclosableFieldId[];
            values: Partial<Record<DisclosableFieldId, string>>;
            redacted: boolean;
          })
        : null;
      const suppressed = supSnap.exists || Boolean(snapData?.redacted) || att.lifecycle === 'redacted';
      const status = suppressed
        ? 'cleared'
        : att.lifecycle === 'corrected'
          ? 'corrected'
          : att.evidenceQuality === 'provisional'
            ? 'provisional'
            : 'confirmed';

      return {
        attendanceId: att.attendanceId,
        localRowRef: att.localRowRef,
        sessionName: att.sessionName,
        timestampIsoWithOffset: formatIsoWithOffset(att.acceptedAtMs, att.timezone || 'Asia/Kolkata'),
        attendanceStatus: status,
        currentRevision: att.currentRevision,
        approvedFields: snapData?.approvedFields ?? att.approvedFields ?? [],
        approvedValues: snapData?.values ?? {},
        suppressed,
      };
    },
    async reserveOrGetRowMap(destinationKey, localRowRef, sheetTabId): Promise<WorkerRowMapEntry> {
      const ref = ctx.db.collection('rowMap').doc(`${destinationKey}_${localRowRef}`);
      const intRef = ctx.db.collection('integrations').doc(destinationKey);
      return ctx.db.runTransaction(async (tx) => {
        const [rmSnap, intSnap] = await Promise.all([tx.get(ref), tx.get(intRef)]);
        if (rmSnap.exists) {
          const d = rmSnap.data() as WorkerRowMapEntry;
          return d;
        }
        const nextRowPointer = Number(intSnap.data()?.['nextRowPointer'] ?? 2);
        const entry: WorkerRowMapEntry = {
          rowIndex: nextRowPointer,
          sheetTabId,
          lastWrittenRevision: 0,
          status: 'reserved',
        };
        tx.set(ref, { ...entry, destinationKey, localRowRef, createdAtMs: ctx.clock.nowMs() });
        tx.update(intRef, { nextRowPointer: nextRowPointer + 1 });
        return entry;
      });
    },
    async updateRowMap(destinationKey, localRowRef, patch): Promise<void> {
      await ctx.db.collection('rowMap').doc(`${destinationKey}_${localRowRef}`).set(patch, { merge: true });
    },
    async listRowMaps(destinationKey) {
      const qs = await ctx.db.collection('rowMap').where('destinationKey', '==', destinationKey).get();
      return qs.docs.map((d) => d.data() as WorkerRowMapEntry & { localRowRef: string });
    },
    async listDesiredRecordsForEvent(eventId: string): Promise<WorkerDesiredRecord[]> {
      const qs = await ctx.db.collection('attendance').where('eventId', '==', eventId).get();
      const out: WorkerDesiredRecord[] = [];
      for (const doc of qs.docs) {
        const rec = await this.getDesiredRecord(doc.id);
        if (rec) out.push(rec);
      }
      return out;
    },
    async markJob(jobId: string, patch): Promise<void> {
      await ctx.db.collection('exportJobs').doc(jobId).set(patch, { merge: true });
    },
    async updateAttendanceExportStatus(attendanceId, exportStatus): Promise<void> {
      await ctx.db.collection('attendance').doc(attendanceId).set({ exportStatus }, { merge: true });
    },
  };
}

export function jobDocToWorkerState(id: string, d: Record<string, unknown>): WorkerJobState {
  return {
    jobId: id,
    destinationKey: String(d['destinationKey']),
    eventId: String(d['eventId']),
    sessionId: String(d['sessionId']),
    attendanceId: String(d['attendanceId']),
    localRowRef: String(d['localRowRef']),
    action: (d['action'] as 'upsert' | 'clear') ?? 'upsert',
    desiredRevision: Number(d['desiredRevision'] ?? 1),
    attempts: Number(d['attempts'] ?? 0),
    status: (d['status'] as WorkerJobState['status']) ?? 'pending',
    lastErrorCode: d['lastErrorCode'] ? String(d['lastErrorCode']) : null,
  };
}
