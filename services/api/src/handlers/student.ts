import {
  DISCLOSABLE_FIELD_IDS,
  FIELD_CATALOGUE,
  formatPresentationEnvelope,
  NOTICE_VERSION,
  OUTCOME_CODES,
  parseEventDiscoveryCode,
  SHARING_PRESET_FIELDS,
  type AcademicExceptionType,
  type AffiliationRecord,
  type DisclosableFieldId,
  type EventRecord,
  type ProfileRecord,
  type PublicEventPreview,
  type SessionRecord,
  type SharingDefaults,
} from '@kwik/contracts';
import {
  buildAcademicSummary,
  resolveApprovedProjection,
  validateBio,
  validateContactEmail,
  validateDisplayName,
  validatePhone,
  validateRollNumber,
} from '@kwik/domain';
import { randomTokenBase64Url, sha256Hex } from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  makeResponse,
  requireRecentAuth,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';

export const GENERAL_PRESENTATION_TTL_MS = 60_000;
export const GENERAL_PRESENTATION_GRACE_MS = 15_000; // B04 small overlap for camera races
const MAX_ACTIVE_PRESENTATIONS_PER_USER = 5;

export async function handleGetProfile(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const [profSnap, affSnap, accSnap] = await Promise.all([
    ctx.db.collection('profiles').doc(principal.uid).get(),
    ctx.db.collection('profiles').doc(principal.uid).collection('affiliations').get(),
    ctx.db.collection('accounts').doc(principal.uid).get(),
  ]);

  const affiliations = affSnap.docs.map((d) => d.data() as AffiliationRecord);
  const profile: ProfileRecord | null = profSnap.exists
    ? { ...(profSnap.data() as ProfileRecord), affiliations }
    : null;

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: profile ? 'Profile loaded.' : 'No profile yet. Complete your pass setup.',
    data: {
      profile,
      account: accSnap.exists
        ? accSnap.data()
        : { uid: principal.uid, loginEmail: principal.email, emailVerified: principal.emailVerified },
    },
  });
}

export async function handleSaveProfile(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const displayName = String(payload['displayName'] ?? '');
  const contactEmail = String(payload['contactEmail'] ?? '');
  const phone = String(payload['phone'] ?? '');
  const phoneCountry = String(payload['phoneCountry'] ?? '+91');
  const bio = String(payload['bio'] ?? '');

  const errors: { field: string; message: string }[] = [];
  const nameErr = validateDisplayName(displayName);
  if (nameErr) errors.push(nameErr);
  const emailErr = validateContactEmail(contactEmail);
  if (emailErr) errors.push(emailErr);
  const phoneErr = validatePhone(phone);
  if (phoneErr) errors.push(phoneErr);
  const bioErr = validateBio(bio);
  if (bioErr) errors.push(bioErr);

  if (errors.length > 0) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.INVALID_REQUEST,
      operationId: opId,
      serverTimeMs: nowMs,
      message: errors.map((e) => e.message).join(' '),
      data: { fieldErrors: errors },
    });
  }

  const defaultsIn = (payload['defaults'] ?? {}) as Partial<SharingDefaults>;
  const preset =
    defaultsIn.preset === 'name_only' ||
    defaultsIn.preset === 'name_and_email' ||
    defaultsIn.preset === 'academic' ||
    defaultsIn.preset === 'custom'
      ? defaultsIn.preset
      : 'name_and_email';

  const rawSelected = Array.isArray(defaultsIn.selectedFields)
    ? (defaultsIn.selectedFields.filter((f) =>
        (DISCLOSABLE_FIELD_IDS as readonly string[]).includes(String(f))
      ) as DisclosableFieldId[])
    : preset === 'custom'
      ? (['name'] as DisclosableFieldId[])
      : [...SHARING_PRESET_FIELDS[preset]];

  const askBeforeSharing = defaultsIn.askBeforeSharing !== false;
  const defaultAffiliationId =
    payload['defaultAffiliationId'] === null || typeof payload['defaultAffiliationId'] === 'string'
      ? (payload['defaultAffiliationId'] as string | null)
      : undefined;

  const profRef = ctx.db.collection('profiles').doc(principal.uid);
  const accRef = ctx.db.collection('accounts').doc(principal.uid);

  const saved = await ctx.db.runTransaction(async (tx) => {
    const [profSnap, accSnap] = await Promise.all([tx.get(profRef), tx.get(accRef)]);
    const prev = profSnap.exists ? (profSnap.data() as ProfileRecord) : null;
    const nextRev = (prev?.profileRevision ?? 0) + 1;

    // A02: Switching defaultAffiliationId or editing profile does NOT rewrite historical snapshots!
    if (typeof payload['profileRevision'] === 'number' && payload['profileRevision'] !== (prev?.profileRevision ?? 0)) {
      throw new ApiError(409, OUTCOME_CODES.CONFLICT, 'Your profile changed on another device. Reload it before saving.');
    }
    const nextProfile: ProfileRecord = {
      ...prev,
      uid: principal.uid,
      displayName: displayName.trim(),
      contactEmail: contactEmail.trim(),
      contactEmailVerified: prev && prev.contactEmail === contactEmail.trim() ? prev.contactEmailVerified : false,
      phone: phone.trim(),
      phoneCountry: phoneCountry.trim() || '+91',
      phoneVerified: prev && prev.phone === phone.trim() ? prev.phoneVerified : false,
      bio,
      defaults: {
        preset,
        selectedFields: rawSelected,
        askBeforeSharing,
      },
      defaultAffiliationId: defaultAffiliationId !== undefined ? defaultAffiliationId : prev?.defaultAffiliationId ?? null,
      profileRevision: nextRev,
      updatedAtMs: nowMs,
    };

    tx.set(profRef, nextProfile);
    if (!accSnap.exists) {
      tx.set(accRef, {
        uid: principal.uid,
        loginEmail: principal.email,
        securityVersion: 1,
        lifecycle: 'active',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    } else {
      tx.update(accRef, { updatedAtMs: nowMs });
    }
    return { nextProfile, prevDefaults: prev?.defaults ?? null };
  });

  // Section 06 S05: Reducing default sharing invalidates affected active prepared approvals!
  let invalidatedGrants = 0;
  if (saved.prevDefaults) {
    const prevSet = new Set(saved.prevDefaults.selectedFields);
    const nextSet = new Set(saved.nextProfile.defaults.selectedFields);
    const reduced = Array.from(prevSet).filter((f) => !nextSet.has(f));
    if (reduced.length > 0) {
      const activeGrants = await ctx.db
        .collection('grants')
        .where('subjectUid', '==', principal.uid)
        .where('status', '==', 'active')
        .get();
      for (const gDoc of activeGrants.docs) {
        const g = gDoc.data() as { approvedFields: DisclosableFieldId[] };
        if (g.approvedFields.some((f) => reduced.includes(f))) {
          await gDoc.ref.update({ status: 'revoked', revokedAtMs: nowMs });
          invalidatedGrants += 1;
        }
      }
    }
  }

  // Flag any currently pending manual requests so student refreshes preview before approving (S07)
  const pendingInboxes = await ctx.db
    .collection('inboxProjections')
    .doc(principal.uid)
    .collection('items')
    .where('status', '==', 'pending')
    .get();
  for (const doc of pendingInboxes.docs) {
    await doc.ref.update({ profileChangedSinceCreate: true });
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'saveProfile',
    resourceRef: `profiles/${principal.uid}`,
    result: 'ok',
    metadata: { profileRevision: saved.nextProfile.profileRevision, invalidatedGrants },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message:
      invalidatedGrants > 0
        ? `Saved. ${invalidatedGrants} prepared approval(s) were cancelled because your sharing settings narrowed.`
        : 'Pass details saved for future events. Earlier event receipts stay unchanged.',
    data: { profile: saved.nextProfile, invalidatedGrants },
  });
}

export async function handleManageAffiliation(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const mode = String(payload['mode'] ?? 'upsert');
  const affCol = ctx.db.collection('profiles').doc(principal.uid).collection('affiliations');

  const profRef = ctx.db.collection('profiles').doc(principal.uid);
  const checkRevision=(revision:number)=>{
    if (payload['profileRevision']!=null && revision!==payload['profileRevision'])
      throw new ApiError(409,OUTCOME_CODES.REVISION_CONFLICT,'Your profile changed elsewhere. Reload it before saving.');
  };
  if (mode==='delete' || mode==='select') {
    const id=String(payload['id']??'').trim();
    if (!id || id.includes('/')) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose a college record.');
    const remove=mode==='delete';
    await ctx.db.runTransaction(async tx=>{
      const [aff,profile]=await Promise.all([tx.get(affCol.doc(id)),tx.get(profRef)]);
      if(!aff.exists||!profile.exists)throw new ApiError(404,OUTCOME_CODES.NOT_FOUND,'College record unavailable.');
      const revision=Number(profile.get('profileRevision')??0);
      checkRevision(revision);
      if(remove)tx.delete(aff.ref);
      tx.update(profRef,{profileRevision:revision+1,updatedAtMs:nowMs,
        defaultAffiliationId:remove?(profile.get('defaultAffiliationId')===id?null:profile.get('defaultAffiliationId')??null):id});
    });
    return makeResponse({ok:true,code:OUTCOME_CODES.OK,operationId:opId,serverTimeMs:nowMs,
      message:remove?'Affiliation removed. Earlier receipts remain intact.':'Default college changed. Review prepared passes before use.'});
  }

  const isVisitor = Boolean(payload['isVisitor']);
  if(isVisitor)payload={isVisitor:true,makeDefault:payload['makeDefault'],id:payload['id'],profileRevision:payload['profileRevision']};
  const institutionKey = isVisitor ? 'visitor' : String(payload['institutionKey'] ?? '').trim().toLowerCase();
  const institutionName = isVisitor ? 'External visitor' : String(payload['institutionName'] ?? '').trim();
  const campus = String(payload['campus'] ?? '').trim();
  const rollNumber = String(payload['rollNumber'] ?? ''); // Preserve exact zeros, case, slashes!
  const branch = String(payload['branch'] ?? '').trim();
  const year = String(payload['year'] ?? '').trim();

  if (!isVisitor && (!institutionKey || !institutionName)) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Select your college or choose visitor mode.');
  }
  const rollErr = validateRollNumber(rollNumber);
  if (rollErr) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, rollErr.message);

  // Never give an unverified user-entered college an official verified badge (S03)
  const instDoc = !isVisitor ? await ctx.db.collection('institutions').doc(institutionKey).get() : null;
  const knownInst = Boolean(instDoc?.exists && instDoc.data()?.['verified'] === true);

  const id = typeof payload['id'] === 'string' && payload['id'].trim() ? payload['id'].trim() : `aff_${randomTokenBase64Url(6)}`;
  const degree = typeof payload['degree'] === 'string' ? payload['degree'].trim() : undefined;
  const department = typeof payload['department'] === 'string' ? payload['department'].trim() : branch || undefined;
  const programme = typeof payload['programme'] === 'string' ? payload['programme'].trim() : undefined;
  const semester = typeof payload['semester'] === 'string' ? payload['semester'].trim() : undefined;
  const division = typeof payload['division'] === 'string' ? payload['division'].trim() : undefined;
  const section = typeof payload['section'] === 'string' ? payload['section'].trim() : undefined;
  const sectionPendingReview = Boolean(section && /unlisted/i.test(section));
  const batch = typeof payload['batch'] === 'string' ? payload['batch'].trim() : undefined;
  const labGroup = typeof payload['labGroup'] === 'string' ? payload['labGroup'].trim() : undefined;
  const joiningYear = typeof payload['joiningYear'] === 'number' ? payload['joiningYear'] : null;
  const expectedGraduationYear = typeof payload['expectedGraduationYear'] === 'number' ? payload['expectedGraduationYear'] : null;
  const exceptionType = (typeof payload['exceptionType'] === 'string' ? payload['exceptionType'] : 'none') as AcademicExceptionType;
  const termLabel = typeof payload['termLabel'] === 'string' ? payload['termLabel'].trim() : undefined;

  const record=await ctx.db.runTransaction(async tx=>{
  const [existingAffSnap,profile]=await Promise.all([tx.get(affCol.doc(id)),tx.get(profRef)]);
  const revision=Number(profile.get('profileRevision')??0);
  checkRevision(revision);
  if(existingAffSnap.exists && existingAffSnap.get('institutionKey')!==institutionKey)
    throw new ApiError(409,OUTCOME_CODES.CONFLICT,'Add a separate affiliation for a different college.');
  const prevAff = existingAffSnap.exists ? (existingAffSnap.data() as AffiliationRecord) : null;

  const record: AffiliationRecord = {
    id,
    institutionKey,
    institutionName: knownInst ? String(instDoc!.data()!['name']) : institutionName,
    campus: campus || (knownInst ? String(instDoc!.data()!['campus'] ?? '') : ''),
    rollSchemeKey: knownInst ? String(instDoc!.data()!['rollSchemeKey'] ?? `${institutionKey}-inst-wide-v1`) : `${institutionKey}-inst-wide-v1`,
    rollNumber: rollNumber.trim(),
    branch: branch || department || '',
    year,
    degree,
    department,
    programme,
    joiningYear,
    expectedGraduationYear,
    batch,
    semester,
    division,
    section,
    sectionPendingReview,
    labGroup,
    exceptionType,
    termLabel,
    termHistory: prevAff?.termHistory ?? [],
    // Keep verified status ONLY if roll/institution didn't change and server previously verified it!
    verified: Boolean(prevAff?.verified && prevAff.rollNumber === rollNumber.trim() && prevAff.institutionKey === institutionKey),
    verificationState: prevAff?.verified && prevAff.rollNumber === rollNumber.trim() && prevAff.institutionKey === institutionKey
      ? 'verified'
      : 'unverified',
    evidenceRef: prevAff?.verified && prevAff.rollNumber === rollNumber.trim() ? prevAff.evidenceRef : null,
    isVisitor,
    updatedAtMs: nowMs,
  };
  record.classLabel = buildAcademicSummary(record).classLabel;

  tx.set(affCol.doc(id),{...record,
    verifiedRollClaimDigest:existingAffSnap.get('verifiedRollClaimDigest')??null,
    pendingClaimId:null});
  if(profile.exists)tx.update(profRef,{
    ...(payload['makeDefault']===true?{defaultAffiliationId:id}:{}),profileRevision:revision+1,updatedAtMs:nowMs
  });
  return record;
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: isVisitor
      ? 'Visitor affiliation saved.'
      : knownInst
        ? 'College affiliation saved.'
        : 'Pending college saved without a verified campus badge.',
    data: { affiliation: record, institutionPending: !isVisitor && !knownInst },
  });
}

export async function handleListPublicEvents(ctx: KwikServerContext, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const qs = await ctx.db.collection('publicEvents').where('visibility', '==', 'public').limit(30).get();
  const events = qs.docs.map((d) => d.data() as PublicEventPreview);
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Public events loaded.',
    data: { events },
  });
}

export async function handleGetEventPreview(ctx: KwikServerContext, eventCodeRaw: string, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const code = parseEventDiscoveryCode(eventCodeRaw);
  if (!code) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter a valid event code.');
  }
  const snap = await ctx.db.collection('publicEvents').doc(code).get();
  if (!snap.exists) {
    throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found or not published yet.');
  }
  const preview = snap.data() as PublicEventPreview;
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: preview.lifecycle === 'cancelled' ? 'This event has been cancelled.' : 'Event preview loaded.',
    data: { preview },
  });
}

export async function handleIssuePresentation(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  deviceId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const requestedMode = String(payload['mode'] ?? 'general');
  const mode =
    requestedMode === 'prepared' || requestedMode === 'offline' || requestedMode === 'practice'
      ? requestedMode
      : 'general';

  if (mode === 'practice') {
    const handle = randomTokenBase64Url(24);
    const tokenHash = sha256Hex(handle);
    await ctx.db.collection('presentations').doc(tokenHash).set({
      tokenHash,
      subjectUid: principal.uid,
      deviceId,
      purpose: 'practice',
      eventId: payload['eventId'] ? String(payload['eventId']) : null,
      sessionId: payload['sessionId'] ? String(payload['sessionId']) : null,
      grantId: null,
      issuedAtMs: nowMs,
      expiresAtMs: nowMs + 120_000,
      graceUntilMs: nowMs + 135_000,
      consumedAtMs: null,
      consumedByOpId: null,
      status: 'active',
      isRehearsal: true,
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Practice pass ready. Clearly marked rehearsal only.',
      data: {
        qrPayload: formatPresentationEnvelope('practice', handle),
        mode: 'practice',
        expiresAtMs: nowMs + 120_000,
        refreshAfterMs: nowMs + 90_000,
      },
    });
  }

  // K06 / A1 / A6: Real attendance passes require a verified account email first!
  let emailVerified = principal.emailVerified;
  if (!emailVerified) {
    try {
      const authUser = await ctx.auth.getUser(principal.uid);
      emailVerified = Boolean(authUser.emailVerified);
    } catch {
      emailVerified = false;
    }
  }
  if (!emailVerified) {
    throw new ApiError(
      403,
      OUTCOME_CODES.EMAIL_NOT_VERIFIED,
      'Verify your account email once before issuing an active pass. You can still preview events while waiting.'
    );
  }

  // Ensure account is not deletion-pending or restricted
  const supSnap = await ctx.db.collection('deletionSuppressions').doc(principal.uid).get();
  if (supSnap.exists) {
    throw new ApiError(403, OUTCOME_CODES.ACCOUNT_RESTRICTED, 'This account is closed or pending deletion.');
  }

  // Ensure student has a saved profile before issuing a real attendance pass
  const profSnap = await ctx.db.collection('profiles').doc(principal.uid).get();
  if (!profSnap.exists) {
    throw new ApiError(400, OUTCOME_CODES.REQUIRED_FIELD_MISSING, 'Finish creating your pass profile before showing a code.');
  }

  let eventId: string | null = null;
  let sessionId: string | null = null;
  let grantId: string | null = null;
  let expiresAtMs = nowMs + GENERAL_PRESENTATION_TTL_MS;
  let graceUntilMs = expiresAtMs + GENERAL_PRESENTATION_GRACE_MS;

  if (mode === 'prepared') {
    grantId = String(payload['grantId'] ?? '').trim();
    if (!grantId) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose a prepared session first.');
    const gSnap = await ctx.db.collection('grants').doc(grantId).get();
    if (!gSnap.exists || gSnap.data()?.['subjectUid'] !== principal.uid) {
      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Prepared approval not found.');
    }
    const g = gSnap.data() as { status: string; eventId: string; sessionId: string; expiresAtMs: number };
    if (g.status !== 'active' || g.expiresAtMs <= nowMs) {
      throw new ApiError(409, OUTCOME_CODES.EXPIRED, 'This preparation is no longer active. Prepare the event again.');
    }
    const [event, session] = await Promise.all([
      ctx.db.collection('events').doc(g.eventId).get(), ctx.db.collection('sessions').doc(g.sessionId).get()
    ]);
    if (!event.exists || !session.exists || event.data()?.['lifecycle'] !== 'live' ||
        ['closed','cancelled'].includes(session.get('status')) || session.data()?.['eventId'] !== g.eventId) {
      throw new ApiError(409, OUTCOME_CODES.SESSION_CANCELLED, 'This session is no longer available.');
    }
    eventId = g.eventId;
    sessionId = g.sessionId;
    expiresAtMs = Math.min(g.expiresAtMs, nowMs + GENERAL_PRESENTATION_TTL_MS);
    graceUntilMs = expiresAtMs + GENERAL_PRESENTATION_GRACE_MS;
  }

  // Bound simultaneous valid handles (Section 10)
  const existing = await ctx.db
    .collection('presentations')
    .where('subjectUid', '==', principal.uid)
    .where('purpose', '==', mode)
    .where('status', '==', 'active')
    .get();
  if (existing.size >= MAX_ACTIVE_PRESENTATIONS_PER_USER) {
    const oldest = existing.docs
      .sort((a, b) => Number(a.data()['issuedAtMs'] ?? 0) - Number(b.data()['issuedAtMs'] ?? 0))
      .slice(0, existing.size - MAX_ACTIVE_PRESENTATIONS_PER_USER + 1);
    for (const d of oldest) {
      await d.ref.update({ status: 'revoked' });
    }
  }

  const handle = randomTokenBase64Url(24);
  const tokenHash = sha256Hex(handle);
  await ctx.db.collection('presentations').doc(tokenHash).set({
    tokenHash,
    subjectUid: principal.uid,
    deviceId,
    purpose: mode,
    eventId,
    sessionId,
    grantId,
    issuedAtMs: nowMs,
    expiresAtMs,
    graceUntilMs,
    consumedAtMs: null,
    consumedByOpId: null,
    status: 'active',
    isRehearsal: false,
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: mode === 'prepared' ? 'Prepared event pass ready.' : 'General pass ready. You will review each request.',
    data: {
      qrPayload: formatPresentationEnvelope(mode, handle),
      mode,
      eventId,
      sessionId,
      grantId,
      expiresAtMs,
      refreshAfterMs: nowMs + Math.floor((expiresAtMs - nowMs) * 0.75),
    },
  });
}

export async function handlePrepareSession(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const sessionId = String(payload['sessionId'] ?? '').trim();
  const decisionMode = payload['decisionMode'] === 'manual' ? 'manual' : 'advance';
  const prepareOffline = Boolean(payload['prepareOffline']);
  const affiliationId = typeof payload['affiliationId'] === 'string' ? payload['affiliationId'] : null;
  const requestedFields = Array.isArray(payload['selectedFields'])
    ? (payload['selectedFields'].map(String) as DisclosableFieldId[])
    : [];

  const [evSnap, sesSnap, profSnap] = await Promise.all([
    ctx.db.collection('events').doc(eventId).get(),
    ctx.db.collection('sessions').doc(sessionId).get(),
    ctx.db.collection('profiles').doc(principal.uid).get(),
  ]);

  if (!evSnap.exists || !sesSnap.exists) {
    throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event or session not found.');
  }
  const ev = evSnap.data() as EventRecord;
  const ses = sesSnap.data() as SessionRecord;

  if (ses.eventId !== eventId) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose a session for this event.');
  if (ev.lifecycle === 'cancelled' || ses.status === 'cancelled') {
    throw new ApiError(409, OUTCOME_CODES.SESSION_CANCELLED, 'This session is cancelled and cannot be prepared.');
  }
  if (ev.lifecycle!=='live' || ses.status==='closed' || nowMs>=ses.entryCloseAtMs)
    throw new ApiError(409, OUTCOME_CODES.OUTSIDE_ENTRY_WINDOW,'This session is no longer available.');
  if (ses.requireRegistration) {
    const linked=await ctx.db.collection('registrations').where('eventId','==',eventId).where('claimedByUid','==',principal.uid).get();
    if(!linked.docs.some(d=>d.get('status')==='claimed' && (!d.get('sessionId') || d.get('sessionId')===sessionId)))
      throw new ApiError(409, OUTCOME_CODES.REGISTRATION_REQUIRED,'Link your registration or visit the staffed desk first.');
  }
  if (prepareOffline && (!ev.policy.offlineAllowed || !ses.offlineAllowed)) {
    throw new ApiError(409, OUTCOME_CODES.INVALID_POLICY, 'Offline passes are disabled for this session.');
  }
  if (!profSnap.exists) {
    throw new ApiError(400, OUTCOME_CODES.REQUIRED_FIELD_MISSING, 'Create your pass profile first.');
  }
  const profile = profSnap.data() as ProfileRecord;

  // Reject unrequested fields explicitly (A07)
  const allowedFields = new Set<string>([...ev.policy.requiredFields, ...ev.policy.optionalFields]);
  const unrequested = requestedFields.filter((f) => !allowedFields.has(f));
  if (unrequested.length > 0) {
    throw new ApiError(
      400,
      OUTCOME_CODES.UNREQUESTED_FIELD,
      `This event did not request: ${unrequested.join(', ')}. Unrequested fields cannot be sent.`
    );
  }

  // Resolve chosen affiliation explicitly (A02)
  const effAffId = affiliationId ?? profile.defaultAffiliationId;
  let affiliation: AffiliationRecord | null = null;
  if (effAffId) {
    const affSnap = await ctx.db
      .collection('profiles')
      .doc(principal.uid)
      .collection('affiliations')
      .doc(effAffId)
      .get();
    if (affSnap.exists) affiliation = affSnap.data() as AffiliationRecord;
  }

  // K27: Restricted events require a verified institution claim unless visitor route is permitted!
  if (ev.policy.requireVerifiedAffiliation) {
    const allowedVisitor = Boolean(ev.policy.allowVisitors && affiliation?.isVisitor);
    const matchesInst =
      !ev.policy.requiredInstitutionKey ||
      affiliation?.institutionKey?.toLowerCase() === ev.policy.requiredInstitutionKey.toLowerCase();
    if (!allowedVisitor && (!affiliation || !affiliation.verified || !matchesInst)) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.ACADEMIC_CLAIM_REQUIRED,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'This restricted session needs a verified college claim. Ask a campus verifier or visit the help desk for assistance.',
        nextAction: 'Request academic verification or check if a visitor entry lane is open.',
      });
    }
  }

  // Ensure required fields exist when choosing advance approval (A06 + v2 extended fields!)
  if (decisionMode === 'advance') {
    const proj = resolveApprovedProjection({
      policyRequired: ev.policy.requiredFields,
      policyOptional: ev.policy.optionalFields,
      selectedFieldIds: requestedFields,
      profile,
      affiliation,
    });
    if (!proj.ok && proj.missingRequired.length > 0) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.REQUIRED_FIELD_MISSING,
        operationId: opId,
        serverTimeMs: nowMs,
        message: `Missing required field(s): ${proj.missingRequired.map((f) => FIELD_CATALOGUE[f].label).join(', ')}. Update your profile or ask at the desk for an alternative.`,
        data: { missingRequired: proj.missingRequired },
      });
    }
  }

  const grantId = `gr_${randomTokenBase64Url(10)}`;
  const expiresAtMs = Math.max(ses.endAtMs, ses.entryCloseAtMs) + ev.policy.entryGraceMinutes * 60_000;
  await ctx.db.collection('grants').doc(grantId).set({
    grantId,
    subjectUid: principal.uid,
    clubId: ev.clubId,
    eventId: ev.eventId,
    sessionId: ses.sessionId,
    grantType: decisionMode,
    approvedFields: requestedFields,
    profileRevision: profile.profileRevision,
    affiliationId: affiliation?.id ?? null,
    policyVersion: ev.activePolicyVersion,
    destinationRevision: ev.destinationRevision,
    noticeVersion: NOTICE_VERSION,
    status: 'active',
    expiresAtMs,
    revokedAtMs: null,
    snapshotRef: null,
    createdAtMs: nowMs,
  });

  let offlineQrPayload: string | null = null;
  let offlineDisplayOpenAtMs: number | null = null;
  let offlineDisplayCloseAtMs: number | null = null;
  let offlineSettlementDeadlineMs: number | null = null;

  if (prepareOffline) {
    const handle = randomTokenBase64Url(24);
    const permitHash = sha256Hex(handle);
    offlineDisplayOpenAtMs = ses.entryOpenAtMs;
    offlineDisplayCloseAtMs = ses.entryCloseAtMs;
    offlineSettlementDeadlineMs = ses.settlementDeadlineMs;
    await ctx.db.collection('offlinePermits').doc(permitHash).set({
      permitHash,
      subjectUid: principal.uid,
      eventId: ev.eventId,
      sessionId: ses.sessionId,
      clubId: ev.clubId,
      decisionMode,
      grantId,
      profileRevision: profile.profileRevision,
      affiliationId: affiliation?.id ?? null,
      policyVersion: ev.activePolicyVersion,
      destinationRevision: ev.destinationRevision,
      displayOpenAtMs: offlineDisplayOpenAtMs,
      displayCloseAtMs: offlineDisplayCloseAtMs,
      settlementDeadlineMs: offlineSettlementDeadlineMs,
      manualReviewDeadlineMs: ses.manualReviewDeadlineMs,
      status: 'active',
      createdAtMs: nowMs,
    });
    offlineQrPayload = formatPresentationEnvelope('offline', handle);
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId: ev.eventId,
    action: 'prepareSession',
    resourceRef: `grants/${grantId}`,
    result: 'ok',
    metadata: { decisionMode, prepareOffline, policyVersion: ev.activePolicyVersion },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message:
      decisionMode === 'advance'
        ? `Ready for ${ses.name}. This does not mark attendance until your pass is scanned.`
        : `Offline manual pass prepared for ${ses.name}. Data is shared only after you approve.`,
    data: {
      grantId,
      decisionMode,
      approvedFields: requestedFields,
      policyVersion: ev.activePolicyVersion,
      destinationRevision: ev.destinationRevision,
      profileRevision: profile.profileRevision,
      expiresAtMs,
      offlineQrPayload,
      offlineDisplayOpenAtMs,
      offlineDisplayCloseAtMs,
      offlineSettlementDeadlineMs,
    },
  });
}

export async function handleRevokePreparation(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const grantId = String(payload['grantId'] ?? '').trim();
  if (!grantId) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Grant ID required.');
  const gRef = ctx.db.collection('grants').doc(grantId);
  const gSnap = await gRef.get();
  if (!gSnap.exists || gSnap.data()?.['subjectUid'] !== principal.uid) {
    throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Prepared approval not found.');
  }
  const g = gSnap.data() as { status: string; eventId: string; sessionId: string };

  // A10: If already consumed by a valid scan during the offline gap, report honestly!
  const attSnap = await ctx.db.collection('attendance').doc(`${g.sessionId}_${principal.uid}`).get();
  if (g.status === 'consumed' || attSnap.exists) {
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.ALREADY_CHECKED_IN,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'A valid scan already committed attendance before this withdrawal reached the server. You can request removal from your receipt.',
      data: {
        alreadyCommitted: true,
        attendanceId: attSnap.exists ? attSnap.id : null,
        receiptSuffix: attSnap.exists ? String(attSnap.data()?.['receiptSuffix']) : null,
      },
    });
  }

  await gRef.update({ status: 'revoked', revokedAtMs: nowMs });
  // Revoke linked offline permits & presentations
  const [permits, pres] = await Promise.all([
    ctx.db.collection('offlinePermits').where('grantId', '==', grantId).get(),
    ctx.db.collection('presentations').where('grantId', '==', grantId).get(),
  ]);
  for (const d of permits.docs) await d.ref.update({ status: 'revoked' });
  for (const d of pres.docs) await d.ref.update({ status: 'revoked' });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.CANCELLED,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Advance approval cancelled. Affected passes can no longer be used.',
    data: { alreadyCommitted: false, grantId },
  });
}

export async function handleInvalidateAllPresentations(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  const active = await ctx.db
    .collection('presentations')
    .where('subjectUid', '==', principal.uid)
    .where('status', '==', 'active')
    .get();
  for (const d of active.docs) await d.ref.update({ status: 'revoked' });
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Invalidated ${active.size} active presentation(s).`,
    data: { count: active.size },
  });
}

export async function handleGetMyHistory(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const [attQs, grantQs, inboxQs, caseQs] = await Promise.all([
    ctx.db.collection('attendance').where('subjectUid', '==', principal.uid).get(),
    ctx.db.collection('grants').where('subjectUid', '==', principal.uid).get(),
    ctx.db.collection('inboxProjections').doc(principal.uid).collection('items').get(),
    ctx.db.collection('cases').where('subjectUid', '==', principal.uid).get(),
  ]);

  const records = [];
  for (const doc of attQs.docs) {
    const att = doc.data() as Record<string, unknown>;
    const snapId = String(att['snapshotId'] ?? '');
    const snapDoc = snapId ? await ctx.db.collection('snapshots').doc(snapId).get() : null;
    const snapData = snapDoc?.exists ? (snapDoc.data() as Record<string, unknown>) : null;
    const retentionUntilMs = Number(att['retentionUntilMs'] ?? nowMs + 1);
    const expired = retentionUntilMs <= nowMs;
    records.push({
      ...att,
      approvedValues: snapData && !snapData['redacted'] && !expired ? snapData['values'] : {},
      affiliationSummary: snapData ? (snapData['affiliationSummary'] ?? null) : null,
      redacted: Boolean(snapData?.['redacted']) || expired,
    });
  }
  records.sort((a, b) => Number((b as Record<string, unknown>)['acceptedAtMs'] ?? 0) - Number((a as Record<string, unknown>)['acceptedAtMs'] ?? 0));

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'History loaded.',
    data: {
      attendance: records,
      preparations: grantQs.docs.map((d) => d.data()),
      requests: inboxQs.docs
        .map((d) => d.data())
        .sort((a, b) => Number(b['createdAtMs'] ?? 0) - Number(a['createdAtMs'] ?? 0)),
      cases: caseQs.docs.map((d) => d.data()),
    },
  });
}

export async function handleExportMyData(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  requireRecentAuth(principal, nowMs);
  const history = await handleGetMyHistory(ctx, principal, opId);
  const prof = await handleGetProfile(ctx, principal, opId);
  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'exportMyData',
    resourceRef: `profiles/${principal.uid}`,
    result: 'ok',
  });
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Personal data export ready.',
    data: {
      exportedAtIso: new Date(nowMs).toISOString(),
      profile: (prof.data as Record<string, unknown>)?.['profile'] ?? null,
      records: history.data,
    },
  });
}

export async function handleClaimRegistration(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const externalRef = String(payload['registrationRef'] ?? '').trim();
  if (!eventId || !externalRef) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Event and registration reference are required.');
  }

  // Never disclose whether a different person is registered (neutral response on mismatch!)
  const qs = await ctx.db
    .collection('registrations')
    .where('eventId', '==', eventId)
    .where('externalRef', '==', externalRef)
    .get();
  if (qs.empty) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.NOT_FOUND,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'We could not match that registration reference for this account. Visit the help desk for assistance.',
    });
  }
  const doc = qs.docs[0]!;
  return ctx.db.runTransaction(async (tx) => {
    // B10: Check if this student already claimed a DIFFERENT registration reference for the same event!
    const existingClaim = await tx.get(
      ctx.db
        .collection('registrations')
        .where('eventId', '==', eventId)
        .where('claimedByUid', '==', principal.uid)
    );
    const snap = await tx.get(doc.ref);
    const reg = snap.data() as {
      status: string;
      claimedByUid: string | null;
      sessionId: string;
      expectedEmailHash: string | null;
    };

    const ev = (await tx.get(ctx.db.collection('events').doc(eventId))).data() as EventRecord | undefined;
    const session = reg.sessionId ? (await tx.get(ctx.db.collection('sessions').doc(reg.sessionId))).data() as SessionRecord | undefined : null;
    if (!ev || ev.lifecycle !== 'live' || nowMs >= ev.endAtMs ||
        (reg.sessionId && (!session || session.eventId !== eventId || ['closed','cancelled'].includes(session.status)))) {
      throw new ApiError(409, OUTCOME_CODES.SESSION_CANCELLED, 'Registration is closed.');
    }
    if (reg.status === 'duplicate_conflict') {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.DUPLICATE_REGISTRATION,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'This registration needs review by the event lead before it can be claimed.',
      });
    }
    if (reg.claimedByUid && reg.claimedByUid !== principal.uid) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.CONFLICT,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'This registration cannot be claimed by this account. Visit the help desk.',
      });
    }
    if (!existingClaim.empty && existingClaim.docs.some((d) => d.id !== doc.id)) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.DUPLICATE_REGISTRATION,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'You already have a registration linked to this event. A second reference cannot claim an extra seat.',
      });
    }
    // Check email hash match if roster specified an expected email
    if (!reg.expectedEmailHash || !['eligible','claimed'].includes(reg.status)) {
      throw new ApiError(409, OUTCOME_CODES.CONFLICT, 'The help desk must verify this registration.');
    }
    if (reg.expectedEmailHash) {
      const loginHash = principal.email ? sha256Hex(principal.email.trim().toLowerCase()) : '';
      const profSnap = await tx.get(ctx.db.collection('profiles').doc(principal.uid));
      const contactEmail = String(profSnap.data()?.['contactEmail'] ?? '').trim().toLowerCase();
      const contactHash = profSnap.data()?.['contactEmailVerified'] === true && contactEmail ? sha256Hex(contactEmail) : '';
      if (loginHash !== reg.expectedEmailHash && contactHash !== reg.expectedEmailHash) {
        return makeResponse({
          ok: false,
          code: OUTCOME_CODES.CONFLICT,
          operationId: opId,
          serverTimeMs: nowMs,
          message: 'Email does not match the registered address. Verify that channel or visit the help desk.',
        });
      }
    }

    tx.update(doc.ref, { claimedByUid: principal.uid, status: 'claimed', claimedAtMs: nowMs });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Registration linked to your kwik account.',
      data: { registrationId: doc.id, sessionId: reg.sessionId },
    });
  });
}
