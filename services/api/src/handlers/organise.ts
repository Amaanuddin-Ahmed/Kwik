import {
  FIELD_CATALOGUE,
  OUTCOME_CODES,
  parseSafeCsv,
  type AssignmentRecord,
  type ClubRecord,
  type DeviceReportSummary,
  type DisclosableFieldId,
  type EventPolicySpec,
  type EventRecord,
  type EventReport,
  type MembershipRecord,
  type PublicEventPreview,
  type SessionPolicyConfig,
  type SessionRecord,
} from '@kwik/contracts';
import {
  computeAttendedDuration,
  EVENT_TEMPLATE_PRESETS,
  normaliseRollForInstitution,
  validateEventAndSessionsPolicy,
} from '@kwik/domain';
import { randomTokenBase64Url, sha256Hex } from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  enforceRateLimit,
  generateEventCode,
  generateShortInviteCode,
  makeResponse,
  requireClubRole,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';

import { pushNotification } from './identity.js';

export async function handleGetWorkspace(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const [memQs, assQs, instQs, verifierSnap] = await Promise.all([
    ctx.db.collection('memberships').where('uid', '==', principal.uid).where('status', '==', 'active').get(),
    ctx.db.collection('assignments').where('operatorUid', '==', principal.uid).get(),
    ctx.db.collection('institutions').get(),
    ctx.db.collection('campusVerifiers').doc(principal.uid).get(),
  ]);

  const memberships = memQs.docs.map((d) => d.data() as MembershipRecord)
    .filter(m=>['owner','admin','lead','reviewer'].includes(m.role) && (!m.effectiveUntilMs || m.effectiveUntilMs>nowMs) && (!m.effectiveFromMs || m.effectiveFromMs<=nowMs));
  const assignments = assQs.docs
    .map((d) => d.data() as AssignmentRecord)
    .sort((a, b) => a.startsAtMs - b.startsAtMs);

  const clubs: ClubRecord[] = [];
  const eventsByClub: Record<string, EventRecord[]> = {};
  for (const m of memberships) {
    const cSnap = await ctx.db.collection('clubs').doc(m.clubId).get();
    if (cSnap.exists) clubs.push(cSnap.data() as ClubRecord);
    const eQs = await ctx.db.collection('events').where('clubId', '==', m.clubId).get();
    eventsByClub[m.clubId] = eQs.docs
      .map((d) => d.data() as EventRecord)
      .sort((a, b) => b.startAtMs - a.startAtMs);
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Workspace loaded.',
    data: {
      memberships,
      clubs,
      eventsByClub,
      assignments,
      institutions: instQs.docs.map((d) => d.data()),
      isCampusVerifier: Boolean(verifierSnap.exists && verifierSnap.data()?.['status'] === 'active'),
      verifierInstitutions: verifierSnap.exists ? (verifierSnap.data()?.['institutionKeys'] ?? []) : [],
    },
  });
}

export async function handleCreateClub(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const name = String(payload['name'] ?? '').trim();
  const institutionKey = String(payload['institutionKey'] ?? '').trim().toLowerCase() || 'independent';
  const contactLabel = String(payload['contactLabel'] ?? '').trim() || 'Club desk';
  if (!name || name.length < 3) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter a club name (at least 3 characters).');
  }

  // Self-entered college name NEVER grants institutional authority (O01)!
  const instSnap = await ctx.db.collection('institutions').doc(institutionKey).get();
  const instName = instSnap.exists
    ? String(instSnap.data()!['name'])
    : String(payload['institutionName'] ?? 'Independent student group').trim();

  const clubId = `club_${randomTokenBase64Url(6)}`;
  const club: ClubRecord = {
    clubId,
    name,
    shortName: name.slice(0, 24),
    institutionKey,
    institutionName: instName,
    verificationStatus: 'unverified_student', // Requires separate institutional review to verify
    contactLabel,
  };

  await ctx.db.runTransaction(async (tx) => {
    tx.set(ctx.db.collection('clubs').doc(clubId), club);
    tx.set(ctx.db.collection('clubs_private').doc(clubId), {
      clubId,
      accountableOwnerUid: principal.uid,
      backupAdminUid: null,
      pendingHandoverToUid: null,
      createdAtMs: nowMs,
    });
    tx.set(ctx.db.collection('memberships').doc(`${clubId}_${principal.uid}`), {
      id: `${clubId}_${principal.uid}`,
      clubId,
      clubName: club.name,
      uid: principal.uid,
      role: 'owner',
      status: 'active',
      effectiveFromMs: nowMs,
      effectiveUntilMs: null,
    });
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId,
    action: 'createClub',
    resourceRef: `clubs/${clubId}`,
    result: 'ok',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Club created with unverified student-group status until verified.',
    data: { club },
  });
}

export async function handleTransferClubOwnership(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const clubId = String(payload['clubId'] ?? '').trim();
  const action = String(payload['action'] ?? 'propose');
  const privRef = ctx.db.collection('clubs_private').doc(clubId);
  const clubSnap = await ctx.db.collection('clubs').doc(clubId).get();
  if (!clubSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Club not found.');
  const clubName = String(clubSnap.data()!['name']);

  if (action === 'propose') {
    await requireClubRole(ctx, principal.uid, clubId, ['owner']);
    const successorUid = String(payload['successorUid'] ?? '').trim();
    if (!successorUid || successorUid === principal.uid) {
      throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose a different member as successor.');
    }
    await ctx.db.runTransaction(async tx=>{
    const privateClub=await tx.get(privRef);
    if(privateClub.get('accountableOwnerUid')!==principal.uid)
      throw new ApiError(403,OUTCOME_CODES.FORBIDDEN,'Only the accountable owner can propose a handover.');
    const successor = await tx.get(ctx.db.collection('memberships').doc(clubId+'_'+successorUid));
    if (successor.get('status')!=='active' || (successor.get('effectiveUntilMs') && successor.get('effectiveUntilMs')<=nowMs))
      throw new ApiError(409,OUTCOME_CODES.FORBIDDEN,'Choose a current member of this club.');
    tx.update(privRef,{ pendingHandoverToUid: successorUid, handoverProposedByUid: principal.uid, handoverProposedAtMs: nowMs });
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Ownership transfer proposed. The successor must accept before access moves. Google Sheets credentials remain separate — reconnect with a continuing club account.',
    });
  }

  if (action === 'accept') {
    await ctx.db.runTransaction(async (tx) => {
      const privSnap = await tx.get(privRef);
      const priv = privSnap.data() as { pendingHandoverToUid: string | null; accountableOwnerUid: string };
      if (!priv || priv.pendingHandoverToUid !== principal.uid) {
        throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'No ownership transfer is waiting for your account.');
      }
      const prevOwnerUid = priv.accountableOwnerUid;
      const [from,to] = await Promise.all([tx.get(ctx.db.collection('memberships').doc(clubId+'_'+prevOwnerUid)),tx.get(ctx.db.collection('memberships').doc(clubId+'_'+principal.uid))]);
      if (from.get('role')!=='owner' || [from,to].some(m=>m.get('status')!=='active' || (m.get('effectiveUntilMs') && m.get('effectiveUntilMs')<=nowMs)))
        throw new ApiError(409,OUTCOME_CODES.FORBIDDEN,'Membership changed. Ask the club for a new proposal.');
      tx.update(privRef, {
        accountableOwnerUid: principal.uid,
        backupAdminUid: prevOwnerUid,
        pendingHandoverToUid: null,
        handoverCompletedAtMs: nowMs,
      });
      tx.set(
        ctx.db.collection('memberships').doc(`${clubId}_${principal.uid}`),
        { id: `${clubId}_${principal.uid}`, clubId, clubName, uid: principal.uid, role: 'owner', status: 'active', effectiveFromMs: nowMs, effectiveUntilMs: null },
        { merge: true }
      );
      // Keep outgoing secretary as admin (backup) rather than locking out the club
      tx.set(
        ctx.db.collection('memberships').doc(`${clubId}_${prevOwnerUid}`),
        { role: 'admin' },
        { merge: true }
      );
    });
    await writeAuditRecord(ctx, {
      actorUid: principal.uid,
      clubId,
      action: 'acceptOwnershipHandover',
      resourceRef: `clubs/${clubId}`,
      result: 'ok',
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Ownership transferred. Confirm the reporting Google account connection before the next event.',
    });
  }

  if (action === 'remove_owner') {
    await requireClubRole(ctx, principal.uid, clubId, ['owner']);
    const targetUid = String(payload['targetUid'] ?? principal.uid).trim();
    const ownersQs = await ctx.db
      .collection('memberships')
      .where('clubId', '==', clubId)
      .where('role', '==', 'owner')
      .where('status', '==', 'active')
      .get();
    const activeOwners = ownersQs.docs.filter((d) => {
      const until = d.data()['effectiveUntilMs'];
      return until == null || Number(until) > nowMs;
    });
    if (activeOwners.length <= 1 && activeOwners.some((d) => d.data()['uid'] === targetUid)) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.LAST_OWNER_REQUIRED,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'You cannot remove the last accountable club owner. Propose a successor handover first or open an ownership recovery case.',
        nextAction: 'Propose a handover to another active member or contact campus review.',
      });
    }
    await ctx.db.collection('memberships').doc(`${clubId}_${targetUid}`).update({
      status: 'revoked',
      effectiveUntilMs: nowMs,
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Owner removed. At least one accountable owner remains.',
    });
  }

  throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Unknown handover action.');
}

export async function handleCreateEvent(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const clubId = String(payload['clubId'] ?? '').trim();
  await requireClubRole(ctx, principal.uid, clubId, ['owner', 'admin', 'lead']);

  const clubSnap = await ctx.db.collection('clubs').doc(clubId).get();
  if (!clubSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Club not found.');
  const club = clubSnap.data() as ClubRecord;

  const title = String(payload['title'] ?? '').trim();
  if (!title) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter an event title.');
  const venue = String(payload['venue'] ?? 'Main hall').trim();
  const timezone = String(payload['timezone'] ?? 'Asia/Kolkata').trim();
  const startAtMs = Number(payload['startAtMs'] ?? nowMs + 3600_000);
  const endAtMs = Number(payload['endAtMs'] ?? startAtMs + 2 * 3600_000);
  if (!Number.isFinite(startAtMs) || !Number.isFinite(endAtMs) || endAtMs <= startAtMs) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_POLICY, 'Event end time must be after the start time.');
  }

  const templateKey = (String(payload['template'] ?? 'registered_workshop') as keyof typeof EVENT_TEMPLATE_PRESETS);
  const preset = EVENT_TEMPLATE_PRESETS[templateKey] ?? EVENT_TEMPLATE_PRESETS.registered_workshop;
  const rawPolicy = (payload['policy'] ?? {}) as Partial<EventPolicySpec>;

  const requiredFields: DisclosableFieldId[] = Array.isArray(rawPolicy.requiredFields)
    ? rawPolicy.requiredFields
    : [...(preset.policy.requiredFields ?? ['name'])];
  const optionalFields: DisclosableFieldId[] = Array.isArray(rawPolicy.optionalFields)
    ? rawPolicy.optionalFields
    : [...(preset.policy.optionalFields ?? [])];

  const fieldPurposes: Partial<Record<DisclosableFieldId, string>> = {};
  for (const f of [...requiredFields, ...optionalFields]) {
    if (!Object.hasOwn(FIELD_CATALOGUE, f)) throw new ApiError(400, OUTCOME_CODES.INVALID_POLICY, 'Unknown field.');
    fieldPurposes[f] = rawPolicy.fieldPurposes?.[f] ?? FIELD_CATALOGUE[f].defaultPurpose;
  }

  const policy: EventPolicySpec = {
    template: preset.template,
    requiredFields,
    optionalFields,
    fieldPurposes,
    recipientClubName: String(rawPolicy.recipientClubName ?? club.name).trim(),
    destinationType: rawPolicy.destinationType ?? 'kwik_only',
    retentionDays: Number(rawPolicy.retentionDays ?? preset.policy.retentionDays ?? 30),
    settlementGraceHours: Number(rawPolicy.settlementGraceHours ?? 6),
    manualDecisionWindowSeconds: Number(rawPolicy.manualDecisionWindowSeconds ?? 120),
    entryGraceMinutes: Number(rawPolicy.entryGraceMinutes ?? 15),
    offlineAllowed: rawPolicy.offlineAllowed ?? preset.policy.offlineAllowed ?? true,
    offlineMode: rawPolicy.offlineMode ?? preset.policy.offlineMode ?? 'provisional',
    offlineManualReviewWindowHours: Number(rawPolicy.offlineManualReviewWindowHours ?? 12),
    allowCsvDownload: rawPolicy.allowCsvDownload ?? true,
    certificateMinSessions: Number(rawPolicy.certificateMinSessions ?? preset.policy.certificateMinSessions ?? 1),
    assistanceInstructions: String(rawPolicy.assistanceInstructions ?? 'Visit the staffed help desk near the main entrance.'),
    allowFollowUpOptIn: Boolean(rawPolicy.allowFollowUpOptIn),
    followUpDescription: String(rawPolicy.followUpDescription ?? ''),
    requireVerifiedAffiliation: rawPolicy.requireVerifiedAffiliation === true,
    requiredInstitutionKey: rawPolicy.requireVerifiedAffiliation ? club.institutionKey : null,
    allowVisitors: rawPolicy.allowVisitors === true,
    waitlistEnabled: rawPolicy.waitlistEnabled === true,
    fifoWaitlistRank: rawPolicy.fifoWaitlistRank === true,
    extraSchemaFields: [...new Set([...requiredFields,...optionalFields])],
  };

  const eventId = `ev_${randomTokenBase64Url(8)}`;
  const eventCode = generateEventCode();
  const rehearsal = Boolean(payload['rehearsal']);

  const event: EventRecord = {
    eventId,
    eventCode,
    clubId,
    clubName: club.name,
    institutionKey: club.institutionKey,
    institutionName: club.institutionName,
    campus: String(payload['campus'] ?? 'Main campus').trim(),
    verificationStatus: club.verificationStatus,
    title,
    venue,
    timezone,
    visibility: payload['visibility'] === 'private' ? 'private' : 'public',
    lifecycle: rehearsal ? 'rehearsal' : 'draft',
    startAtMs,
    endAtMs,
    activePolicyVersion: 0,
    destinationRevision: 1,
    revision: 1,
    rehearsal,
    cancellationNote: null,
    clubContact: String(payload['clubContact'] ?? club.contactLabel),
    policy,
    updatedAtMs: nowMs,
  };

  const rawSessions = Array.isArray(payload['sessions']) ? (payload['sessions'] as Partial<SessionPolicyConfig>[]) : [{}];
  const sessions: SessionRecord[] = rawSessions.map((rs, idx) => {
    const sStart = Number(rs.startAtMs ?? startAtMs);
    const sEnd = Number(rs.endAtMs ?? endAtMs);
    const settlementHours = policy.settlementGraceHours;
    const manualHours = policy.offlineManualReviewWindowHours;
    const capMode = rs.capacityMode ?? preset.sessionDefaults.capacityMode ?? 'open';
    const capLimit = rs.capacityLimit !== undefined ? rs.capacityLimit : (preset.sessionDefaults.capacityLimit ?? null);
    return {
      sessionId: `ses_${randomTokenBase64Url(6)}`,
      eventId,
      clubId,
      name: String(rs.name ?? (idx === 0 ? 'Main entry' : `Session ${idx + 1}`)).trim(),
      startAtMs: sStart,
      endAtMs: sEnd,
      entryOpenAtMs: Number(rs.entryOpenAtMs ?? sStart - 30 * 60_000),
      entryCloseAtMs: Number(rs.entryCloseAtMs ?? sEnd),
      exitTracking: rs.exitTracking ?? preset.sessionDefaults.exitTracking ?? false,
      reEntryRule: rs.reEntryRule ?? preset.sessionDefaults.reEntryRule ?? 'single_entry',
      maxReEntries: rs.maxReEntries ?? preset.sessionDefaults.maxReEntries ?? null,
      capacityMode: capMode,
      capacityLimit: capLimit,
      remainingSeats: capLimit,
      occupancyCount: 0,
      seatsFreedOnExit: rs.seatsFreedOnExit ?? preset.sessionDefaults.seatsFreedOnExit ?? false,
      exclusiveGroup: rs.exclusiveGroup ?? null,
      offlineAllowed: rs.offlineAllowed ?? policy.offlineAllowed,
      offlineMode: rs.offlineMode ?? policy.offlineMode,
      gates:
        Array.isArray(rs.gates) && rs.gates.length > 0
          ? rs.gates
          : [{ gateId: 'main', label: 'Main door' }],
      requireRegistration: rs.requireRegistration ?? preset.sessionDefaults.requireRegistration ?? false,
      allowWalkIns: rs.allowWalkIns ?? preset.sessionDefaults.allowWalkIns ?? true,
      requireDurationForCertificate: rs.requireDurationForCertificate ?? preset.sessionDefaults.requireDurationForCertificate ?? false,
      minDurationMinutes: rs.minDurationMinutes ?? preset.sessionDefaults.minDurationMinutes ?? null,
      highStakesType: rs.highStakesType ?? 'none',
      settlementDeadlineMs: Number(rs.entryCloseAtMs ?? sEnd) + settlementHours * 3600_000,
      manualReviewDeadlineMs: Number(rs.entryCloseAtMs ?? sEnd) + (settlementHours + manualHours) * 3600_000,
      status: 'scheduled',
      policyVersion: 0,
      confirmedCount: 0,
      revision: 1,
    };
  });

  await ctx.db.runTransaction(async (tx) => {
    tx.set(ctx.db.collection('events').doc(eventId), event);
    for (const s of sessions) {
      tx.set(ctx.db.collection('sessions').doc(s.sessionId), s);
    }
    tx.set(ctx.db.collection('integrations').doc(`${clubId}_${eventId}`), {
      destinationKey: `${clubId}_${eventId}`,
      clubId,
      eventId,
      provider: 'none',
      accountEmail: null,
      spreadsheetId: null,
      spreadsheetTitle: null,
      sheetTabId: null,
      sheetTabTitle: null,
      sharingStatus: 'unknown',
      status: 'local_only',
      destinationRevision: 1,
      nextRowPointer: 2,
      allowCsvDownload: policy.allowCsvDownload,
      lastVerifiedAtMs: null,
      lastWriteAtMs: null,
      lastErrorCode: null,
    });
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId,
    eventId,
    action: 'createEvent',
    resourceRef: `events/${eventId}`,
    result: 'ok',
    metadata: { template: policy.template, rehearsal },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: rehearsal ? 'Rehearsal event draft created (synthetic only).' : 'Event draft saved.',
    data: { event, sessions },
  });
}

/**
 * Optimistic concurrency check: warns if another lead edited the same event! (Phase C)
 */
export async function handleUpdateEvent(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  expectedRevision: number | undefined,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const evRef = ctx.db.collection('events').doc(eventId);
  const preSnap = await evRef.get();
  if (!preSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const pre = preSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, pre.clubId, ['owner', 'admin', 'lead']);

  const updated = await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(evRef);
    const current = snap.data() as EventRecord;
    if (expectedRevision != null && current.revision !== expectedRevision) {
      throw new ApiError(
        409,
        OUTCOME_CODES.REVISION_CONFLICT,
        `Another lead updated this event (current revision ${current.revision}, your copy ${expectedRevision}). Reload before saving.`
      );
    }

    const nextPolicy: EventPolicySpec = {
      ...current.policy,
      ...((payload['policy'] ?? {}) as Partial<EventPolicySpec>),
    };
    const purposeOrRecipientChanged =
      nextPolicy.recipientClubName !== current.policy.recipientClubName ||
      JSON.stringify(nextPolicy.fieldPurposes) !== JSON.stringify(current.policy.fieldPurposes) ||
      JSON.stringify(nextPolicy.requiredFields) !== JSON.stringify(current.policy.requiredFields) ||
      JSON.stringify(nextPolicy.optionalFields) !== JSON.stringify(current.policy.optionalFields);

    const nextPolicyVersion =
      current.activePolicyVersion > 0 && purposeOrRecipientChanged
        ? current.activePolicyVersion + 1
        : current.activePolicyVersion;

    const nextEvent: EventRecord = {
      ...current,
      title: payload['title'] != null ? String(payload['title']).trim() : current.title,
      venue: payload['venue'] != null ? String(payload['venue']).trim() : current.venue,
      visibility: payload['visibility'] === 'private' || payload['visibility'] === 'public' ? payload['visibility'] : current.visibility,
      startAtMs: payload['startAtMs'] != null ? Number(payload['startAtMs']) : current.startAtMs,
      endAtMs: payload['endAtMs'] != null ? Number(payload['endAtMs']) : current.endAtMs,
      policy: nextPolicy,
      activePolicyVersion: nextPolicyVersion,
      revision: current.revision + 1,
      updatedAtMs: nowMs,
    };

    tx.set(evRef, nextEvent);
    if (nextPolicyVersion > current.activePolicyVersion) {
      tx.set(ctx.db.collection('policyVersions').doc(`${eventId}_v${nextPolicyVersion}`), {
        eventId,
        version: nextPolicyVersion,
        ...nextPolicy,
        publishedAtMs: nowMs,
      });
    }
    return { nextEvent, invalidatedByPolicyBump: nextPolicyVersion > current.activePolicyVersion };
  });

  // Update public preview if already published
  if (updated.nextEvent.activePolicyVersion > 0) {
    const sesQs = await ctx.db.collection('sessions').where('eventId', '==', eventId).get();
    await writePublicPreview(ctx, updated.nextEvent, sesQs.docs.map((d) => d.data() as SessionRecord));
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: updated.invalidatedByPolicyBump
      ? 'Event updated with a new policy version. Earlier advance approvals now require fresh review.'
      : 'Event saved.',
    data: { event: updated.nextEvent, policyBumped: updated.invalidatedByPolicyBump },
  });
}

function eventPreview(ev:EventRecord,sessions:SessionRecord[]):PublicEventPreview {
  return {
    eventId: ev.eventId,
    eventCode: ev.eventCode,
    clubId: ev.clubId,
    clubName: ev.clubName,
    institutionName: ev.institutionName,
    campus: ev.campus,
    verificationStatus: ev.verificationStatus,
    title: ev.title,
    venue: ev.venue,
    startAtMs: ev.startAtMs,
    endAtMs: ev.endAtMs,
    timezone: ev.timezone,
    lifecycle: ev.lifecycle,
    visibility: ev.visibility,
    requiredFields: ev.policy.requiredFields,
    optionalFields: ev.policy.optionalFields,
    fieldPurposes: ev.policy.fieldPurposes,
    recipientClubName: ev.policy.recipientClubName,
    destinationType: ev.policy.destinationType,
    requireVerifiedAffiliation: ev.policy.requireVerifiedAffiliation ?? false,
    waitlistEnabled: ev.policy.waitlistEnabled ?? false,
    allowVisitors: ev.policy.allowVisitors ?? false,
    retentionDays: ev.policy.retentionDays,
    offlineAllowed: ev.policy.offlineAllowed,
    offlineMode: ev.policy.offlineMode,
    assistanceInstructions: ev.policy.assistanceInstructions,
    cancellationNote: ev.cancellationNote,
    clubContact: ev.clubContact,
    sessionsPreview: sessions.map((s) => ({
      sessionId: s.sessionId,
      name: s.name,
      startAtMs: s.startAtMs,
      endAtMs: s.endAtMs,
      status: s.status,
      gates: s.gates,
      offlineAllowed: s.offlineAllowed,
      offlineMode: s.offlineMode,
      capacityMode: s.capacityMode,
      exitTracking: s.exitTracking,
      reEntryRule: s.reEntryRule,
    })),
  };
}
async function writePublicPreview(ctx:KwikServerContext,ev:EventRecord,_sessions:SessionRecord[]){
  await ctx.db.runTransaction(async tx=>{
    const latest=await tx.get(ctx.db.collection('events').doc(ev.eventId));
    if(!latest.exists)return;
    const rooms=await tx.get(ctx.db.collection('sessions').where('eventId','==',ev.eventId));
    tx.set(ctx.db.collection('publicEvents').doc(ev.eventCode),eventPreview(latest.data() as EventRecord,rooms.docs.map(d=>d.data() as SessionRecord)));
  });
}

export async function handleCloseEvent(ctx:KwikServerContext,principal:AuthPrincipal,opId:string,payload:Record<string,unknown>){
  const eventId=String(payload['eventId']??'').trim();
  if(!eventId||payload['acknowledge']!==true)throw new ApiError(400,OUTCOME_CODES.INVALID_REQUEST,'Confirm the event and review outstanding work.');
  const ref=ctx.db.collection('events').doc(eventId);
  const before=await ref.get();
  if(!before.exists)throw new ApiError(404,OUTCOME_CODES.NOT_FOUND,'Event not found.');
  await requireClubRole(ctx,principal.uid,before.get('clubId'),['owner','admin','lead']);
  const nowMs=ctx.clock.nowMs();
  await ctx.db.runTransaction(async tx=>{
    const [snap,rooms]=await Promise.all([tx.get(ref),tx.get(ctx.db.collection('sessions').where('eventId','==',eventId))]);
    const current=snap.data() as EventRecord;
    if(current.lifecycle==='closed')return;
    if(current.lifecycle!=='live'||current.revision!==payload['revision'])
      throw new ApiError(409,OUTCOME_CODES.REVISION_CONFLICT,'Reload the event before closing entry.');
    const next:EventRecord={...current,lifecycle:'closed',revision:current.revision+1,updatedAtMs:nowMs};
    const closed=rooms.docs.map(doc=>{
      const room=doc.data() as SessionRecord;
      if(room.status==='cancelled')return room;
      const changed={...room,status:'closed' as const,entryCloseAtMs:Math.min(nowMs,room.entryCloseAtMs),revision:(room.revision??0)+1};
      tx.set(doc.ref,changed);
      return changed;
    });
    tx.set(ref,next);
    tx.set(ctx.db.collection('publicEvents').doc(next.eventCode),eventPreview(next,closed));
  });
  await writeAuditRecord(ctx,{actorUid:principal.uid,clubId:before.get('clubId'),eventId,action:'closeEvent',resourceRef:'events/'+eventId,result:'ok'});
  return makeResponse({ok:true,code:OUTCOME_CODES.OK,operationId:opId,serverTimeMs:nowMs,message:'Entry closed. Previous approvals and eligible offline captures can still settle within their deadlines.'});
}

export async function handlePublishPolicy(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const evRef = ctx.db.collection('events').doc(eventId);
  const evSnap = await evRef.get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const sesQs = await ctx.db.collection('sessions').where('eventId', '==', eventId).get();
  const sessions = sesQs.docs.map((d) => d.data() as SessionRecord);

  const issues = validateEventAndSessionsPolicy({
    policy: ev.policy,
    sessions,
    verificationStatus: ev.verificationStatus,
    eventStartAtMs: ev.startAtMs,
    eventEndAtMs: ev.endAtMs,
  });
  const blockers = issues.filter((i) => i.severity === 'blocker');
  if (blockers.length > 0) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.INVALID_POLICY,
      operationId: opId,
      serverTimeMs: nowMs,
      message: blockers.map((b) => b.message).join(' '),
      data: { issues },
    });
  }

  const nextVersion = ev.activePolicyVersion + 1;
  const nextLifecycle = ev.rehearsal ? 'rehearsal' : 'live';
  const nextEv: EventRecord = {
    ...ev,
    activePolicyVersion: nextVersion,
    lifecycle: nextLifecycle,
    revision: ev.revision + 1,
    updatedAtMs: nowMs,
  };

  await ctx.db.runTransaction(async (tx) => {
    const current = await tx.get(evRef);
    const latest = await tx.getAll(...sesQs.docs.map(d=>d.ref));
    if (current.get('revision')!==ev.revision || ['cancelled','closed'].includes(current.get('lifecycle')) ||
        latest.some((doc,i)=>!doc.updateTime?.isEqual(sesQs.docs[i]!.updateTime!)))
      throw new ApiError(409,OUTCOME_CODES.CONFLICT,'Event changed. Refresh before publishing.');
    tx.set(evRef, nextEv);
    tx.set(ctx.db.collection('policyVersions').doc(`${eventId}_v${nextVersion}`), {
      eventId,
      version: nextVersion,
      ...ev.policy,
      publishedAtMs: nowMs,
      publishedByUid: principal.uid,
    });
    for (const s of sessions) {
      if (s.status !== 'cancelled') {
        tx.update(ctx.db.collection('sessions').doc(s.sessionId), {
          status: 'open',
          policyVersion: nextVersion,
        });
      }
    }
  });

  const updatedSes = sessions.map((s) => (s.status !== 'cancelled' ? { ...s, status: 'open' as const, policyVersion: nextVersion } : s));
  await writePublicPreview(ctx, nextEv, updatedSes);

  // K24: Notify existing active grant holders about policy change WITHOUT backfilling profile fields!
  const activeGrantsQs = await ctx.db
    .collection('grants')
    .where('eventId', '==', eventId)
    .where('status', '==', 'active')
    .get();
  const notifiedUids = new Set<string>();
  for (const gDoc of activeGrantsQs.docs) {
    const g = gDoc.data() as { subjectUid: string; policyVersion: number };
    if (g.policyVersion < nextVersion) {
      await gDoc.ref.update({ status: 'stale' });
      if (!notifiedUids.has(g.subjectUid)) {
        notifiedUids.add(g.subjectUid);
        await pushNotification(ctx, g.subjectUid, {
          kind: 'policy_change',
          title: `${ev.title} updated sharing policy (v${nextVersion})`,
          body: 'Review the updated requested fields before check-in. No new details are shared automatically.',
          targetRoute: `/events/${ev.eventCode}/prepare`,
        });
      }
    }
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId,
    action: 'publishPolicy',
    resourceRef: `policyVersions/${eventId}_v${nextVersion}`,
    result: 'ok',
    metadata: { version: nextVersion, warningCount: issues.length },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Policy v${nextVersion} published. Share event code ${ev.eventCode} ("Open this event on your phone").`,
    data: { event: nextEv, sessions: updatedSes, warnings: issues, eventLinkPath: `/e/${ev.eventCode}` },
  });
}

export async function handleCancelSession(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const sessionId = String(payload['sessionId'] ?? '').trim();
  const reason = String(payload['reason'] ?? 'Cancelled by organiser').trim();
  const sesRef = ctx.db.collection('sessions').doc(sessionId);
  const sesSnap = await sesRef.get();
  if (!sesSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Session not found.');
  const ses = sesSnap.data() as SessionRecord;
  await requireClubRole(ctx, principal.uid, ses.clubId, ['owner', 'admin', 'lead']);

  await sesRef.update({ status: 'cancelled', cancellationReason: reason, updatedAtMs: nowMs });

  // B11: Invalidate pending preparations & permits for the cancelled unit while keeping other sessions intact!
  const [grants, permits] = await Promise.all([
    ctx.db.collection('grants').where('sessionId', '==', sessionId).where('status', '==', 'active').get(),
    ctx.db.collection('offlinePermits').where('sessionId', '==', sessionId).where('status', '==', 'active').get(),
  ]);
  for (const d of grants.docs) await d.ref.update({ status: 'revoked', revokedAtMs: nowMs });
  for (const d of permits.docs) await d.ref.update({ status: 'revoked' });

  const evSnap = await ctx.db.collection('events').doc(ses.eventId).get();
  if (evSnap.exists) {
    const ev = evSnap.data() as EventRecord;
    const allSes = await ctx.db.collection('sessions').where('eventId', '==', ses.eventId).get();
    await writePublicPreview(ctx, ev, allSes.docs.map((d) => d.data() as SessionRecord));
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ses.clubId,
    eventId: ses.eventId,
    action: 'cancelSession',
    resourceRef: `sessions/${sessionId}`,
    result: 'ok',
    metadata: { revokedGrants: grants.size },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.CANCELLED,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Session "${ses.name}" cancelled. Earlier sessions and receipts remain intact.`,
    data: { sessionId, revokedGrants: grants.size, revokedPermits: permits.size },
  });
}

export async function handleImportRoster(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const sessionId = String(payload['sessionId'] ?? '').trim();
  const csvContent = String(payload['csv'] ?? '');
  const basisConfirmed = Boolean(payload['basisConfirmed']);
  const previewOnly = payload['previewOnly'] === true;

  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  if (sessionId && (await ctx.db.collection('sessions').doc(sessionId).get()).data()?.['eventId'] !== eventId) {
    throw new ApiError(400, OUTCOME_CODES.WRONG_SESSION, 'Select a session in this event.');
  }
  if (!basisConfirmed && !previewOnly) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Confirm the basis for importing existing registrations before committing.');
  }

  const parsed = parseSafeCsv(csvContent);
  if (parsed.rejectedReasons.length > 0) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.INVALID_REQUEST,
      operationId: opId,
      serverTimeMs: nowMs,
      message: parsed.rejectedReasons.join(' '),
      data: { rejectedReasons: parsed.rejectedReasons },
    });
  }

  const allowedHeaders = new Set(['registration_ref', 'name', 'email', 'roll_number', 'institution_key', 'seat_pool']);
  const extraCols = parsed.headers.filter((h) => !allowedHeaders.has(h.toLowerCase()));
  if (extraCols.length > 0) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.UNREQUESTED_FIELD,
      operationId: opId,
      serverTimeMs: nowMs,
      message: `Unapproved extra CSV column(s): ${extraCols.join(', ')}. Allowed: ${Array.from(allowedHeaders).join(', ')}.`,
      data: { extraCols },
    });
  }

  const idxOf = (col: string) => parsed.headers.findIndex((h) => h.toLowerCase() === col);
  const refIdx = idxOf('registration_ref');
  const emailIdx = idxOf('email');
  const rollIdx = idxOf('roll_number');
  const instIdx = idxOf('institution_key');
  const nameIdx = idxOf('name');
  const poolIdx = idxOf('seat_pool');

  const byRow = new Map<number, Record<string,unknown>>();
  const seenIdentity = new Map<string, number>();
  const duplicateGroups: { key: string; rows: number[] }[] = [];
  const rejectedRows: { rowNumber: number; reason: string }[] = [];
  const staged: Record<string, unknown>[] = [];

  for (let i = 0; i < parsed.rows.length; i += 1) {
    const r = parsed.rows[i] ?? [];
    const rowNum = i + 2;
    const extRef = (refIdx >= 0 ? r[refIdx] : '')?.trim() || `REG-${i + 1}`;
    const rawEmail = (emailIdx >= 0 ? r[emailIdx] : '')?.trim().toLowerCase() || '';
    const rawRoll = (rollIdx >= 0 ? r[rollIdx] : '') ?? '';
    const instKey = (instIdx >= 0 ? r[instIdx] : '')?.trim().toLowerCase() || ev.institutionKey;
    const rawName = (nameIdx >= 0 ? r[nameIdx] : '')?.trim() || '';
    const seatPool = (poolIdx >= 0 ? r[poolIdx] : '')?.trim() || 'general';

    if (rawName.startsWith('=')) {
      rejectedRows.push({ rowNumber: rowNum, reason: 'Formula-leading name rejected in roster import.' });
      continue;
    }

    const identities = ['ref:' + extRef, rawEmail && 'email:' + rawEmail, rawRoll && 'roll:' + instKey + ':' + normaliseRollForInstitution(rawRoll)].filter(Boolean);
    let isDuplicate = false;
    for (const rawKey of identities) {
      const identityKey = sha256Hex(rawKey);
      const prev = seenIdentity.get(identityKey);
      if (prev != null) {
        isDuplicate = true;
        const earlier = byRow.get(prev);
        if (earlier) earlier['status'] = 'duplicate_conflict';
        const g = duplicateGroups.find((x) => x.key === identityKey);
        if (g) g.rows.push(rowNum);
        else duplicateGroups.push({ key: identityKey, rows: [prev, rowNum] });
      } else {
        seenIdentity.set(identityKey, rowNum);
      }
    }

    staged.push({
      regId: `reg_${sha256Hex(`${eventId}|${extRef}`).slice(0, 16)}`,
      eventId,
      clubId: ev.clubId,
      sessionId,
      externalRef: extRef,
      expectedEmailHash: rawEmail ? sha256Hex(rawEmail) : null,
      rollNumberNorm: rawRoll ? normaliseRollForInstitution(rawRoll) : null,
      institutionKey: instKey,
      displayNameMasked: rawName ? `${rawName[0]}***` : 'Attendee',
      seatPool,
      status: isDuplicate ? 'duplicate_conflict' : 'eligible', // B10: never auto-merge!
      claimedByUid: null,
      cleanupAtMs: ev.endAtMs + ev.policy.retentionDays * 86_400_000,
    });
    byRow.set(rowNum, staged[staged.length-1]!);
  }

  // Email and roll can identify exactly the same set of duplicate rows.
  const uniqueGroups = [...new Map(duplicateGroups.map(g=>[g.rows.join(','),g])).values()];
  duplicateGroups.splice(0,duplicateGroups.length,...uniqueGroups);
  if (!previewOnly) {
    const entries = [...new Map(staged.map(item=>[String(item['regId']),item])).entries()];
    for (let start=0;start<entries.length;start+=200) {
      const group = entries.slice(start,start+200);
      await ctx.db.runTransaction(async tx=>{
        const docs = await tx.getAll(...group.map(([id])=>ctx.db.collection('registrations').doc(id)));
        docs.forEach((doc,i)=>{
          if (!doc.data()?.['claimedByUid']) tx.set(doc.ref,group[i]![1]);
        });
      });
    }
    const importId = `imp_${randomTokenBase64Url(6)}`;
    await ctx.db.collection('rosterImports').doc(importId).set({
      importId,
      eventId,
      clubId: ev.clubId,
      importedByUid: principal.uid,
      importedCount: staged.length,
      duplicateGroupCount: duplicateGroups.length,
      rejectedCount: rejectedRows.length,
      basisConfirmed: true,
      atMs: nowMs,
    });
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: previewOnly
      ? `Preview: ${staged.length} rows, ${duplicateGroups.length} duplicate group(s), ${rejectedRows.length} rejected.`
      : `Imported ${staged.length} registration(s). ${duplicateGroups.length} duplicate group(s) require lead resolution.`,
    data: {
      previewOnly,
      importedCount: staged.length,
      duplicateGroups,
      rejectedRows,
    },
  });
}

export async function handleCreateInvite(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const sessionIds = Array.isArray(payload['sessionIds']) ? payload['sessionIds'].map(String) : [];
  if (sessionIds.length === 0) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose at least one session for the volunteer shift.');
  const gateId = String(payload['gateId'] ?? 'main').trim();
  const gateLabel = String(payload['gateLabel'] ?? 'Main door').trim();
  const shiftLabel = String(payload['shiftLabel'] ?? 'Door shift').trim();
  const expiresAtMs = Number(payload['expiresAtMs'] ?? nowMs + 12 * 3600_000);

  if (!Number.isFinite(expiresAtMs) || expiresAtMs<=nowMs || sessionIds.length>100)
    throw new ApiError(400,OUTCOME_CODES.INVALID_REQUEST,'Check shift duration and session count.');
  const chosenSessions=await ctx.db.getAll(...sessionIds.map(id=>ctx.db.collection('sessions').doc(id)));
  for (const snap of chosenSessions) {
    const session=snap.data() as SessionRecord | undefined;
    if (!session || session.eventId!==eventId || ['closed','cancelled'].includes(session.status))
      throw new ApiError(403,OUTCOME_CODES.WRONG_SESSION,'Choose an active session for this event.');
    if (!session.gates.some(g=>g.gateId===gateId)) throw new ApiError(403,OUTCOME_CODES.WRONG_GATE,'Choose a gate in this session.');
  }

  const shortCode = generateShortInviteCode();
  const linkToken = randomTokenBase64Url(18);
  const inviteId = `inv_${randomTokenBase64Url(6)}`;
  const codeHash = sha256Hex(`short:${shortCode}`);
  const tokenHash = sha256Hex(`link:${linkToken}`);

  const baseDoc = {
    inviteId,
    eventId,
    clubId: ev.clubId,
    sessionIds,
    gateId,
    gateLabel,
    shiftLabel,
    expiresAtMs,
    status: 'active',
    redeemedByUid: null,
    createdByUid: principal.uid,
    createdAtMs: nowMs,
    rehearsal: ev.rehearsal,
  };

  await ctx.db.runTransaction(async (tx) => {
    tx.set(ctx.db.collection('invites').doc(codeHash), { ...baseDoc, kind: 'short' });
    tx.set(ctx.db.collection('invites').doc(tokenHash), { ...baseDoc, kind: 'link' });
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'One-use volunteer invite created. You must still approve the helper after they redeem it.',
    data: {
      inviteId,
      shortCode,
      inviteLinkToken: linkToken,
      qrPayload: `kwik-invite:${shortCode}`,
      expiresAtMs,
      shiftLabel,
      gateLabel,
    },
  });
}

export async function handleRotateInvite(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const inviteId = String(payload['inviteId'] ?? '').trim();
  const qs = await ctx.db.collection('invites').where('inviteId', '==', inviteId).get();
  if (qs.empty) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Invite not found.');
  const first = qs.docs[0]!.data() as Record<string, unknown>;
  await requireClubRole(ctx, principal.uid, String(first['clubId']), ['owner', 'admin', 'lead']);

  // B05: Revoke previous unclaimed invite codes before creating a fresh one!
  for (const d of qs.docs) {
    if (d.data()['status'] === 'active') {
      await d.ref.update({ status: 'rotated', rotatedAtMs: nowMs });
    }
  }
  return handleCreateInvite(ctx, principal, opId, {
    eventId: first['eventId'],
    sessionIds: first['sessionIds'],
    gateId: first['gateId'],
    gateLabel: first['gateLabel'],
    shiftLabel: first['shiftLabel'],
    expiresAtMs: nowMs + 12 * 3600_000,
  });
}

export async function handleJoinShift(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  deviceId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await enforceRateLimit(ctx, `joinShift:${principal.uid}`, 10, 5 * 60_000);

  const shortCode = typeof payload['shortCode'] === 'string' ? payload['shortCode'].trim().toUpperCase().replace(/^KWIK-INVITE:/, '') : '';
  const linkToken = typeof payload['inviteLinkToken'] === 'string' ? payload['inviteLinkToken'].trim() : '';
  const chosenName = String(payload['chosenName'] ?? principal.displayName ?? 'Volunteer').trim();

  if (!shortCode && !linkToken) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter a 6-character invite code or open an invite link.');
  }

  const hash = linkToken ? sha256Hex(`link:${linkToken}`) : sha256Hex(`short:${shortCode}`);
  const invRef = ctx.db.collection('invites').doc(hash);

  const result = await ctx.db.runTransaction(async (tx) => {
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists) {
      throw new ApiError(404, OUTCOME_CODES.INVITE_INVALID, 'Invite code not found or no longer valid.');
    }
    const inv = invSnap.data() as {
      inviteId: string;
      eventId: string;
      clubId: string;
      sessionIds: string[];
      gateId: string;
      gateLabel: string;
      shiftLabel: string;
      expiresAtMs: number;
      status: string;
      rehearsal: boolean;
    };
    if (inv.status === 'redeemed') {
      throw new ApiError(409, OUTCOME_CODES.INVITE_ALREADY_USED, 'This invite was already used by someone else.');
    }
    if (inv.status !== 'active' || inv.expiresAtMs <= nowMs) {
      throw new ApiError(409, OUTCOME_CODES.INVITE_INVALID, 'This invite has expired or been rotated.');
    }

    const evSnap = await tx.get(ctx.db.collection('events').doc(inv.eventId));
    const ev = evSnap.data() as EventRecord;
    const siblingQs = await tx.get(ctx.db.collection('invites').where('inviteId', '==', inv.inviteId));
    for (const sDoc of siblingQs.docs) {
      tx.update(sDoc.ref, { status: 'redeemed', redeemedByUid: principal.uid, redeemedAtMs: nowMs });
    }

    const assignmentId = `asg_${randomTokenBase64Url(8)}`;
    const assignment: AssignmentRecord = {
      assignmentId,
      eventId: inv.eventId,
      eventTitle: ev.title,
      clubId: ev.clubId,
      clubName: ev.clubName,
      sessionIds: inv.sessionIds,
      gateId: inv.gateId,
      gateLabel: inv.gateLabel,
      operatorUid: principal.uid,
      operatorDisplayName: chosenName,
      deviceId,
      shiftLabel: inv.shiftLabel,
      status: 'pending', // Requires explicit lead approval (O04)!
      startsAtMs: ev.startAtMs - 30 * 60_000,
      endsAtMs: ev.endAtMs + 60 * 60_000,
      settlementDeadlineMs: ev.endAtMs + ev.policy.settlementGraceHours * 3600_000,
      lastContactAtMs: nowMs,
      lastPendingCount: 0,
      closeoutAcknowledgedAtMs: null,
      rehearsal: inv.rehearsal,
      offlineAllowed: ev.policy.offlineAllowed,
      offlineMode: ev.policy.offlineMode,
      policyVersion: ev.activePolicyVersion,
    };

    tx.set(ctx.db.collection('assignments').doc(assignmentId), assignment);
    return assignment;
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: result.clubId,
    eventId: result.eventId,
    action: 'joinShift',
    resourceRef: `assignments/${result.assignmentId}`,
    result: 'pending_lead_approval',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Request sent to the event lead. You can scan once approved.',
    data: { assignment: result },
  });
}

export async function handleApproveShift(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const ref = ctx.db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Assignment not found.');
  const asg = snap.data() as AssignmentRecord;
  await requireClubRole(ctx, principal.uid, asg.clubId, ['owner', 'admin', 'lead']);
  if (asg.status === 'revoked') {
    throw new ApiError(409, OUTCOME_CODES.SHIFT_REVOKED, 'This shift was revoked and cannot be reactivated.');
  }
  await ref.update({ status: 'active', approvedByUid: principal.uid, approvedAtMs: nowMs });
  await ctx.db.collection('deviceReports').doc(`${asg.eventId}_${assignmentId}`).set({
    assignmentId,
    eventId: asg.eventId,
    operatorDisplayName: asg.operatorDisplayName,
    shiftLabel: asg.shiftLabel,
    gateLabel: asg.gateLabel,
    status: 'active',
    lastContactAtMs: nowMs,
    lastPendingCount: 0,
    closeoutAcknowledgedAtMs: null,
    lostFlagged: false,
  });
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `${asg.operatorDisplayName} approved for ${asg.gateLabel}.`,
    data: { assignmentId, status: 'active' },
  });
}

export async function handleRevokeShift(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const lostDevice = Boolean(payload['lostDevice']);
  const ref = ctx.db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Assignment not found.');
  const asg = snap.data() as AssignmentRecord;
  await requireClubRole(ctx, principal.uid, asg.clubId, ['owner', 'admin', 'lead']);

  await ref.update({ status: 'revoked', revokedByUid: principal.uid, revokedAtMs: nowMs, lostFlagged: lostDevice });
  await ctx.db.collection('deviceReports').doc(`${asg.eventId}_${assignmentId}`).set(
    {
      status: 'revoked',
      lostFlagged: lostDevice,
      revokedAtMs: nowMs,
    },
    { merge: true }
  );

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: asg.clubId,
    eventId: asg.eventId,
    action: lostDevice ? 'revokeShiftLostDevice' : 'revokeShift',
    resourceRef: `assignments/${assignmentId}`,
    result: 'ok',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.SHIFT_REVOKED,
    operationId: opId,
    serverTimeMs: nowMs,
    message: lostDevice
      ? 'Device revoked and marked missing. Any unsent offline captures on that phone remain uncertain.'
      : 'Shift access revoked immediately on the server. Note: an offline phone may not know until it reconnects.',
    data: { assignmentId, status: 'revoked', lostFlagged: lostDevice },
  });
}

export async function handleHeartbeatDevice(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const pendingCount = Math.max(0, Number(payload['pendingCount'] ?? 0));
  const ref = ctx.db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Assignment not found.');
  const asg = snap.data() as AssignmentRecord;
  if (asg.operatorUid !== principal.uid) throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Not your shift.');

  await ref.update({ lastContactAtMs: nowMs, lastPendingCount: pendingCount });
  await ctx.db.collection('deviceReports').doc(`${asg.eventId}_${assignmentId}`).set(
    { lastContactAtMs: nowMs, lastPendingCount: pendingCount, status: asg.status },
    { merge: true }
  );
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Heartbeat recorded.',
    data: { serverTimeMs: nowMs, assignmentStatus: asg.status, policyVersion: asg.policyVersion },
  });
}

export async function handleCloseShift(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const assignmentId = String(payload['assignmentId'] ?? '').trim();
  const pendingCount = Math.max(0, Number(payload['pendingCount'] ?? 0));
  const ref = ctx.db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Assignment not found.');
  const asg = snap.data() as AssignmentRecord;
  if (asg.operatorUid !== principal.uid) {
    await requireClubRole(ctx, principal.uid, asg.clubId, ['owner', 'admin', 'lead']);
  }

  await ref.update({
    status: asg.status === 'revoked' ? 'revoked' : 'closed',
    lastContactAtMs: nowMs,
    lastPendingCount: pendingCount,
    closeoutAcknowledgedAtMs: nowMs,
  });
  await ctx.db.collection('deviceReports').doc(`${asg.eventId}_${assignmentId}`).set(
    {
      status: asg.status === 'revoked' ? 'revoked' : 'closed',
      lastContactAtMs: nowMs,
      lastPendingCount: pendingCount,
      closeoutAcknowledgedAtMs: nowMs,
    },
    { merge: true }
  );

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message:
      pendingCount > 0
        ? `Shift handoff acknowledged with ${pendingCount} unsent item(s) still on device.`
        : 'Shift closed and acknowledged with zero pending items.',
  });
}

export async function handleListEventStaff(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  eventId: string,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const [asgQs, sesQs] = await Promise.all([
    ctx.db.collection('assignments').where('eventId', '==', eventId).get(),
    ctx.db.collection('sessions').where('eventId', '==', eventId).get(),
  ]);
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Event staff loaded.',
    data: {
      event: ev,
      sessions: sesQs.docs.map((d) => d.data() as SessionRecord),
      assignments: asgQs.docs.map((d) => d.data() as AssignmentRecord),
    },
  });
}

/**
 * Control room & final report (O05, O07, C10, D10).
 * - Strictly separates faculty reviewer aggregate view (no PII, no row drill-down!).
 * - Suppresses small groups (<5) when presenting aggregate-only data.
 * - Flags missing device closeout acknowledgements even if last reported pending was 0 (C10)!
 */
export async function handleGetEventReport(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  eventId: string,
  sessionFilter: string | null,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  const role = await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead', 'reviewer']);

  const [attQs, sesQs, reqQs, caseQs, jobQs, asgQs, attAttemptsQs] = await Promise.all([
    ctx.db.collection('attendance').where('eventId', '==', eventId).get(),
    ctx.db.collection('sessions').where('eventId', '==', eventId).get(),
    ctx.db.collection('requests').where('eventId', '==', eventId).get(),
    ctx.db.collection('cases').where('eventId', '==', eventId).get(),
    ctx.db.collection('exportJobs').where('eventId', '==', eventId).get(),
    ctx.db.collection('assignments').where('eventId', '==', eventId).get(),
    ctx.db.collection('attempts').where('eventId', '==', eventId).get(),
  ]);

  const allSessions = sesQs.docs.map((d) => d.data() as SessionRecord);
  const cancelledSessionIds = new Set(allSessions.filter((s) => s.status === 'cancelled').map((s) => s.sessionId));

  const attDocs = attQs.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((a) => !sessionFilter || a['sessionId'] === sessionFilter);

  const distinctPeople = new Set(attDocs.map((a) => String(a['subjectUid']))).size;
  const assistedRecords = attDocs.filter((a) => a['subjectKind'] === 'assisted').length;
  const reqDocs = reqQs.docs.map((d) => d.data() as Record<string, unknown>).filter((r) => !sessionFilter || r['sessionId'] === sessionFilter);
  const pendingApprovals = reqDocs.filter((r) => r['status'] === 'pending' && Number(r['deadlineAtMs'])>nowMs).length;
  const declined = reqDocs.filter((r) => r['status'] === 'declined').length;
  const expired = reqDocs.filter((r) => r['status'] === 'expired' || (r['status']==='pending' && Number(r['deadlineAtMs'])<=nowMs)).length;

  const attempts = attAttemptsQs.docs.map((d) => d.data() as Record<string, unknown>).filter((a) => !sessionFilter || a['sessionId'] === sessionFilter);
  const duplicates = attempts.filter((a) => a['code'] === OUTCOME_CODES.ALREADY_CHECKED_IN).length;
  const rejected = attempts.filter(
    (a) =>
      a['code'] === OUTCOME_CODES.INVALID_CODE ||
      a['code'] === OUTCOME_CODES.SESSION_FULL ||
      a['code'] === OUTCOME_CODES.WRONG_SESSION ||
      a['code'] === OUTCOME_CODES.SCHEDULE_CONFLICT
  ).length;

  const openCases = caseQs.docs.filter((d) => {
    const st = String(d.data()['status']);
    return st === 'open' || st === 'in_review' || st === 'app_removed_club_pending';
  }).length;
  const correctionsApproved = caseQs.docs.filter((d) => d.data()['type'] === 'correction' && d.data()['status'] === 'approved').length;

  const jobs = jobQs.docs.map((d) => d.data() as Record<string, unknown>);
  const pendingJobs = jobs.filter((j) => j['status'] === 'pending' || j['status'] === 'leased' || j['status'] === 'paused');
  const failedJobs = jobs.filter((j) => j['status'] === 'failed' || j['status'] === 'quarantined');
  const oldestPendingMs =
    pendingJobs.length > 0 ? Math.min(...pendingJobs.map((j) => Number(j['createdAtMs'] ?? nowMs))) : null;

  const devices: DeviceReportSummary[] = asgQs.docs.map((d) => {
    const a = d.data() as AssignmentRecord & { lostFlagged?: boolean };
    const missingCloseout = a.status !== 'pending' && a.closeoutAcknowledgedAtMs == null;
    return {
      assignmentId: a.assignmentId,
      operatorDisplayName: a.operatorDisplayName,
      shiftLabel: a.shiftLabel,
      gateLabel: a.gateLabel,
      status: a.status,
      lastContactAtMs: a.lastContactAtMs,
      lastPendingCount: a.lastPendingCount ?? 0,
      closeoutAcknowledgedAtMs: a.closeoutAcknowledgedAtMs,
      missingCloseout,
      lostFlagged: Boolean(a.lostFlagged),
    };
  });

  const activeDevices = devices.filter((d) => d.status !== 'pending');
  const reportedSinceClose = activeDevices.filter((d) => d.closeoutAcknowledgedAtMs != null).length;
  const lastReportedOfflinePending = activeDevices.reduce((acc, d) => acc + (d.lastPendingCount || 0), 0);

  const provisionalReasons: string[] = [];
  if (lastReportedOfflinePending>0) provisionalReasons.push('One or more devices last reported unsent scans.');
  if (pendingApprovals > 0) provisionalReasons.push(`${pendingApprovals} approval(s) still awaiting attendee decision.`);
  if (openCases > 0) provisionalReasons.push(`${openCases} review case(s) remain open.`);
  if (activeDevices.some((d) => d.missingCloseout || d.lostFlagged)) {
    provisionalReasons.push('Not all devices have acknowledged closeout (missing or lost devices remain uncertain).');
  }
  if (pendingJobs.length > 0 || failedJobs.length > 0) {
    provisionalReasons.push('External export delivery still has pending or failed items.');
  }

  // Certificate eligibility count excludes cancelled sessions (B11) and checks duration if required
  const nonCancelledBySubject = new Map<string, Set<string>>();
  for (const a of attDocs) {
    const sid = String(a['sessionId']);
    if (cancelledSessionIds.has(sid)) continue;
    const ses = allSessions.find((s) => s.sessionId === sid);
    if (ses?.requireDurationForCertificate && ses.minDurationMinutes != null) {
      const visitsQs = await ctx.db.collection('visits').where('attendanceId', '==', String(a['attendanceId'])).get();
      const dur = computeAttendedDuration(visitsQs.docs.map((v) => v.data() as { entryAtMs: number; exitAtMs: number | null }));
      if (dur.incompleteExitCount > 0 || dur.totalSeconds < ses.minDurationMinutes * 60) continue;
    }
    const uid = String(a['subjectUid']);
    const set = nonCancelledBySubject.get(uid) ?? new Set<string>();
    set.add(sid);
    nonCancelledBySubject.set(uid, set);
  }
  const certEligibleCount = Array.from(nonCancelledBySubject.values()).filter(
    (s) => s.size >= Math.max(1, ev.policy.certificateMinSessions)
  ).length;

  // D10: Faculty reviewer gets aggregates ONLY — zero records, zero devices, small-group suppression!
  if (role === 'reviewer') {
    const suppressedSmallGroup = distinctPeople > 0 && distinctPeople < 5;
    const report: EventReport = {
      eventId: ev.eventId,
      eventTitle: ev.title,
      sessionId: sessionFilter,
      generatedAtMs: nowMs,
      isProvisional: provisionalReasons.length > 0,
      provisionalReasons,
      roleScope: 'reviewer_aggregate',
      suppressedSmallGroup,
      counts: {
        confirmedDistinctPeople: suppressedSmallGroup ? 0 : distinctPeople,
        sessionEntries: suppressedSmallGroup ? 0 : attDocs.length,
        pendingApprovals,
        lastReportedOfflinePending,
        duplicates,
        declined,
        expired,
        rejected,
        unresolvedReviews: openCases,
        assistedRecords,
        correctionsApproved,
        exportDelivered: attDocs.filter((a) => a['exportStatus'] === 'delivered').length,
        exportPending: pendingJobs.length,
        exportFailed: failedJobs.length,
        oldestExportAgeSeconds: oldestPendingMs != null ? Math.floor((nowMs - oldestPendingMs) / 1000) : null,
        devicesReportedSinceClose: reportedSinceClose,
        devicesTotalAssigned: activeDevices.length,
      },
      certificateEligibleCount: suppressedSmallGroup ? 0 : certEligibleCount,
    };
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: suppressedSmallGroup
        ? 'Aggregate view loaded. Counts below 5 are suppressed for privacy.'
        : 'Aggregate report loaded (individual records restricted).',
      data: { report },
    });
  }

  // Lead/Admin/Owner receives authorised snapshot projection within retention
  const records = [];
  for (const att of attDocs) {
    const snapId = String(att['snapshotId'] ?? '');
    const snapDoc = snapId ? await ctx.db.collection('snapshots').doc(snapId).get() : null;
    const snapData = snapDoc?.exists ? (snapDoc.data() as Record<string, unknown>) : null;
    const expiredRetention = Number(att['retentionUntilMs'] ?? nowMs + 1) <= nowMs;
    records.push({
      ...att,
      approvedValues: snapData && !snapData['redacted'] && !expiredRetention ? snapData['values'] : {},
      affiliationSummary: snapData?.['affiliationSummary'] ?? null,
    });
  }

  const report: EventReport = {
    eventId: ev.eventId,
    eventTitle: ev.title,
    sessionId: sessionFilter,
    generatedAtMs: nowMs,
    isProvisional: provisionalReasons.length > 0,
    provisionalReasons,
    roleScope: 'lead',
    counts: {
      confirmedDistinctPeople: distinctPeople,
      sessionEntries: attDocs.length,
      pendingApprovals,
      lastReportedOfflinePending,
      duplicates,
      declined,
      expired,
      rejected,
      unresolvedReviews: openCases,
      assistedRecords,
      correctionsApproved,
      exportDelivered: attDocs.filter((a) => a['exportStatus'] === 'delivered').length,
      exportPending: pendingJobs.length,
      exportFailed: failedJobs.length,
      oldestExportAgeSeconds: oldestPendingMs != null ? Math.floor((nowMs - oldestPendingMs) / 1000) : null,
      devicesReportedSinceClose: reportedSinceClose,
      devicesTotalAssigned: activeDevices.length,
    },
    devices,
    records: records as unknown as EventReport['records'],
    certificateEligibleCount: certEligibleCount,
  };

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: report.isProvisional ? 'Provisional report loaded.' : 'Final report loaded.',
    data: { report },
  });
}

export async function handleSetEmergencyPause(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const clubId = String(payload['clubId'] ?? '').trim();
  await requireClubRole(ctx, principal.uid, clubId, ['owner', 'admin']);
  const paused = Boolean(payload['scanningPaused']);
  const reason = String(payload['pauseReason'] ?? 'Scanning paused for incident check. Use the staffed help desk.');

  await ctx.db.collection('systemState').doc('controls').set(
    {
      scanningPaused: paused,
      pauseReason: reason,
      updatedAtMs: nowMs,
      updatedByUid: principal.uid,
    },
    { merge: true }
  );

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId,
    action: paused ? 'emergencyPauseOn' : 'emergencyPauseOff',
    resourceRef: 'systemState/controls',
    result: 'ok',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: paused ? 'Global scanning paused. Existing receipts remain readable.' : 'Scanning resumed.',
    data: { scanningPaused: paused },
  });
}
