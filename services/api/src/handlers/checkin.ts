import {
  NOTICE_VERSION,
  OUTCOME_CODES,
  parsePresentationEnvelope,
  type AffiliationRecord,
  type AssignmentRecord,
  type AttendanceRecord,
  type DisclosableFieldId,
  type EventRecord,
  type GrantRecord,
  type InboxItemProjection,
  type OutcomeCode,
  type ProfileRecord,
  type ScannerOutcomeProjection,
  type SessionRecord,
} from '@kwik/contracts';
import {
  deriveMatchingPhrase,
  evaluateVisitTransition,
  resolveApprovedProjection,
  validateDisplayName,
} from '@kwik/domain';
import { randomTokenBase64Url, sha256Hex } from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  assertScanningNotPaused,
  enforceRateLimit,
  fingerprintPayload,
  generateLocalRowRef,
  makeResponse,
  requireClubRole,
  shortReceiptSuffix,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';

function checkAffiliation(event: EventRecord, affiliation?: AffiliationRecord | null) {
  const p = event.policy;
  if (!p.requireVerifiedAffiliation || (p.allowVisitors && affiliation?.isVisitor)) return;
  if (!affiliation?.verified || (p.requiredInstitutionKey && affiliation.institutionKey?.toLowerCase() !== p.requiredInstitutionKey.toLowerCase())) {
    throw new ApiError(403, OUTCOME_CODES.ACADEMIC_CLAIM_REQUIRED, 'A verified college claim is required. Visit the help desk.');
  }
}

// Avoid a storm of retries on the shared seat counter. Firestore still arbitrates
// concurrent writers from other API instances and all participant approvals.
const sessionWrites = new Map<string,Promise<void>>();
async function sequenceSession<T>(id:string, write:()=>Promise<T>): Promise<T> {
  const previous = sessionWrites.get(id) ?? Promise.resolve();
  const result = previous.then(write);
  const done = result.then(()=>{},()=>{});
  sessionWrites.set(id,done);
  try {return await result;}
  finally {if(sessionWrites.get(id)===done) sessionWrites.delete(id);}
}

interface SubmitScanInput {
  qrPayload: string;
  assignmentId: string;
  sessionId: string;
  gateId: string;
  action?: 'entry' | 'exit';
}

/**
 * Authoritative live scan handler (Section 10).
 * - Checks emergency kill-switch, rate limits, current shift revocation (B06),
 *   session/gate scope (B07), operationId idempotency + fingerprint mismatch detection.
 * - Executes reads before writes inside a Firestore transaction (R11).
 * - Never leaks contact details to volunteers!
 */
export async function handleSubmitScan(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  deviceId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await assertScanningNotPaused(ctx);
  await enforceRateLimit(ctx, `scan:${principal.uid}:${deviceId}`, 120, 60_000);

  const rawQr = String(payload['qrPayload'] ?? '').trim();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const requestedSessionId = String(payload['sessionId'] ?? '').trim();
  const requestedGateId = String(payload['gateId'] ?? '').trim();
  const action: 'entry' | 'exit' = payload['action'] === 'exit' ? 'exit' : 'entry';

  if (!opId || opId.length < 8) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'A valid operationId is required.');
  }
  const input: SubmitScanInput = {
    qrPayload: rawQr,
    assignmentId,
    sessionId: requestedSessionId,
    gateId: requestedGateId,
    action,
  };
  const reqFp = fingerprintPayload(principal.uid, 'submitScan', {
    ...input,
    // Hash raw QR in fingerprint so raw token is never persisted in attempts doc
    qrPayload: sha256Hex(rawQr),
  });

  // 1. Validate local envelope format before touching tokens
  const parsed = parsePresentationEnvelope(rawQr);
  if (!parsed.ok) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.INVALID_CODE,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'This code cannot be used here.',
      nextAction: 'Ask for a valid kwik pass or direct to the help desk.',
    });
  }

  // 2. Check idempotent prior operation record FIRST (even before checking token expiry)
  const attemptRef = ctx.db.collection('attempts').doc(opId);
  const existingAttempt = await attemptRef.get();
  if (existingAttempt.exists) {
    const prev = existingAttempt.data() as {
      actorUid: string;
      requestFingerprint: string;
      code: OutcomeCode;
      result: Record<string, unknown>;
      message: string;
      ok: boolean;
    };
    if (prev.actorUid !== principal.uid || prev.requestFingerprint !== reqFp) {
      throw new ApiError(
        409,
        OUTCOME_CODES.OPERATION_CONFLICT,
        'This operation ID was already used for a different scan.'
      );
    }
    return makeResponse({
      ok: prev.ok,
      code: prev.code,
      operationId: opId,
      serverTimeMs: nowMs,
      message: prev.message,
      data: { ...prev.result, replayed: true },
    });
  }

  // 3. Authorise the scanner's CURRENT shift & session/gate scope (B06, B07)
  const asgRef = ctx.db.collection('assignments').doc(assignmentId);
  const asgSnap = await asgRef.get();
  if (!asgSnap.exists) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Scanner assignment not found.');
  }
  const asgPre = asgSnap.data() as AssignmentRecord;
  if (asgPre.operatorUid !== principal.uid) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'This shift belongs to a different account.');
  }
  if (asgPre.status !== 'active') {
    throw new ApiError(403, OUTCOME_CODES.SHIFT_REVOKED, 'Scanner access has ended for this shift.');
  }
  if (!asgPre.sessionIds.includes(requestedSessionId)) {
    throw new ApiError(403, OUTCOME_CODES.WRONG_SESSION, 'Your assignment does not cover this session.');
  }
  if (asgPre.gateId !== requestedGateId) {
    throw new ApiError(403, OUTCOME_CODES.WRONG_GATE, 'Your assignment is bound to a different gate.');
  }

  const tokenHash = sha256Hex(parsed.handle);
  const isOfflineHandle = parsed.mode === 'offline';

  // Deterministic pre-allocated IDs so Firestore transaction retries remain safe!
  const preReqId = `req_${sha256Hex(`${opId}:req`).slice(0, 16)}`;
  const preSnapId = `snp_${sha256Hex(`${opId}:snp`).slice(0, 16)}`;
  const preJobId = `job_${sha256Hex(`${opId}:job`).slice(0, 16)}`;
  const preVisitId = `vis_${sha256Hex(`${opId}:vis`).slice(0, 16)}`;
  const preReceipt = shortReceiptSuffix();
  const preLocalRef = generateLocalRowRef();
  const prePhrase = deriveMatchingPhrase(sha256Hex(`${opId}:phrase`));

  const txResult = await sequenceSession(requestedSessionId,()=>ctx.db.runTransaction(async (tx) => {
    const nowMs=ctx.clock.nowMs();
    // --- READ PHASE (all reads before any writes!) ---
    const [aSnap, latestAsgSnap, evSnap, sesSnap, intSnap, dupCheckSnap, controls] = await Promise.all([
      tx.get(attemptRef),
      tx.get(asgRef),
      tx.get(ctx.db.collection('events').doc(asgPre.eventId)),
      tx.get(ctx.db.collection('sessions').doc(requestedSessionId)),
      tx.get(ctx.db.collection('integrations').doc(`${asgPre.clubId}_${asgPre.eventId}`)),
      tx.get(
        isOfflineHandle
          ? ctx.db.collection('offlinePermits').doc(tokenHash)
          : ctx.db.collection('presentations').doc(tokenHash)
      ),
      tx.get(ctx.db.collection('systemState').doc('controls')),
    ]);

    if (aSnap.exists) {
      const prev = aSnap.data() as {
        actorUid: string;
        requestFingerprint: string;
        code: OutcomeCode;
        result: Record<string, unknown>;
        message: string;
        ok: boolean;
      };
      if (prev.actorUid !== principal.uid || prev.requestFingerprint !== reqFp) {
        throw new ApiError(409, OUTCOME_CODES.OPERATION_CONFLICT, 'Operation ID conflict.');
      }
      return { ok: prev.ok, code: prev.code, message: prev.message, data: { ...prev.result, replayed: true } };
    }

    const asg = latestAsgSnap.data() as AssignmentRecord;
    if (!asg || asg.status !== 'active' || asg.operatorUid !== principal.uid || nowMs < asg.startsAtMs || nowMs >= asg.endsAtMs) {
      throw new ApiError(403, OUTCOME_CODES.SHIFT_REVOKED, 'Scanner access ended.');
    }

    if (!evSnap.exists || !sesSnap.exists) {
      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event or session not found.');
    }
    const ev = evSnap.data() as EventRecord;
    const ses = sesSnap.data() as SessionRecord;

    if (ev.lifecycle === 'cancelled' || ses.status === 'cancelled') {
      const out = { ok: false, code: OUTCOME_CODES.SESSION_CANCELLED, message: 'This session has been cancelled.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, false));
      return out;
    }

    if (asg.eventId !== ev.eventId || ses.eventId !== ev.eventId || asg.clubId !== ev.clubId ||
        !asg.sessionIds.includes(ses.sessionId) || asg.gateId !== requestedGateId || !ses.gates.some(g=>g.gateId===asg.gateId)) {
      throw new ApiError(403, OUTCOME_CODES.WRONG_SESSION, 'Check the shift, gate and session.');
    }
    if (controls.data()?.['scanningPaused']) {
      throw new ApiError(503, OUTCOME_CODES.SCANNING_PAUSED, 'Scanning paused.');
    }
    if (!dupCheckSnap.exists) {
      const out = { ok: false, code: OUTCOME_CODES.INVALID_CODE, message: 'This code cannot be used here.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    const tokenData = dupCheckSnap.data() as {
      subjectUid: string;
      status: string;
      eventId: string | null;
      sessionId: string | null;
      grantId: string | null;
      expiresAtMs?: number;
      graceUntilMs?: number;
      displayCloseAtMs?: number;
      settlementDeadlineMs?: number;
      decisionMode?: 'advance' | 'manual';
      profileRevision?: number;
      affiliationId?: string | null;
      policyVersion?: number;
      destinationRevision?: number;
    };

    // Wrong event / session check (B07) — preserves pass without consuming it!
    if (tokenData.eventId && tokenData.eventId !== ev.eventId) {
      const out = { ok: false, code: OUTCOME_CODES.WRONG_SESSION, message: 'This pass is for a different event.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }
    if (tokenData.sessionId && tokenData.sessionId !== ses.sessionId) {
      const out = { ok: false, code: OUTCOME_CODES.WRONG_SESSION, message: 'This pass is prepared for a different session.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    // Revoked / expired check (B04)
    const expLimit = isOfflineHandle
      ? (tokenData.settlementDeadlineMs ?? 0)
      : (tokenData.graceUntilMs ?? tokenData.expiresAtMs ?? 0);
    if (tokenData.status === 'revoked') {
      const out = { ok: false, code: OUTCOME_CODES.INVALID_CODE, message: 'This pass was cancelled by the student.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }
    if (nowMs >= expLimit) {
      const out = { ok: false, code: OUTCOME_CODES.EXPIRED, message: 'Ask for a fresh pass.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    const practice = dupCheckSnap.data()?.['purpose'] === 'practice';
    if (practice || parsed.mode === 'practice' || ev.rehearsal || asg.rehearsal) {
      if (!practice || parsed.mode !== 'practice') throw new ApiError(409, OUTCOME_CODES.INVALID_CODE, 'Practice and live passes cannot be mixed.');
      return {ok:true,code:OUTCOME_CODES.OK,message:'Practice only. No attendance recorded.',data:{rehearsal:true}};
    }
    if (ev.lifecycle !== 'live' || ses.status === 'closed' ||
        (action === 'entry' && (nowMs < ses.entryOpenAtMs || nowMs >= ses.entryCloseAtMs))) {
      throw new ApiError(409,OUTCOME_CODES.EXPIRED,'Session is outside the entry window.');
    }
    if (action === 'exit' && !ses.exitTracking) throw new ApiError(409, OUTCOME_CODES.INVALID_POLICY, 'Exit tracking is disabled.');
    const subjectUid = tokenData.subjectUid;
    const attRef = ctx.db.collection('attendance').doc(`${ses.sessionId}_${subjectUid}`);
    const ptrRef = ctx.db.collection('requestPointers').doc(`${ses.sessionId}_${subjectUid}`);
    const profRef = ctx.db.collection('profiles').doc(subjectUid);
    const lockRef = ses.exclusiveGroup
      ? ctx.db.collection('scheduleLocks').doc(`${ses.exclusiveGroup}_${subjectUid}`)
      : null;

    const [attSnap, ptrSnap, profSnap, grantSnap, lockSnap] = await Promise.all([
      tx.get(attRef),
      tx.get(ptrRef),
      tx.get(profRef),
      tokenData.grantId ? tx.get(ctx.db.collection('grants').doc(tokenData.grantId)) : Promise.resolve(null),
      lockRef ? tx.get(lockRef) : Promise.resolve(null),
    ]);

    const existingAtt = attSnap.exists ? (attSnap.data() as AttendanceRecord) : null;
    const grant = grantSnap?.exists ? (grantSnap.data() as GrantRecord) : null;
    const affIdToRead = grant?.affiliationId ?? tokenData.affiliationId ?? (profSnap.data()?.['defaultAffiliationId'] as string | null) ?? null;
    const affSnap = affIdToRead
      ? await tx.get(profRef.collection('affiliations').doc(affIdToRead))
      : null;
    const ptrData = ptrSnap.exists ? (ptrSnap.data() as { requestId: string; status: string; deadlineAtMs: number }) : null;
    const activeReqSnap =
      ptrData && ptrData.status === 'pending' && ptrData.deadlineAtMs > nowMs
        ? await tx.get(ctx.db.collection('requests').doc(ptrData.requestId))
        : null;

    // 4. Registration requirement check
    let regClaimedSnap: FirebaseFirestore.QuerySnapshot | null = null;
    if (ses.requireRegistration && !existingAtt && action === 'entry') {
      regClaimedSnap = await tx.get(
        ctx.db
          .collection('registrations')
          .where('eventId', '==', ev.eventId)
          .where('claimedByUid', '==', subjectUid)
      );
    }

    const reserved = ev.policy.waitlistEnabled && !existingAtt && (await tx.get(ctx.db.collection('registrations').doc(attRef.id))).get('reservedSeat')===true;
    // 5. Handle EXIT action (B12)
    if (action === 'exit') {
      if (!existingAtt) {
        const out = { ok: false, code: OUTCOME_CODES.EXIT_WITHOUT_ENTRY, message: 'No entry recorded for this session. Direct to lead review.', data: {} };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }
      const tr = evaluateVisitTransition({
        currentState: existingAtt.visitState,
        action: 'exit',
        reEntryRule: ses.reEntryRule,
        completedReEntries: 0,
        maxReEntries: ses.maxReEntries,
        seatsFreedOnExit: ses.seatsFreedOnExit,
      });
      if (!tr.allowed) {
        const out = {
          ok: true,
          code: OUTCOME_CODES.ALREADY_EXITED,
          message: 'Already exited. No second seat release occurred.',
          data: { receiptSuffix: existingAtt.receiptSuffix, sessionName: ses.name },
        };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }
      tx.update(attRef, { visitState: 'outside' });
      const nextSeats = tr.releasesSeat && ses.remainingSeats != null ? ses.remainingSeats + 1 : ses.remainingSeats;
      tx.update(ctx.db.collection('sessions').doc(ses.sessionId), {
        remainingSeats: nextSeats,
        occupancyCount: Math.max(0, (ses.occupancyCount ?? 1) - 1),
      });
      tx.set(ctx.db.collection('visits').doc(preVisitId), {
        visitId: preVisitId,
        attendanceId: attRef.id,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        subjectUid,
        entryAtMs: existingAtt.acceptedAtMs,
        exitAtMs: nowMs,
        durationSeconds: Math.max(0, Math.floor((nowMs - existingAtt.acceptedAtMs) / 1000)),
        incompleteExit: false,
        exitOpId: opId,
        shiftId: asg.assignmentId,
      });
      const out = {
        ok: true,
        code: OUTCOME_CODES.EXITED,
        message: 'Exit recorded.',
        data: { receiptSuffix: existingAtt.receiptSuffix, sessionName: ses.name, visitState: 'outside' },
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    // 6. Existing canonical attendance => duplicate or re-entry (B08, B12)
    if (existingAtt) {
      if (existingAtt.visitState === 'outside') {
        const visitsCountSnap = await tx.get(
          ctx.db.collection('visits').where('attendanceId', '==', existingAtt.attendanceId)
        );
        const reEntries = Math.max(0, visitsCountSnap.size);
        const tr = evaluateVisitTransition({
          currentState: existingAtt.visitState,
          action: 'entry',
          reEntryRule: ses.reEntryRule,
          completedReEntries: reEntries,
          maxReEntries: ses.maxReEntries,
          seatsFreedOnExit: ses.seatsFreedOnExit,
        });
        if (tr.allowed) {
          if (tr.consumesSeat && ses.remainingSeats != null && ses.remainingSeats <= 0) {
            const out = { ok: false, code: OUTCOME_CODES.SESSION_FULL, message: 'Session full, see lead.', data: {} };
            tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
            return out;
          }
          tx.update(attRef, { visitState: 'inside' });
          tx.update(ctx.db.collection('sessions').doc(ses.sessionId), {
            remainingSeats: tr.consumesSeat && ses.remainingSeats != null ? ses.remainingSeats - 1 : ses.remainingSeats,
            occupancyCount: (ses.occupancyCount ?? 0) + 1,
          });
          tx.set(ctx.db.collection('visits').doc(preVisitId), {
            visitId: preVisitId,
            attendanceId: existingAtt.attendanceId,
            eventId: ev.eventId,
            sessionId: ses.sessionId,
            subjectUid,
            entryAtMs: nowMs,
            exitAtMs: null,
            durationSeconds: null,
            incompleteExit: true,
            entryOpId: opId,
            shiftId: asg.assignmentId,
          });
          const out = {
            ok: true,
            code: OUTCOME_CODES.RE_ENTERED,
            message: 'Re-entry recorded under the same attendance.',
            data: { receiptSuffix: existingAtt.receiptSuffix, sessionName: ses.name, visitState: 'inside' },
          };
          tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
          return out;
        }
        const out = {
          ok: false,
          code: OUTCOME_CODES.REENTRY_NOT_ALLOWED,
          message: 'Re-entry is not permitted for this session. Direct to lead.',
          data: { receiptSuffix: existingAtt.receiptSuffix },
        };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }

      const out = {
        ok: true,
        code: OUTCOME_CODES.ALREADY_CHECKED_IN,
        message: 'Already checked in.',
        data: {
          receiptSuffix: existingAtt.receiptSuffix,
          earlierAcceptedAtMs: existingAtt.acceptedAtMs,
          sessionName: ses.name,
        },
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      tx.set(ctx.db.collection('scannerProjections').doc(principal.uid).collection('items').doc(opId), {
        operationId: opId,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        gateId: asg.gateId,
        matchingPhrase: prePhrase,
        sessionName: ses.name,
        code: OUTCOME_CODES.ALREADY_CHECKED_IN,
        status: 'resolved',
        receiptSuffix: existingAtt.receiptSuffix,
        earlierAcceptedAtMs: existingAtt.acceptedAtMs,
        earlierGateLabel: null,
        updatedAtMs: nowMs,
      } satisfies ScannerOutcomeProjection);
      return out;
    }

    // 7. Enforce consumed presentation protection for non-duplicate reuse
    if (tokenData.status === 'consumed' && !activeReqSnap?.exists) {
      const out = { ok: false, code: OUTCOME_CODES.EXPIRED, message: 'This pass was already used. Ask for a fresh pass.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    checkAffiliation(ev, affSnap?.data() as AffiliationRecord | undefined);
    // 8. Enforce registration claim when required
    if (ses.requireRegistration && !regClaimedSnap?.docs.some(doc=>doc.get('status')==='claimed' && (!doc.get('sessionId') || doc.get('sessionId')===ses.sessionId))) {
      const out = {
        ok: false,
        code: OUTCOME_CODES.REGISTRATION_REQUIRED,
        message: 'Registration could not be verified. Direct attendee to the help desk.',
        data: {},
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    // 9. Enforce schedule exclusivity lock (concurrent tracks!)
    if (lockRef && lockSnap?.exists && lockSnap.data()?.['sessionId'] !== ses.sessionId) {
      const out = {
        ok: false,
        code: OUTCOME_CODES.SCHEDULE_CONFLICT,
        message: 'Attendee is already checked into an overlapping exclusive session.',
        data: {},
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    // 10. Check capacity BEFORE awarding seat or creating disclosure
    if (!reserved && ses.capacityMode !== 'open' && ses.remainingSeats != null && ses.remainingSeats <= 0) {
      const out = { ok: false, code: OUTCOME_CODES.SESSION_FULL, message: 'Session full, see lead.', data: {} };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      return out;
    }

    // 11. Advance grant path (prepared pass, matches policy + destination + profile!)
    const canTryAdvance = grant != null && grant.grantType === 'advance' && grant.status === 'active' && grant.expiresAtMs > nowMs;
    if (canTryAdvance && grant) {
      const profile = profSnap.data() as ProfileRecord;
      const affiliation = affSnap?.exists ? (affSnap.data() as AffiliationRecord) : null;

      // A08: Check policy version and destination revision!
      if (grant.policyVersion !== ev.activePolicyVersion || grant.destinationRevision !== ev.destinationRevision) {
        tx.update(ctx.db.collection('grants').doc(grant.grantId), { status: 'stale' });
        const out = {
          ok: false,
          code: OUTCOME_CODES.POLICY_CHANGED,
          message: 'Event sharing details changed. Ask the attendee to review the new request on their phone.',
          data: {},
        };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }

      // A02: Check profileRevision hasn't shifted since preparation!
      if (grant.profileRevision !== profile.profileRevision) {
        tx.update(ctx.db.collection('grants').doc(grant.grantId), { status: 'stale' });
        const out = {
          ok: false,
          code: OUTCOME_CODES.PROFILE_STALE,
          message: 'Attendee updated their profile after preparing. Fresh review required.',
          data: {},
        };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }

      const proj = resolveApprovedProjection({
        policyRequired: ev.policy.requiredFields,
        policyOptional: ev.policy.optionalFields,
        selectedFieldIds: grant.approvedFields,
        profile,
        affiliation,
      });

      if (!proj.ok) {
        const out = {
          ok: false,
          code: OUTCOME_CODES.NEEDS_ATTENDEE_ACTION,
          message: 'Attendee needs to complete or review required details on their phone.',
          data: {},
        };
        tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
        return out;
      }

      // Atomic commit of attendance, snapshot, seat, lock, grant, receipt, and export job!
      const destinationKey = `${ev.clubId}_${ev.eventId}`;
      const hasSheetDestination =
        intSnap.exists && (intSnap.data()?.['provider'] === 'google_sheets' || intSnap.data()?.['provider'] === 'local_test_sink');
      const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;

      const attDoc: AttendanceRecord = {
        attendanceId: attRef.id,
        eventId: ev.eventId,
        eventTitle: ev.title,
        sessionId: ses.sessionId,
        sessionName: ses.name,
        clubId: ev.clubId,
        clubName: ev.clubName,
        subjectUid,
        subjectKind: 'account',
        receiptSuffix: preReceipt,
        acceptedAtMs: nowMs,
        claimedCapturedAtMs: null,
        timezone: ev.timezone,
        evidenceType: isOfflineHandle ? 'offline_advance' : 'online_advance',
        evidenceQuality: 'authoritative',
        visitState: 'inside',
        currentRevision: 1,
        lifecycle: 'confirmed',
        snapshotId: preSnapId,
        destinationRevision: ev.destinationRevision,
        policyVersion: ev.activePolicyVersion,
        localRowRef: preLocalRef,
        exportStatus: hasSheetDestination ? 'pending' : 'local_only',
        isRehearsal: ev.rehearsal,
        approvedFields: proj.approvedFields,
        retentionUntilMs,
      };

      tx.set(attRef, attDoc);
      tx.set(ctx.db.collection('snapshots').doc(preSnapId), {
        snapshotId: preSnapId,
        subjectUid,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        clubId: ev.clubId,
        attendanceId: attRef.id,
        approvedFields: proj.approvedFields,
        values: proj.values,
        affiliationSummary: affiliation ? `${affiliation.institutionName}${affiliation.branch ? ` — ${affiliation.branch}` : ''}` : null,
        profileRevision: profile.profileRevision,
        policyVersion: ev.activePolicyVersion,
        noticeVersion: NOTICE_VERSION,
        revision: 1,
        retentionUntilMs,
        redacted: false,
        redactedAtMs: null,
      });
      tx.update(ctx.db.collection('grants').doc(grant.grantId), { status: 'consumed', snapshotRef: preSnapId });
      tx.update(dupCheckSnap.ref, { status: 'consumed', consumedAtMs: nowMs, consumedByOpId: opId });
      // Avoid hot-document write contention on open workshops without exit tracking!
      if (ses.capacityMode !== 'open' || ses.exitTracking) {
        tx.update(ctx.db.collection('sessions').doc(ses.sessionId), {
          remainingSeats: ses.remainingSeats != null ? ses.remainingSeats - (reserved?0:1) : null,
          occupancyCount: (ses.occupancyCount ?? 0) + 1,
          confirmedCount: (ses.confirmedCount ?? 0) + 1,
        });
      }
      if (lockRef) {
        tx.set(lockRef, { exclusiveGroup: ses.exclusiveGroup, subjectUid, sessionId: ses.sessionId, attendanceId: attRef.id, lockedAtMs: nowMs });
      }
      if (ses.exitTracking) {
        tx.set(ctx.db.collection('visits').doc(preVisitId), {
          visitId: preVisitId,
          attendanceId: attRef.id,
          eventId: ev.eventId,
          sessionId: ses.sessionId,
          subjectUid,
          entryAtMs: nowMs,
          exitAtMs: null,
          durationSeconds: null,
          incompleteExit: true,
          entryOpId: opId,
          shiftId: asg.assignmentId,
        });
      }
      if (hasSheetDestination) {
        tx.set(ctx.db.collection('exportJobs').doc(preJobId), {
          jobId: preJobId,
          destinationKey,
          eventId: ev.eventId,
          sessionId: ses.sessionId,
          clubId: ev.clubId,
          attendanceId: attRef.id,
          localRowRef: preLocalRef,
          destinationRevision: ev.destinationRevision,
          action: 'upsert',
          desiredRevision: 1,
          status: 'pending',
          attempts: 0,
          nextAttemptAtMs: nowMs,
          leaseOwner: null,
          leaseExpiresAtMs: null,
          lastErrorCode: null,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
      }

      // Scanner sees ZERO student PII (email/phone/roll/bio strictly excluded)!
      const out = {
        ok: true,
        code: OUTCOME_CODES.CHECKED_IN,
        message: 'Checked in.',
        data: { receiptSuffix: preReceipt, sessionName: ses.name, acceptedAtMs: nowMs, attendanceId: attRef.id },
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      tx.set(ctx.db.collection('scannerProjections').doc(principal.uid).collection('items').doc(opId), {
        operationId: opId,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        gateId: asg.gateId,
        matchingPhrase: prePhrase,
        sessionName: ses.name,
        code: OUTCOME_CODES.CHECKED_IN,
        status: 'resolved',
        receiptSuffix: preReceipt,
        earlierAcceptedAtMs: null,
        earlierGateLabel: null,
        updatedAtMs: nowMs,
      } satisfies ScannerOutcomeProjection);
      return out;
    }

    // 12. Manual review path — B01: join existing active request pointer if another volunteer scanned simultaneously!
    if (activeReqSnap?.exists) {
      const existingReq = activeReqSnap.data() as {
        requestId: string;
        matchingPhrase: string;
        deadlineAtMs: number;
        observerAssignmentIds: string[];
        observerOperatorUids: string[];
        observerOpIds: Record<string, string>;
      };
      const obsAsg = Array.from(new Set([...(existingReq.observerAssignmentIds ?? []), asg.assignmentId]));
      const obsUids = Array.from(new Set([...(existingReq.observerOperatorUids ?? []), principal.uid]));
      const obsOpIds = { ...(existingReq.observerOpIds ?? {}), [principal.uid]: opId };
      tx.update(activeReqSnap.ref, {
        observerAssignmentIds: obsAsg,
        observerOperatorUids: obsUids,
        observerOpIds: obsOpIds,
      });
      const out = {
        ok: true,
        code: OUTCOME_CODES.WAIT_FOR_APPROVAL,
        message: 'Waiting for approval (joined active review).',
        data: {
          requestId: existingReq.requestId,
          matchingPhrase: existingReq.matchingPhrase,
          deadlineAtMs: existingReq.deadlineAtMs,
          sessionName: ses.name,
          joinedExisting: true,
        },
      };
      tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
      tx.set(ctx.db.collection('scannerProjections').doc(principal.uid).collection('items').doc(opId), {
        operationId: opId,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        gateId: asg.gateId,
        matchingPhrase: existingReq.matchingPhrase,
        sessionName: ses.name,
        code: OUTCOME_CODES.WAIT_FOR_APPROVAL,
        status: 'pending',
        receiptSuffix: null,
        earlierAcceptedAtMs: null,
        earlierGateLabel: null,
        updatedAtMs: nowMs,
      } satisfies ScannerOutcomeProjection);
      return out;
    }

    // Create fresh manual decision request & guarded pointer
    const deadlineAtMs = nowMs + (ev.policy.manualDecisionWindowSeconds || 120) * 1000;
    const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;
    const profileRevNow = Number(profSnap.data()?.['profileRevision'] ?? 1);

    tx.set(ctx.db.collection('requests').doc(preReqId), {
      requestId: preReqId,
      subjectUid,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      clubName: ev.clubName,
      eventTitle: ev.title,
      sessionName: ses.name,
      gateLabel: asg.gateLabel,
      campus: ev.campus,
      verificationStatus: ev.verificationStatus,
      previewRevision: 1,
      requiredFields: ev.policy.requiredFields,
      optionalFields: ev.policy.optionalFields,
      fieldPurposes: ev.policy.fieldPurposes,
      destinationType: ev.policy.destinationType,
      retentionUntilMs,
      status: 'pending',
      deadlineAtMs,
      profileRevision: profileRevNow,
      policyVersion: ev.activePolicyVersion,
      destinationRevision: ev.destinationRevision,
      observerAssignmentIds: [asg.assignmentId],
      observerOperatorUids: [principal.uid],
      observerOpIds: { [principal.uid]: opId },
      winningOperationId: opId,
      matchingPhrase: prePhrase,
      receiptSuffix: null,
      createdAtMs: nowMs,
      decidedAtMs: null,
    });
    tx.set(ptrRef, { requestId: preReqId, status: 'pending', deadlineAtMs });

    const inboxItem: InboxItemProjection = {
      requestId: preReqId,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      clubName: ev.clubName,
      eventTitle: ev.title,
      sessionName: ses.name,
      gateLabel: asg.gateLabel,
      campus: ev.campus,
      verificationStatus: ev.verificationStatus,
      previewRevision: 1,
      requiredFields: ev.policy.requiredFields,
      optionalFields: ev.policy.optionalFields,
      fieldPurposes: ev.policy.fieldPurposes,
      destinationType: ev.policy.destinationType,
      retentionUntilMs,
      status: 'pending',
      deadlineAtMs,
      matchingPhrase: prePhrase,
      receiptSuffix: null,
      createdAtMs: nowMs,
      decidedAtMs: null,
    };
    tx.set(ctx.db.collection('inboxProjections').doc(subjectUid).collection('items').doc(preReqId), inboxItem);
    tx.update(dupCheckSnap.ref, { status: 'consumed', consumedAtMs: nowMs, consumedByOpId: opId });

    const out = {
      ok: true,
      code: OUTCOME_CODES.WAIT_FOR_APPROVAL,
      message: 'Waiting for approval.',
      data: {
        requestId: preReqId,
        matchingPhrase: prePhrase,
        deadlineAtMs,
        sessionName: ses.name,
        joinedExisting: false,
      },
    };
    tx.set(attemptRef, buildAttemptDoc(opId, principal.uid, deviceId, asg, reqFp, out, nowMs, isOfflineHandle));
    tx.set(ctx.db.collection('scannerProjections').doc(principal.uid).collection('items').doc(opId), {
      operationId: opId,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      gateId: asg.gateId,
      matchingPhrase: prePhrase,
      sessionName: ses.name,
      code: OUTCOME_CODES.WAIT_FOR_APPROVAL,
      status: 'pending',
      receiptSuffix: null,
      earlierAcceptedAtMs: null,
      earlierGateLabel: null,
      updatedAtMs: nowMs,
    } satisfies ScannerOutcomeProjection);
    return out;
  }, { maxAttempts: 25 }));

  return makeResponse({
    ok: txResult.ok,
    code: txResult.code,
    operationId: opId,
    serverTimeMs: nowMs,
    message: txResult.message,
    data: txResult.data,
  });
}

function buildAttemptDoc(
  operationId: string,
  actorUid: string,
  deviceId: string,
  asg: AssignmentRecord,
  requestFingerprint: string,
  out: { ok: boolean; code: OutcomeCode; message: string; data: Record<string, unknown> },
  nowMs: number,
  isOffline: boolean
) {
  return {
    operationId,
    actorUid,
    deviceId,
    assignmentId: asg.assignmentId,
    eventId: asg.eventId,
    sessionId: asg.sessionIds[0] ?? '',
    gateId: asg.gateId,
    requestFingerprint,
    ok: out.ok,
    code: out.code,
    message: out.message,
    result: out.data,
    receivedAtMs: nowMs,
    isOffline,
    evidenceQuality: isOffline ? 'provisional' : 'authoritative',
  };
}

/**
 * Authorised operation lookup for lost responses (Section 10, C02).
 */
export async function handleGetAttempt(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  operationId: string,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  const snap = await ctx.db.collection('attempts').doc(operationId).get();
  if (!snap.exists) {
    throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'No record found for that operation yet.');
  }
  const data = snap.data() as {
    actorUid: string;
    ok: boolean;
    code: OutcomeCode;
    message: string;
    result: Record<string, unknown>;
    receivedAtMs: number;
  };
  if (data.actorUid !== principal.uid) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'You cannot inspect another operator’s attempt.');
  }
  return makeResponse({
    ok: data.ok,
    code: data.code,
    operationId: opId,
    serverTimeMs: nowMs,
    message: data.message,
    data: { ...data.result, originalOperationId: operationId, receivedAtMs: data.receivedAtMs },
  });
}

/**
 * Student manual approval or decline decision (S07, B02, B03, B04, B06, B09, A04, A06, A07).
 * - First committed terminal decision wins (B02).
 * - Rechecks profileVersion, policyVersion, destinationRevision, remainingSeats (B09), and shift revocation (B06)!
 */
export async function handleDecideRequest(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const requestId = String(payload['requestId'] ?? '').trim();
  const decision = payload['decision'] === 'decline' ? 'decline' : 'approve';
  const selectedFields = Array.isArray(payload['selectedFields'])
    ? (payload['selectedFields'].map(String) as DisclosableFieldId[])
    : [];
  const previewRevision = Number(payload['previewRevision'] ?? 1);
  const affiliationId = typeof payload['affiliationId'] === 'string' ? payload['affiliationId'] : null;

  const reqRef = ctx.db.collection('requests').doc(requestId);
  const preSnap = await reqRef.get();
  if (!preSnap.exists) {
    throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Check-in request not found.');
  }
  const preReq = preSnap.data() as { subjectUid: string };
  // A09: Strict identity boundary — another user on the same phone CANNOT read or decide!
  if (preReq.subjectUid !== principal.uid) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'This request belongs to a different account.');
  }

  const preReceipt = shortReceiptSuffix();
  const preSnapId = `snp_${sha256Hex(`${requestId}:snp`).slice(0, 16)}`;
  const preJobId = `job_${sha256Hex(`${requestId}:job`).slice(0, 16)}`;
  const preLocalRef = generateLocalRowRef();

  const out = await ctx.db.runTransaction(async (tx) => {
    const rSnap = await tx.get(reqRef);
    const req = rSnap.data() as {
      requestId: string;
      subjectUid: string;
      eventId: string;
      sessionId: string;
      clubId: string;
      clubName: string;
      eventTitle: string;
      sessionName: string;
      gateLabel: string;
      previewRevision: number;
      requiredFields: DisclosableFieldId[];
      optionalFields: DisclosableFieldId[];
      status: string;
      deadlineAtMs: number;
      profileRevision: number;
      policyVersion: number;
      destinationRevision: number;
      observerAssignmentIds: string[];
      observerOperatorUids: string[];
      observerOpIds: Record<string, string>;
      matchingPhrase: string;
      receiptSuffix: string | null;
      attendanceId?: string | null;
    };

    const ptrRef = ctx.db.collection('requestPointers').doc(`${req.sessionId}_${req.subjectUid}`);
    const inboxRef = ctx.db.collection('inboxProjections').doc(req.subjectUid).collection('items').doc(requestId);

    // B02: If already resolved by another phone, return the canonical committed decision!
    if (req.status !== 'pending') {
      return {
        ok: req.status === 'approved',
        code:
          req.status === 'approved'
            ? OUTCOME_CODES.CHECKED_IN
            : req.status === 'declined'
              ? OUTCOME_CODES.DECLINED
              : req.status === 'capacity_full'
                ? OUTCOME_CODES.SESSION_FULL
                : OUTCOME_CODES.EXPIRED,
        message: `Already resolved as ${req.status}.`,
        data: {
          status: req.status,
          receiptSuffix: req.receiptSuffix,
          attendanceId: req.attendanceId ?? null,
          alreadyResolved: true,
        },
      };
    }

    const [evSnap, sesSnap, profSnap, intSnap, attSnap] = await Promise.all([
      tx.get(ctx.db.collection('events').doc(req.eventId)),
      tx.get(ctx.db.collection('sessions').doc(req.sessionId)),
      tx.get(ctx.db.collection('profiles').doc(req.subjectUid)),
      tx.get(ctx.db.collection('integrations').doc(`${req.clubId}_${req.eventId}`)),
      tx.get(ctx.db.collection('attendance').doc(`${req.sessionId}_${req.subjectUid}`)),
    ]);

    // Check deadline (B04: independent of rotating pass expiry!)
    if (nowMs >= req.deadlineAtMs) {
      tx.update(reqRef, { status: 'expired', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'expired' });
      tx.update(inboxRef, { status: 'expired', decidedAtMs: nowMs });
      notifyObservers(tx, ctx, req, OUTCOME_CODES.EXPIRED, null, nowMs);
      return { ok: false, code: OUTCOME_CODES.EXPIRED, message: 'This request expired. Ask the gate to scan again.', data: { status: 'expired' } };
    }

    // Handle explicit DECLINE — zero disclosure, zero attendance, zero export job!
    if (decision === 'decline') {
      tx.update(reqRef, { status: 'declined', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'declined' });
      tx.update(inboxRef, { status: 'declined', decidedAtMs: nowMs });
      notifyObservers(tx, ctx, req, OUTCOME_CODES.DECLINED, null, nowMs);
      return {
        ok: true,
        code: OUTCOME_CODES.DECLINED,
        message: 'Declined. No personal details were shared and no attendance was created.',
        data: { status: 'declined' },
      };
    }

    // B06: Verify at least one observer scanner assignment is still active (revoked scanner cannot complete!)
    let hasActiveShift = false;
    for (const aId of req.observerAssignmentIds ?? []) {
      const aSnap = await tx.get(ctx.db.collection('assignments').doc(aId));
      if (aSnap.exists && aSnap.data()?.['status'] === 'active') {
        hasActiveShift = true;
        break;
      }
    }
    if (!hasActiveShift) {
      tx.update(reqRef, { status: 'revoked', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'revoked' });
      tx.update(inboxRef, { status: 'revoked', decidedAtMs: nowMs });
      return {
        ok: false,
        code: OUTCOME_CODES.SHIFT_REVOKED,
        message: 'The scanner shift that initiated this request is no longer active. Ask another active lane or the desk.',
        data: { status: 'revoked' },
      };
    }

    const ev = evSnap.data() as EventRecord;
    const ses = sesSnap.data() as SessionRecord;
    if (ev.lifecycle === 'cancelled' || ses.status === 'cancelled') {
      tx.update(reqRef, { status: 'cancelled', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'cancelled' });
      tx.update(inboxRef, { status: 'cancelled', decidedAtMs: nowMs });
      return { ok: false, code: OUTCOME_CODES.SESSION_CANCELLED, message: 'This session was cancelled.', data: { status: 'cancelled' } };
    }

    if (req.previewRevision !== previewRevision || req.policyVersion !== ev.activePolicyVersion || req.destinationRevision !== ev.destinationRevision) {
      tx.update(inboxRef, { policyChangedSinceCreate: true });
      throw new ApiError(409, OUTCOME_CODES.POLICY_CHANGED, 'Event policy changed while reviewing. Refresh and review the updated details.');
    }

    if (attSnap.exists) {
      const existing = attSnap.data() as AttendanceRecord;
      tx.update(reqRef, { status: 'approved', receiptSuffix: existing.receiptSuffix, attendanceId: existing.attendanceId, decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'approved' });
      tx.update(inboxRef, { status: 'approved', receiptSuffix: existing.receiptSuffix, decidedAtMs: nowMs });
      notifyObservers(tx, ctx, req, OUTCOME_CODES.ALREADY_CHECKED_IN, existing.receiptSuffix, nowMs);
      return {
        ok: true,
        code: OUTCOME_CODES.ALREADY_CHECKED_IN,
        message: 'Already checked in.',
        data: { status: 'approved', receiptSuffix: existing.receiptSuffix },
      };
    }

    const reserved = ev.policy.waitlistEnabled && (await tx.get(ctx.db.collection('registrations').doc(attSnap.id))).get('reservedSeat')===true;
    // B09: Seat disappeared during review!
    if (!reserved && ses.capacityMode !== 'open' && ses.remainingSeats != null && ses.remainingSeats <= 0) {
      tx.update(reqRef, { status: 'capacity_full', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'capacity_full' });
      tx.update(inboxRef, { status: 'capacity_full', decidedAtMs: nowMs });
      notifyObservers(tx, ctx, req, OUTCOME_CODES.SESSION_FULL, null, nowMs);
      return {
        ok: false,
        code: OUTCOME_CODES.SESSION_FULL,
        message: 'The last seat was taken while you were reviewing. No details were shared.',
        data: { status: 'capacity_full' },
      };
    }

    const profile = profSnap.data() as ProfileRecord;
    if (req.profileRevision !== profile.profileRevision) {
      throw new ApiError(409, OUTCOME_CODES.PROFILE_STALE, 'Profile changed. Request a fresh scan before sharing.');
    }
    const effAffId = affiliationId ?? profile.defaultAffiliationId;
    const affSnap = effAffId ? await tx.get(ctx.db.collection('profiles').doc(req.subjectUid).collection('affiliations').doc(effAffId)) : null;
    const affiliation = affSnap?.exists ? (affSnap.data() as AffiliationRecord) : null;

    checkAffiliation(ev, affiliation);
    // A04, A06, A07: Strict projection on server!
    const proj = resolveApprovedProjection({
      policyRequired: ev.policy.requiredFields,
      policyOptional: ev.policy.optionalFields,
      selectedFieldIds: selectedFields,
      profile,
      affiliation,
    });
    if (proj.rejectedUnrequested.length > 0) {
      throw new ApiError(400, OUTCOME_CODES.UNREQUESTED_FIELD, `Unrequested field(s) rejected: ${proj.rejectedUnrequested.join(', ')}.`);
    }
    if (proj.missingRequired.length > 0) {
      return {
        ok: false,
        code: OUTCOME_CODES.REQUIRED_FIELD_MISSING,
        message: `Required field(s) missing or deselected: ${proj.missingRequired.join(', ')}.`,
        data: { missingRequired: proj.missingRequired },
      };
    }

    const lockRef = ses.exclusiveGroup ? ctx.db.collection('scheduleLocks').doc(`${ses.exclusiveGroup}_${req.subjectUid}`) : null;
    const lockSnap = lockRef ? await tx.get(lockRef) : null;
    if (lockRef && lockSnap?.exists && lockSnap.data()?.['sessionId'] !== ses.sessionId) {
      tx.update(reqRef, { status: 'cancelled', decidedAtMs: nowMs });
      tx.update(ptrRef, { status: 'cancelled' });
      notifyObservers(tx, ctx, req, OUTCOME_CODES.SCHEDULE_CONFLICT, null, nowMs);
      return { ok: false, code: OUTCOME_CODES.SCHEDULE_CONFLICT, message: 'Already checked into an overlapping exclusive session.', data: {} };
    }

    const destinationKey = `${ev.clubId}_${ev.eventId}`;
    const hasSheetDestination =
      intSnap.exists && (intSnap.data()?.['provider'] === 'google_sheets' || intSnap.data()?.['provider'] === 'local_test_sink');
    const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;

    const attDoc: AttendanceRecord = {
      attendanceId: attSnap.ref.id,
      eventId: ev.eventId,
      eventTitle: ev.title,
      sessionId: ses.sessionId,
      sessionName: ses.name,
      clubId: ev.clubId,
      clubName: ev.clubName,
      subjectUid: req.subjectUid,
      subjectKind: 'account',
      receiptSuffix: preReceipt,
      acceptedAtMs: nowMs,
      claimedCapturedAtMs: null,
      timezone: ev.timezone,
      evidenceType: 'online_manual',
      evidenceQuality: 'authoritative',
      visitState: 'inside',
      currentRevision: 1,
      lifecycle: 'confirmed',
      snapshotId: preSnapId,
      destinationRevision: ev.destinationRevision,
      policyVersion: ev.activePolicyVersion,
      localRowRef: preLocalRef,
      exportStatus: hasSheetDestination ? 'pending' : 'local_only',
      isRehearsal: ev.rehearsal,
      approvedFields: proj.approvedFields,
      retentionUntilMs,
    };

    tx.set(attSnap.ref, attDoc);
    tx.set(ctx.db.collection('snapshots').doc(preSnapId), {
      snapshotId: preSnapId,
      subjectUid: req.subjectUid,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      attendanceId: attSnap.ref.id,
      approvedFields: proj.approvedFields,
      values: proj.values,
      affiliationSummary: affiliation ? `${affiliation.institutionName}${affiliation.branch ? ` — ${affiliation.branch}` : ''}` : null,
      profileRevision: profile.profileRevision,
      policyVersion: ev.activePolicyVersion,
      noticeVersion: NOTICE_VERSION,
      revision: 1,
      retentionUntilMs,
      redacted: false,
      redactedAtMs: null,
    });
    if (ses.capacityMode !== 'open' || ses.exitTracking) {
      tx.update(ctx.db.collection('sessions').doc(ses.sessionId), {
        remainingSeats: ses.remainingSeats != null ? ses.remainingSeats - (reserved?0:1) : null,
        occupancyCount: (ses.occupancyCount ?? 0) + 1,
        confirmedCount: (ses.confirmedCount ?? 0) + 1,
      });
    }
    if (lockRef) {
      tx.set(lockRef, { exclusiveGroup: ses.exclusiveGroup, subjectUid: req.subjectUid, sessionId: ses.sessionId, attendanceId: attSnap.ref.id, lockedAtMs: nowMs });
    }
    if (hasSheetDestination) {
      tx.set(ctx.db.collection('exportJobs').doc(preJobId), {
        jobId: preJobId,
        destinationKey,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        clubId: ev.clubId,
        attendanceId: attSnap.ref.id,
        localRowRef: preLocalRef,
        destinationRevision: ev.destinationRevision,
        action: 'upsert',
        desiredRevision: 1,
        status: 'pending',
        attempts: 0,
        nextAttemptAtMs: nowMs,
        leaseOwner: null,
        leaseExpiresAtMs: null,
        lastErrorCode: null,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    }

    tx.update(reqRef, { status: 'approved', receiptSuffix: preReceipt, attendanceId: attSnap.ref.id, decidedAtMs: nowMs });
    tx.update(ptrRef, { status: 'approved' });
    tx.update(inboxRef, { status: 'approved', receiptSuffix: preReceipt, decidedAtMs: nowMs });
    notifyObservers(tx, ctx, req, OUTCOME_CODES.CHECKED_IN, preReceipt, nowMs);

    return {
      ok: true,
      code: OUTCOME_CODES.CHECKED_IN,
      message: `Checked in for ${ses.name}.`,
      data: {
        status: 'approved',
        attendanceId: attSnap.ref.id,
        receiptSuffix: preReceipt,
        acceptedAtMs: nowMs,
        approvedFields: proj.approvedFields,
        exportStatus: attDoc.exportStatus,
        sessionName: ses.name,
        eventTitle: ev.title,
      },
    };
  });

  return makeResponse({
    ok: out.ok,
    code: out.code,
    operationId: opId,
    serverTimeMs: nowMs,
    message: out.message,
    data: out.data,
  });
}

function notifyObservers(
  tx: FirebaseFirestore.Transaction,
  ctx: KwikServerContext,
  req: {
    eventId: string;
    sessionId: string;
    sessionName: string;
    matchingPhrase: string;
    observerOperatorUids: string[];
    observerOpIds: Record<string, string>;
  },
  code: OutcomeCode,
  receiptSuffix: string | null,
  nowMs: number
) {
  for (const uid of req.observerOperatorUids ?? []) {
    const obsOpId = req.observerOpIds?.[uid];
    if (!obsOpId) continue;
    tx.set(
      ctx.db.collection('scannerProjections').doc(uid).collection('items').doc(obsOpId),
      {
        operationId: obsOpId,
        eventId: req.eventId,
        sessionId: req.sessionId,
        // Preserve the gate stored by each observing scanner.
        matchingPhrase: req.matchingPhrase,
        sessionName: req.sessionName,
        code,
        status: 'resolved',
        receiptSuffix,
        earlierAcceptedAtMs: null,
        earlierGateLabel: null,
        updatedAtMs: nowMs,
      } satisfies Omit<ScannerOutcomeProjection,'gateId'>,
      { merge: true }
    );
  }
}

/**
 * Staffed desk assisted arrival for guests without smartphones (O03).
 * Creates an event-only subject ID, weaker duplicate guarantee, and review case!
 */
export async function handleRecordAssistedArrival(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const sessionId = String(payload['sessionId'] ?? '').trim();
  const guestName = String(payload['guestName'] ?? '').trim();
  const consentMethod = String(payload['consentMethod'] ?? 'verbal_desk_notice').trim();
  const notes = String(payload['notes'] ?? '').trim();

  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  const sesSnap = await ctx.db.collection('sessions').doc(sessionId).get();
  if (!evSnap.exists || !sesSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event or session not found.');
  const ev = evSnap.data() as EventRecord;
  const ses = sesSnap.data() as SessionRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const nameErr = validateDisplayName(guestName);
  if (nameErr) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, nameErr.message);

  const eventOnlySubjectId = `guest_${randomTokenBase64Url(8)}`;
  const attId = `${ses.sessionId}_${eventOnlySubjectId}`;
  const snapId = `snp_${randomTokenBase64Url(8)}`;
  const receiptSuffix = shortReceiptSuffix();
  const caseId = `cas_${randomTokenBase64Url(6)}`;
  const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;

  await ctx.db.runTransaction(async (tx) => {
    const live = (await tx.get(evSnap.ref)).data() as EventRecord;
    const room = (await tx.get(sesSnap.ref)).data() as SessionRecord;
    const paused = (await tx.get(ctx.db.collection('systemState').doc('controls'))).get('scanningPaused');
    if (paused || live.lifecycle!=='live' || live.revision!==ev.revision || room.eventId!==ev.eventId || !room.allowWalkIns ||
        room.requireRegistration || live.policy.requireVerifiedAffiliation || room.status==='cancelled' || room.status==='closed' ||
        nowMs < room.entryOpenAtMs || nowMs >= room.entryCloseAtMs) {
      throw new ApiError(409,OUTCOME_CODES.INVALID_POLICY,'This session cannot accept a desk walk-in.');
    }
    if (room.remainingSeats != null && room.remainingSeats <= 0) throw new ApiError(409,OUTCOME_CODES.SESSION_FULL,'Session full.');
    tx.set(ctx.db.collection('attendance').doc(attId), {
      attendanceId: attId,
      eventId: ev.eventId,
      eventTitle: ev.title,
      sessionId: ses.sessionId,
      sessionName: ses.name,
      clubId: ev.clubId,
      clubName: ev.clubName,
      subjectUid: eventOnlySubjectId,
      subjectKind: 'assisted',
      receiptSuffix,
      acceptedAtMs: nowMs,
      claimedCapturedAtMs: null,
      timezone: ev.timezone,
      evidenceType: 'assisted_desk',
      evidenceQuality: 'desk_unverified',
      visitState: 'inside',
      currentRevision: 1,
      lifecycle: 'confirmed',
      snapshotId: snapId,
      destinationRevision: ev.destinationRevision,
      policyVersion: ev.activePolicyVersion,
      localRowRef: generateLocalRowRef(),
      exportStatus: 'local_only',
      isRehearsal: ev.rehearsal,
      approvedFields: ['name'],
      retentionUntilMs,
      recordedByStaffUid: principal.uid,
      consentMethod,
    });
    tx.set(ctx.db.collection('snapshots').doc(snapId), {
      snapshotId: snapId,
      subjectUid: eventOnlySubjectId,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      attendanceId: attId,
      approvedFields: ['name'],
      values: { name: guestName },
      affiliationSummary: 'Assisted desk guest',
      profileRevision: 0,
      policyVersion: ev.activePolicyVersion,
      noticeVersion: NOTICE_VERSION,
      revision: 1,
      retentionUntilMs,
      redacted: false,
    });
    tx.set(ctx.db.collection('cases').doc(caseId), {
      caseId,
      clubId: ev.clubId,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      attendanceId: attId,
      subjectUid: eventOnlySubjectId,
      type: 'offline_review',
      status: 'open',
      oldSummary: `Assisted guest (${consentMethod}) — weaker duplicate detection`,
      proposedPatch: {},
      removeFields: [],
      reason: notes || 'Desk arrival awaiting lead evidence confirmation.',
      resolutionNote: null,
      localRef: receiptSuffix,
      clubActionPending: false,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    tx.update(ctx.db.collection('sessions').doc(ses.sessionId), {
      confirmedCount: (room.confirmedCount ?? 0) + 1,
      occupancyCount: (room.occupancyCount ?? 0) + 1,
      remainingSeats: room.remainingSeats == null ? null : room.remainingSeats-1,
    });
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId: ev.eventId,
    action: 'recordAssistedArrival',
    resourceRef: `attendance/${attId}`,
    result: 'ok',
    metadata: { consentMethod },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.ASSISTED_RECORDED,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Assisted entry recorded and placed in lead review. No fake profile was created.',
    data: { attendanceId: attId, receiptSuffix, caseId, subjectKind: 'assisted' },
  });
}

/**
 * Batch offline capture settlement (Section 11, C07, C08, C12).
 * - Independent outcome per item! One rejected item never blocks fifty valid captures.
 * - Normal scheduled shift expiry allows historical settlement inside `settlementDeadlineMs`.
 * - Explicit revocation, clock drift, withdrawn consent, or past-cutoff items are quarantined!
 */
export async function handleUploadCapture(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const items = Array.isArray(payload['items']) ? (payload['items'] as Record<string, unknown>[]) : [];
  if (items.length === 0 || items.length > 50) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Upload batch must contain between 1 and 50 captures.');
  }

  const asgSnap = await ctx.db.collection('assignments').doc(assignmentId).get();
  if (!asgSnap.exists) throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Assignment not found.');
  const asg = asgSnap.data() as AssignmentRecord;
  if (asg.operatorUid !== principal.uid) throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Assignment belongs to another operator.');

  // Explicit revocation ALWAYS blocks automatic acceptance (cannot backdate clock to bypass!)
  const shiftRevoked = asg.status === 'revoked';

  const outcomes: {
    operationId: string;
    ok: boolean;
    code: OutcomeCode;
    message: string;
    receiptSuffix?: string | null;
    requestId?: string | null;
    quarantined?: boolean;
  }[] = [];

  for (const item of items) {
    const itemOpId = String(item['operationId'] ?? '').trim();
    const rawQr = String(item['qrPayload'] ?? '').trim();
    const sessionId = String(item['sessionId'] ?? '').trim();
    const gateId = String(item['gateId'] ?? asg.gateId).trim();
    const claimedCapturedAtMs = Number(item['claimedCapturedAtMs'] ?? nowMs);
    const clockUncertain = Boolean(item['clockUncertain']) || Math.abs(claimedCapturedAtMs - nowMs) > 6 * 3600_000;

    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(itemOpId) || !Number.isFinite(claimedCapturedAtMs)) {
      outcomes.push({ operationId: '', ok: false, code: OUTCOME_CODES.INVALID_REQUEST, message: 'Missing item operationId.' });
      continue;
    }

    const captureFingerprint = fingerprintPayload(principal.uid, 'uploadCapture', { assignmentId, gateId, sessionId,
      claimedCapturedAtMs, action:item['action'] ?? 'entry', tokenHash:sha256Hex(rawQr) });
    // Replayed operation check
    const attDocSnap = await ctx.db.collection('attempts').doc(itemOpId).get();
    if (attDocSnap.exists) {
      if (attDocSnap.get('actorUid') !== principal.uid || attDocSnap.get('requestFingerprint') !== captureFingerprint) {
        outcomes.push({operationId:itemOpId,ok:false,code:OUTCOME_CODES.OPERATION_CONFLICT,message:'Operation conflict.'});
        continue;
      }
      const prev = attDocSnap.data() as { ok: boolean; code: OutcomeCode; message: string; result?: Record<string, unknown> };
      outcomes.push({
        operationId: itemOpId,
        ok: prev.ok,
        code: prev.code,
        message: prev.message,
        requestId: (prev.result?.['requestId'] as string | undefined) ?? null,
        receiptSuffix: (prev.result?.['receiptSuffix'] as string | undefined) ?? null,
      });
      continue;
    }

    if (shiftRevoked) {
      const caseId = `cas_${randomTokenBase64Url(6)}`;
      await ctx.db.collection('cases').doc(caseId).set({
        caseId,
        clubId: asg.clubId,
        eventId: asg.eventId,
        sessionId,
        attendanceId: null,
        subjectUid: 'unknown_quarantined',
        type: 'offline_review',
        status: 'open',
        oldSummary: 'Offline capture from revoked shift',
        proposedPatch: {},
        removeFields: [],
        reason: 'Shift was revoked before upload. Requires lead review.',
        resolutionNote: null,
        localRef: itemOpId.slice(0, 8),
        clubActionPending: false,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: OUTCOME_CODES.SHIFT_REVOKED,
        message: 'Quarantined: shift was revoked before reconnection.',
        quarantined: true,
      });
      continue;
    }

    const parsed = parsePresentationEnvelope(rawQr);
    if (!parsed.ok || parsed.mode !== 'offline') {
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: OUTCOME_CODES.INVALID_CODE,
        message: 'Only prepared offline passes can settle from an offline queue.',
      });
      continue;
    }

    const permitHash = sha256Hex(parsed.handle);
    const permitSnap = await ctx.db.collection('offlinePermits').doc(permitHash).get();
    if (!permitSnap.exists) {
      outcomes.push({ operationId: itemOpId, ok: false, code: OUTCOME_CODES.INVALID_CODE, message: 'Offline permit not recognised.' });
      continue;
    }
    const permit = permitSnap.data() as {
      status: string;
      settlementDeadlineMs: number;
      manualReviewDeadlineMs: number;
      subjectUid: string;
      eventId: string;
      sessionId: string;
      decisionMode: 'advance' | 'manual';
      grantId: string;
      profileRevision: number;
      policyVersion: number;
      destinationRevision: number;
    };

    // C12: Server time ALWAYS governs settlement deadline (never altered device clock!)
    if (nowMs >= permit.settlementDeadlineMs) {
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: OUTCOME_CODES.SETTLEMENT_EXPIRED,
        message: 'Past settlement allowance. Routed to review instead of reopening the event.',
        quarantined: true,
      });
      continue;
    }

    if (permit.eventId!==asg.eventId || sessionId!==permit.sessionId || !asg.sessionIds.includes(sessionId) || gateId!==asg.gateId || (item['action'] && item['action']!=='entry')) {
      outcomes.push({operationId:itemOpId,ok:false,code:gateId!==asg.gateId?OUTCOME_CODES.WRONG_GATE:OUTCOME_CODES.WRONG_SESSION,message:'Capture is outside this gate assignment.'});
      continue;
    }
    if (permit.status === 'revoked') {
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: OUTCOME_CODES.CANCELLED,
        message: 'Approval was withdrawn by the student.',
      });
      continue;
    }

    if (clockUncertain) {
      const caseId = `cas_${randomTokenBase64Url(6)}`;
      await ctx.db.collection('cases').doc(caseId).set({
        caseId,
        clubId: asg.clubId,
        eventId: asg.eventId,
        sessionId: permit.sessionId,
        attendanceId: null,
        subjectUid: permit.subjectUid,
        type: 'offline_review',
        status: 'open',
        oldSummary: `Time uncertain (claimed ${new Date(claimedCapturedAtMs).toISOString()}, server ${new Date(nowMs).toISOString()})`,
        proposedPatch: {},
        removeFields: [],
        reason: 'Phone clock differed significantly from server sample or restarted offline.',
        resolutionNote: null,
        localRef: itemOpId.slice(0, 8),
        clubActionPending: false,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: OUTCOME_CODES.CLOCK_UNCERTAIN,
        message: 'Time uncertain — quarantined for lead review.',
        quarantined: true,
      });
      continue;
    }

    // Reuse authoritative handleSubmitScan inside transaction — handles advance vs manual vs duplicate!
    // Temporarily allow scheduled closed-shift historical settlement if not revoked.
    try {
      const sesRes = await settleSingleOfflinePermit(ctx, principal, itemOpId, asg, permit, claimedCapturedAtMs, gateId, nowMs, permitHash, captureFingerprint);
      outcomes.push({ operationId: itemOpId, ...sesRes });
    } catch (err) {
      outcomes.push({
        operationId: itemOpId,
        ok: false,
        code: err instanceof ApiError ? err.code : OUTCOME_CODES.PROVIDER_ERROR,
        message: err instanceof Error ? err.message : 'Settlement error.',
      });
    }
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Processed ${outcomes.length} offline capture(s).`,
    data: { outcomes },
  });
}

async function settleSingleOfflinePermit(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  itemOpId: string,
  asg: AssignmentRecord,
  permit: {
    subjectUid: string;
    eventId: string;
    sessionId: string;
    decisionMode: 'advance' | 'manual';
    grantId: string;
    manualReviewDeadlineMs: number;
    profileRevision: number;
    policyVersion: number;
    destinationRevision: number;
  },
  claimedCapturedAtMs: number,
  gateId: string,
  nowMs: number,
  permitHash: string,
  captureFingerprint: string
): Promise<{ ok: boolean; code: OutcomeCode; message: string; receiptSuffix?: string | null; requestId?: string | null }> {
  const preReceipt = shortReceiptSuffix();
  const preSnapId = `snp_${sha256Hex(`${itemOpId}:snp`).slice(0, 16)}`;
  const preJobId = `job_${sha256Hex(`${itemOpId}:job`).slice(0, 16)}`;
  const preReqId = `req_${sha256Hex(`${itemOpId}:req`).slice(0, 16)}`;
  const preLocalRef = generateLocalRowRef();
  const prePhrase = deriveMatchingPhrase(sha256Hex(`${itemOpId}:phrase`));

  return ctx.db.runTransaction(async (tx) => {
    const attRef = ctx.db.collection('attendance').doc(`${permit.sessionId}_${permit.subjectUid}`);
    const attemptRef = ctx.db.collection('attempts').doc(itemOpId);
    const evRef = ctx.db.collection('events').doc(permit.eventId);
    const sesRef = ctx.db.collection('sessions').doc(permit.sessionId);
    const grantRef = ctx.db.collection('grants').doc(permit.grantId);
    const profRef = ctx.db.collection('profiles').doc(permit.subjectUid);
    const intRef = ctx.db.collection('integrations').doc(`${asg.clubId}_${permit.eventId}`);

    const [attSnap, evSnap, sesSnap, grantSnap, profSnap, intSnap] = await Promise.all([
      tx.get(attRef),
      tx.get(evRef),
      tx.get(sesRef),
      tx.get(grantRef),
      tx.get(profRef),
      tx.get(intRef),
    ]);

    const [prior,shiftDoc,passDoc,controls,suppression] = await Promise.all([
      tx.get(attemptRef),tx.get(ctx.db.collection('assignments').doc(asg.assignmentId)),
      tx.get(ctx.db.collection('offlinePermits').doc(permitHash)),tx.get(ctx.db.collection('systemState').doc('controls')),
      tx.get(ctx.db.collection('suppressions').doc(attRef.id))
    ]);
    if (prior.exists) {
      if (prior.get('actorUid')!==principal.uid || prior.get('requestFingerprint')!==captureFingerprint)
        throw new ApiError(409,OUTCOME_CODES.OPERATION_CONFLICT,'Operation conflict.');
      return {ok:prior.get('ok'),code:prior.get('code'),message:prior.get('message'),...prior.get('result')};
    }
    const shift = shiftDoc.data() as AssignmentRecord;
    const room = sesSnap.data() as SessionRecord;
    const event = evSnap.data() as EventRecord;
    if (!shift || !['active','closed'].includes(shift.status) || shift.operatorUid!==principal.uid || shift.rehearsal ||
        shift.eventId!==permit.eventId || !shift.sessionIds.includes(permit.sessionId) || shift.gateId!==gateId || !shift.offlineAllowed)
      throw new ApiError(403,OUTCOME_CODES.SHIFT_REVOKED,'Review this assignment before accepting a capture.');
    if (controls.get('scanningPaused')) throw new ApiError(503,OUTCOME_CODES.SCANNING_PAUSED,'Scanning paused.');
    if (!event || !room || event.rehearsal || event.lifecycle==='cancelled' || room.status==='cancelled' ||
        room.eventId!==event.eventId || !room.gates.some(g=>g.gateId===gateId) || !event.policy.offlineAllowed || !room.offlineAllowed ||
        passDoc.get('status')!=='active' || suppression.exists)
      throw new ApiError(409,OUTCOME_CODES.CANCELLED,'This offline approval is no longer available.');
    if (nowMs >= Math.min(room.settlementDeadlineMs,shift.settlementDeadlineMs) || claimedCapturedAtMs < Math.max(room.entryOpenAtMs, shift.startsAtMs, Number(passDoc.get('createdAtMs'))) ||
        claimedCapturedAtMs >= Math.min(room.entryCloseAtMs,shift.endsAtMs) || claimedCapturedAtMs > nowMs + 60_000)
      throw new ApiError(409,OUTCOME_CODES.SETTLEMENT_EXPIRED,'Outside the permitted capture or settlement window.');
    if (attSnap.exists) {
      const ex = attSnap.data() as AttendanceRecord;
      const out = { ok: true, code: OUTCOME_CODES.ALREADY_CHECKED_IN, message: 'Duplicate offline capture — earlier check-in kept.', receiptSuffix: ex.receiptSuffix };
      tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: permit.eventId, sessionId: permit.sessionId, gateId, ok: out.ok, code: out.code, message: out.message, result: { receiptSuffix: ex.receiptSuffix }, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
      return out;
    }

    const ev = evSnap.data() as EventRecord;
    const ses = sesSnap.data() as SessionRecord;
    const grant = grantSnap.exists ? (grantSnap.data() as GrantRecord) : null;

    if (!grant || grant.status === 'revoked') {
      const out = { ok: false, code: OUTCOME_CODES.CANCELLED, message: 'Approval was withdrawn.' };
      tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: permit.eventId, sessionId: permit.sessionId, gateId, ok: false, code: out.code, message: out.message, result: {}, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
      return out;
    }

    if (grant.status!=='active' || grant.subjectUid!==permit.subjectUid || grant.sessionId!==ses.sessionId ||
        permit.policyVersion!==ev.activePolicyVersion || permit.destinationRevision!==ev.destinationRevision)
      throw new ApiError(409,OUTCOME_CODES.POLICY_CHANGED,'The approval is no longer current.');
    if (permit.profileRevision!==profSnap.get('profileRevision')) throw new ApiError(409,OUTCOME_CODES.PROFILE_STALE,'Profile changed. Request a new approval.');
    if (ev.policy.requireVerifiedAffiliation) {
      const aff = grant.affiliationId ? await tx.get(profRef.collection('affiliations').doc(grant.affiliationId)) : null;
      checkAffiliation(ev,aff?.data() as AffiliationRecord | undefined);
    }
    if (ses.requireRegistration) {
      const registrations = await tx.get(ctx.db.collection('registrations').where('eventId','==',ev.eventId).where('claimedByUid','==',permit.subjectUid));
      if (!registrations.docs.some(d=>d.get('status')==='claimed' && (!d.get('sessionId') || d.get('sessionId')===ses.sessionId)))
        throw new ApiError(409,OUTCOME_CODES.REGISTRATION_REQUIRED,'Registration required.');
    }
    if (permit.decisionMode === 'manual') {
      const pointer = await tx.get(ctx.db.collection('requestPointers').doc(ses.sessionId+'_'+permit.subjectUid));
      if (pointer.get('status')==='pending' && pointer.get('deadlineAtMs')>nowMs) {
        const result = {ok:true,code:OUTCOME_CODES.WAIT_FOR_APPROVAL,message:'Already awaiting review.',requestId:pointer.get('requestId')};
        tx.set(attemptRef,{operationId:itemOpId,requestFingerprint:captureFingerprint,actorUid:principal.uid,eventId:ev.eventId,sessionId:ses.sessionId,gateId,...result,result:{requestId:result.requestId},claimedCapturedAtMs,receivedAtMs:nowMs,isOffline:true});
        return result;
      }
      // C08: Queued manual review gets separate 12h review window; never counts as confirmed!
      const deadlineAtMs = Math.min(permit.manualReviewDeadlineMs, nowMs + ev.policy.offlineManualReviewWindowHours * 3600_000);
      const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;
      const ptrRef = ctx.db.collection('requestPointers').doc(`${ses.sessionId}_${permit.subjectUid}`);
      tx.set(ctx.db.collection('requests').doc(preReqId), {
        requestId: preReqId,
        subjectUid: permit.subjectUid,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        clubId: ev.clubId,
        clubName: ev.clubName,
        eventTitle: ev.title,
        sessionName: ses.name,
        gateLabel: asg.gateLabel,
        campus: ev.campus,
        verificationStatus: ev.verificationStatus,
        previewRevision: 1,
        requiredFields: ev.policy.requiredFields,
        optionalFields: ev.policy.optionalFields,
        fieldPurposes: ev.policy.fieldPurposes,
        destinationType: ev.policy.destinationType,
        retentionUntilMs,
        status: 'pending',
        deadlineAtMs,
        profileRevision: Number(profSnap.data()?.['profileRevision'] ?? 1),
        policyVersion: ev.activePolicyVersion,
        destinationRevision: ev.destinationRevision,
        observerAssignmentIds: [asg.assignmentId],
        observerOperatorUids: [principal.uid],
        observerOpIds: { [principal.uid]: itemOpId },
        matchingPhrase: prePhrase,
        receiptSuffix: null,
        createdAtMs: nowMs,
        decidedAtMs: null,
      });
      tx.set(ptrRef, { requestId: preReqId, status: 'pending', deadlineAtMs });
      tx.set(ctx.db.collection('inboxProjections').doc(permit.subjectUid).collection('items').doc(preReqId), {
        requestId: preReqId,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        clubId: ev.clubId,
        clubName: ev.clubName,
        eventTitle: ev.title,
        sessionName: ses.name,
        gateLabel: asg.gateLabel,
        campus: ev.campus,
        verificationStatus: ev.verificationStatus,
        previewRevision: 1,
        requiredFields: ev.policy.requiredFields,
        optionalFields: ev.policy.optionalFields,
        fieldPurposes: ev.policy.fieldPurposes,
        destinationType: ev.policy.destinationType,
        retentionUntilMs,
        status: 'pending',
        deadlineAtMs,
        matchingPhrase: prePhrase,
        receiptSuffix: null,
        createdAtMs: nowMs,
        decidedAtMs: null,
      });
      tx.set(ctx.db.collection('scannerProjections').doc(principal.uid).collection('items').doc(itemOpId),{
        operationId:itemOpId,eventId:ev.eventId,sessionId:ses.sessionId,gateId,matchingPhrase:prePhrase,sessionName:ses.name,
        code:OUTCOME_CODES.WAIT_FOR_APPROVAL,status:'pending',receiptSuffix:null,earlierAcceptedAtMs:null,earlierGateLabel:null,updatedAtMs:nowMs
      } satisfies ScannerOutcomeProjection);
      const out = { ok: true, code: OUTCOME_CODES.WAIT_FOR_APPROVAL, message: 'Awaiting student review decision.', requestId: preReqId };
      tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: ev.eventId, sessionId: ses.sessionId, gateId, ok: true, code: out.code, message: out.message, result: { requestId: preReqId }, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
      return out;
    }

    const reserved = ev.policy.waitlistEnabled && (await tx.get(ctx.db.collection('registrations').doc(attRef.id))).get('reservedSeat')===true;
    // Advance offline permit settlement
    const profile = profSnap.data() as ProfileRecord;
    const affSnap = grant.affiliationId
      ? await tx.get(profRef.collection('affiliations').doc(grant.affiliationId))
      : null;
    const affiliation = affSnap?.exists ? (affSnap.data() as AffiliationRecord) : null;
    const proj = resolveApprovedProjection({
      policyRequired: ev.policy.requiredFields,
      policyOptional: ev.policy.optionalFields,
      selectedFieldIds: grant.approvedFields,
      profile,
      affiliation,
    });
    if (!proj.ok) {
      const out = { ok: false, code: OUTCOME_CODES.NEEDS_ATTENDEE_ACTION, message: 'Profile no longer meets required fields.' };
      tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: ev.eventId, sessionId: ses.sessionId, gateId, ok: false, code: out.code, message: out.message, result: {}, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
      return out;
    }

    if (!reserved && ses.capacityMode !== 'open' && ses.remainingSeats != null && ses.remainingSeats <= 0) {
      const out = { ok: false, code: OUTCOME_CODES.SESSION_FULL, message: 'Session full when offline capture settled.' };
      tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: ev.eventId, sessionId: ses.sessionId, gateId, ok: false, code: out.code, message: out.message, result: {}, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
      return out;
    }

    const hasSheet = intSnap.exists && (intSnap.data()?.['provider'] === 'google_sheets' || intSnap.data()?.['provider'] === 'local_test_sink');
    const retentionUntilMs = ev.endAtMs + ev.policy.retentionDays * 86_400_000;
    tx.set(attRef, {
      attendanceId: attRef.id,
      eventId: ev.eventId,
      eventTitle: ev.title,
      sessionId: ses.sessionId,
      sessionName: ses.name,
      clubId: ev.clubId,
      clubName: ev.clubName,
      subjectUid: permit.subjectUid,
      subjectKind: 'account',
      receiptSuffix: preReceipt,
      acceptedAtMs: nowMs,
      claimedCapturedAtMs,
      timezone: ev.timezone,
      evidenceType: 'offline_advance',
      evidenceQuality: ses.offlineMode === 'provisional' ? 'provisional' : 'authoritative',
      visitState: 'inside',
      currentRevision: 1,
      lifecycle: 'confirmed',
      snapshotId: preSnapId,
      destinationRevision: ev.destinationRevision,
      policyVersion: ev.activePolicyVersion,
      localRowRef: preLocalRef,
      exportStatus: hasSheet ? 'pending' : 'local_only',
      isRehearsal: ev.rehearsal,
      approvedFields: proj.approvedFields,
      retentionUntilMs,
    } satisfies AttendanceRecord);
    tx.set(ctx.db.collection('snapshots').doc(preSnapId), {
      snapshotId: preSnapId,
      subjectUid: permit.subjectUid,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      attendanceId: attRef.id,
      approvedFields: proj.approvedFields,
      values: proj.values,
      affiliationSummary: affiliation ? affiliation.institutionName : null,
      profileRevision: profile.profileRevision,
      policyVersion: ev.activePolicyVersion,
      noticeVersion: NOTICE_VERSION,
      revision: 1,
      retentionUntilMs,
      redacted: false,
    });
    tx.update(grantRef, { status: 'consumed', snapshotRef: preSnapId });
    tx.update(sesRef, {
      remainingSeats: ses.remainingSeats != null ? ses.remainingSeats - (reserved?0:1) : null,
      confirmedCount: (ses.confirmedCount ?? 0) + 1,
    });
    if (hasSheet) {
      tx.set(ctx.db.collection('exportJobs').doc(preJobId), {
        jobId: preJobId,
        destinationKey: `${ev.clubId}_${ev.eventId}`,
        eventId: ev.eventId,
        sessionId: ses.sessionId,
        clubId: ev.clubId,
        attendanceId: attRef.id,
        localRowRef: preLocalRef,
        destinationRevision: ev.destinationRevision,
        action: 'upsert',
        desiredRevision: 1,
        status: 'pending',
        attempts: 0,
        nextAttemptAtMs: nowMs,
        leaseOwner: null,
        leaseExpiresAtMs: null,
        lastErrorCode: null,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    }

    const out = { ok: true, code: OUTCOME_CODES.CHECKED_IN, message: 'Offline capture confirmed.', receiptSuffix: preReceipt };
    tx.set(attemptRef, { operationId: itemOpId, requestFingerprint: captureFingerprint, actorUid: principal.uid, eventId: ev.eventId, sessionId: ses.sessionId, gateId, ok: true, code: out.code, message: out.message, result: { receiptSuffix: preReceipt }, claimedCapturedAtMs, receivedAtMs: nowMs, isOffline: true });
    return out;
  }, { maxAttempts: 25 });
}
