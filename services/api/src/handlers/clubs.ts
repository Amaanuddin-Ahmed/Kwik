import {
  canJoinDirectoryEntry,
  MGIT_DIRECTORY_SEED,
  MGIT_INSTITUTION_SEED,
  MGIT_SEED_VERSION,
  MGIT_SOURCE_URLS,
  OUTCOME_CODES,
  type ClubApplicationRecord,
  type ClubClaimRecord,
  type ClubFollowRecord,
  type ClubSuggestionRecord,
  type DirectoryCategory,
  type DirectoryClubRecord,
  type DisclosableFieldId,
  type SeatOfferRecord,
  type SessionRecord,
  type WaitlistEntryRecord,
} from '@kwik/contracts';
import {
  findSimilarDirectoryEntries,
  searchDirectoryClubs,
  validateProfessionalLink,
} from '@kwik/domain';
import { randomTokenBase64Url } from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  makeResponse,
  requireClubRole,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';
import { pushNotification, requireCampusVerifier } from './identity.js';

/**
 * Idempotent MGIT directory seeder (B3, K17).
 * NEVER overwrites admin-verified fields or trustedOwnerClubId from an older seed!
 */
export async function seedMgitDirectoryIdempotent(ctx: KwikServerContext): Promise<{
  created: number;
  updated: number;
  preservedVerified: number;
}> {
  const nowMs = ctx.clock.nowMs();
  await ctx.db.collection('institutions').doc(MGIT_INSTITUTION_SEED.institutionKey).set(
    {
      institutionKey: MGIT_INSTITUTION_SEED.institutionKey,
      name: MGIT_INSTITUTION_SEED.name,
      shortName: MGIT_INSTITUTION_SEED.shortName,
      campus: MGIT_INSTITUTION_SEED.campus,
      timezone: MGIT_INSTITUTION_SEED.timezone,
      rollSchemeKey: MGIT_INSTITUTION_SEED.rollSchemeKey,
      verified: MGIT_INSTITUTION_SEED.verified,
    },
    { merge: true }
  );

  let created = 0;
  let updated = 0;
  let preservedVerified = 0;

  for (const seed of MGIT_DIRECTORY_SEED) {
    const ref = ctx.db.collection('clubsDirectory').doc(seed.key);
    const snap = await ref.get();
    if (snap.exists) {
      const existing = snap.data() as DirectoryClubRecord;
      if (existing.adminVerified || existing.trustedOwnerClubId) {
        // K17: Preserve administrator decisions intact!
        preservedVerified += 1;
        continue;
      }
      await ref.set(
        {
          ...existing,
          name: seed.name,
          aliases: seed.aliases,
          scope: seed.scope,
          department: seed.scope === 'Campus' ? null : seed.scope,
          type: seed.type,
          category: seed.category,
          evidence: seed.evidence,
          sources: seed.sources,
          sourceUrls: seed.sources.map((s) => MGIT_SOURCE_URLS[s] ?? '').filter(Boolean),
          seedVersion: MGIT_SEED_VERSION,
          updatedAtMs: nowMs,
        } satisfies DirectoryClubRecord
      );
      updated += 1;
    } else {
      await ref.set({
        key: seed.key,
        institutionKey: MGIT_INSTITUTION_SEED.institutionKey,
        name: seed.name,
        aliases: seed.aliases,
        scope: seed.scope,
        department: seed.scope === 'Campus' ? null : seed.scope,
        type: seed.type,
        category: seed.category,
        evidence: seed.evidence,
        sources: seed.sources,
        sourceUrls: seed.sources.map((s) => MGIT_SOURCE_URLS[s] ?? '').filter(Boolean),
        activityConfirmed: false,
        activityReviewLabel: 'Current activity unconfirmed',
        adminVerified: false,
        trustedOwnerClubId: null,
        status: 'active',
        seedVersion: MGIT_SEED_VERSION,
        updatedAtMs: nowMs,
      } satisfies DirectoryClubRecord);
      created += 1;
    }
  }
  return { created, updated, preservedVerified };
}

export async function handleSearchDirectory(
  ctx: KwikServerContext,
  queryParams: { q?: string; category?: string; department?: string; institutionKey?: string },
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  const qs = await ctx.db.collection('clubsDirectory').get();
  const entries = qs.docs.map((d) => d.data() as DirectoryClubRecord);
  const categoryRaw = (queryParams.category ?? 'all').toLowerCase();
  const validCategories: readonly DirectoryCategory[] = ['all', 'technical', 'creative', 'service', 'sports', 'professional'];
  const category: DirectoryCategory = validCategories.includes(categoryRaw as DirectoryCategory)
    ? (categoryRaw as DirectoryCategory)
    : 'all';

  const items = searchDirectoryClubs(entries, {
    query: queryParams.q ?? '',
    category,
    department: queryParams.department ?? '',
    institutionKey: queryParams.institutionKey ?? '',
    includeNonJoinable: true,
  });

  // Return full records for matched keys
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const results = items.map((item) => ({
    ...item,
    record: byKey.get(item.key) ?? null,
  }));

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Found ${results.length} directory entr${results.length === 1 ? 'y' : 'ies'}.`,
    data: { items: results, totalDirectorySize: entries.length },
  });
}

export async function handleGetMyClubs(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const [followQs, appQs, memQs] = await Promise.all([
    ctx.db.collection('clubFollows').doc(principal.uid).collection('items').get(),
    ctx.db.collection('clubApplications').where('applicantUid', '==', principal.uid).get(),
    ctx.db.collection('memberships').where('uid', '==', principal.uid).get(),
  ]);

  const allMemberships = memQs.docs.map((d) => d.data());
  const memberships = allMemberships.filter((m) => m['role'] === 'member');
  const roles = allMemberships.filter((m) => m['role'] !== 'member');

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'My clubs loaded.',
    data: {
      following: followQs.docs.map((d) => d.data() as ClubFollowRecord),
      applications: appQs.docs
        .map((d) => d.data() as ClubApplicationRecord)
        .sort((a, b) => b.createdAtMs - a.createdAtMs),
      memberships,
      roles,
    },
  });
}

export async function handleToggleClubFollow(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const directoryKey = String(payload['directoryKey'] ?? '').trim();
  const follow = payload['follow'] !== false;
  const entrySnap = await ctx.db.collection('clubsDirectory').doc(directoryKey).get();
  if (!entrySnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Club entry not found.');
  const entry = entrySnap.data() as DirectoryClubRecord;

  const ref = ctx.db.collection('clubFollows').doc(principal.uid).collection('items').doc(directoryKey);
  if (follow) {
    await ref.set({
      directoryKey,
      institutionKey: entry.institutionKey,
      clubName: entry.name,
      followedAtMs: nowMs,
    } satisfies ClubFollowRecord);
  } else {
    await ref.delete();
  }
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: follow ? `Following ${entry.name} privately.` : `Unfollowed ${entry.name}.`,
    data: { directoryKey, following: follow },
  });
}

/**
 * Membership application (B1, K19, 09.4).
 * Refuses `campus-unit`, `staff`, `event-series`, and `committee` entries!
 */
export async function handleApplyToClub(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const directoryKey = String(payload['directoryKey'] ?? '').trim();
  const reason = String(payload['reason'] ?? '').trim().slice(0, 300);
  const optionalProjectUrlRaw = String(payload['optionalProjectUrl'] ?? '').trim();
  const approvedFields = Array.isArray(payload['approvedFields'])
    ? (payload['approvedFields'].map(String) as DisclosableFieldId[])
    : (['name'] as DisclosableFieldId[]);

  const entrySnap = await ctx.db.collection('clubsDirectory').doc(directoryKey).get();
  if (!entrySnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Directory entry not found.');
  const entry = entrySnap.data() as DirectoryClubRecord;

  if (!canJoinDirectoryEntry(entry)) {
    throw new ApiError(
      400,
      OUTCOME_CODES.INVALID_REQUEST,
      `${entry.name} is a ${entry.type.replace('-', ' ')} — student membership applications are not open for this entry.`
    );
  }

  let validatedProjectUrl: string | null = null;
  if (optionalProjectUrlRaw) {
    const check = validateProfessionalLink('projectDemo', optionalProjectUrlRaw);
    if (!check.ok) {
      throw new ApiError(400, OUTCOME_CODES.INVALID_LINK, check.error ?? 'Invalid project link.');
    }
    validatedProjectUrl = check.normalizedUrl;
  }

  // Prevent duplicate open application
  const existingQs = await ctx.db
    .collection('clubApplications')
    .where('applicantUid', '==', principal.uid)
    .where('directoryKey', '==', directoryKey)
    .get();
  if (existingQs.docs.some((d) => ['pending', 'needs_clarification'].includes(String(d.data()['status'])))) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.ALREADY_APPLIED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'You already have an open application for this club.',
    });
  }

  const profSnap = await ctx.db.collection('profiles').doc(principal.uid).get();
  const profName = String(profSnap.data()?.['displayName'] ?? principal.displayName ?? 'Student');
  const sharedValues: Partial<Record<DisclosableFieldId, string>> = {};
  if (approvedFields.includes('name')) sharedValues.name = profName;
  if (approvedFields.includes('email') && profSnap.data()?.['contactEmail']) {
    sharedValues.email = String(profSnap.data()?.['contactEmail']);
  }

  const appId = `cap_${randomTokenBase64Url(7)}`;
  const doc: ClubApplicationRecord = {
    applicationId: appId,
    directoryKey,
    clubId: entry.trustedOwnerClubId ?? null,
    clubName: entry.name,
    institutionKey: entry.institutionKey,
    applicantUid: principal.uid,
    applicantName: profName,
    reason: reason || 'Interested in participating in club activities.',
    sharedFields: approvedFields,
    sharedValues,
    optionalProjectUrl: validatedProjectUrl,
    status: 'pending',
    reviewerUid: null,
    decisionNote: null,
    termMonths: 12,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  await ctx.db.collection('clubApplications').doc(appId).set(doc);

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Application sent to ${entry.name}. Approval creates a term-limited membership, never event-publishing access.`,
    data: { application: doc },
  });
}

/**
 * Officer reviews club application (B1, K19, 09.5).
 * Approval grants ONLY `role: 'member'` (NOT owner/admin/lead event-management authority!).
 */
export async function handleReviewClubApplication(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const applicationId = String(payload['applicationId'] ?? '').trim();
  const decision = String(payload['decision'] ?? '') as 'accepted' | 'needs_clarification' | 'declined';
  const note = String(payload['decisionNote'] ?? '').trim().slice(0, 240);

  const appRef = ctx.db.collection('clubApplications').doc(applicationId);
  const snap = await appRef.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Application not found.');
  const app = snap.data() as ClubApplicationRecord;
  if (!app.clubId) {
    throw new ApiError(409, OUTCOME_CODES.FORBIDDEN, 'This club has no verified owner team yet.');
  }
  await requireClubRole(ctx, principal.uid, app.clubId, ['owner', 'admin', 'lead']);

  await appRef.update({
    status: decision,
    updatedAtMs: nowMs,
  });
  // Store internal reviewer UID and private club log in a server-only doc (never owner-readable!)
  await ctx.db.collection('clubClaims').doc(`note_${applicationId}`).set({
    kind: 'application_review_note',
    applicationId,
    clubId: app.clubId,
    reviewerUid: principal.uid,
    decision,
    decisionNote: note || null,
    updatedAtMs: nowMs,
  });

  if (decision === 'accepted') {
    const termUntilMs = nowMs + app.termMonths * 30 * 24 * 3600_000;
    await ctx.db.collection('memberships').doc(`${app.clubId}_${app.applicantUid}`).set({
      id: `${app.clubId}_${app.applicantUid}`,
      clubId: app.clubId,
      clubName: app.clubName,
      uid: app.applicantUid,
      role: 'member', // K19: membership NEVER grants event creation or export permission!
      status: 'active',
      effectiveFromMs: nowMs,
      effectiveUntilMs: termUntilMs,
    });
  }

  // Private decisionNote is NEVER leaked into the notification body (09.5)!
  await pushNotification(ctx, app.applicantUid, {
    kind: 'club_application',
    title: `${app.clubName} application ${decision === 'accepted' ? 'accepted' : decision === 'needs_clarification' ? 'needs info' : 'updated'}`,
    body:
      decision === 'accepted'
        ? `You are now a member of ${app.clubName}.`
        : decision === 'needs_clarification'
          ? `Open My clubs to add the requested details for ${app.clubName}.`
          : `Your application to ${app.clubName} was declined.`,
    targetRoute: '/profile/clubs',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Application marked ${decision}.`,
    data: { applicationId, status: decision },
  });
}

export async function handleListClubApplications(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  clubId: string,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  await requireClubRole(ctx, principal.uid, clubId, ['owner', 'admin', 'lead']);
  const qs = await ctx.db.collection('clubApplications').where('clubId', '==', clubId).get();
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Club applications loaded.',
    data: { applications: qs.docs.map((d) => d.data() as ClubApplicationRecord) },
  });
}

/**
 * Term-limited officer appointment / expiry (K20).
 */
export async function handleAppointOfficer(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const clubId = String(payload['clubId'] ?? '').trim();
  const targetUid = String(payload['targetUid'] ?? '').trim();
  const role = String(payload['role'] ?? 'lead') as 'lead' | 'admin' | 'reviewer';
  const effectiveUntilMs = Number(payload['effectiveUntilMs'] ?? nowMs + 180 * 24 * 3600_000);
  if (!clubId || !targetUid || !['lead', 'admin', 'reviewer'].includes(role)) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'clubId, targetUid, and role are required.');
  }
  await requireClubRole(ctx, principal.uid, clubId, ['owner', 'admin']);
  const clubSnap = await ctx.db.collection('clubs').doc(clubId).get();
  if (!clubSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Club not found.');

  await ctx.db.collection('memberships').doc(`${clubId}_${targetUid}`).set({
    id: `${clubId}_${targetUid}`,
    clubId,
    clubName: String(clubSnap.data()?.['name'] ?? clubId),
    uid: targetUid,
    role,
    status: effectiveUntilMs <= nowMs ? 'revoked' : 'active',
    effectiveFromMs: nowMs,
    effectiveUntilMs,
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId,
    action: 'appointOfficer',
    resourceRef: `memberships/${clubId}_${targetUid}`,
    result: effectiveUntilMs <= nowMs ? 'expired' : role,
    metadata: { effectiveUntilMs },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: effectiveUntilMs <= nowMs ? 'Officer term ended immediately.' : `Appointed as ${role} until term end.`,
    data: { clubId, targetUid, role, effectiveUntilMs },
  });
}

/**
 * Suggest a missing club / alias / event-series with duplicate detection (B1, K26, 09.6).
 */
export async function handleSuggestClub(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const name = String(payload['name'] ?? '').trim();
  const scope = String(payload['scope'] ?? 'Campus').trim();
  const category = String(payload['category'] ?? 'technical').trim();
  const entryType = String(payload['entryType'] ?? 'club').trim();
  const sourceUrl = String(payload['sourceUrl'] ?? '').trim();
  const relationHint = String(payload['relationHint'] ?? 'new_club') as ClubSuggestionRecord['relationHint'];

  if (name.length < 2) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter the club or event name.');
  if (sourceUrl) {
    const check = validateProfessionalLink('portfolio', sourceUrl);
    if (!check.ok) throw new ApiError(400, OUTCOME_CODES.INVALID_LINK, check.error ?? 'Invalid source URL.');
  }

  const dirQs = await ctx.db.collection('clubsDirectory').get();
  const entries = dirQs.docs.map((d) => d.data() as DirectoryClubRecord);
  const similar = findSimilarDirectoryEntries(entries, name);

  const suggestionId = `csg_${randomTokenBase64Url(7)}`;
  const doc: ClubSuggestionRecord = {
    suggestionId,
    institutionKey: String(payload['institutionKey'] ?? 'mgit').toLowerCase(),
    submittedByUid: principal.uid,
    name,
    scope,
    category,
    entryType,
    sourceUrl,
    relationHint,
    similarKeys: similar.map((s) => s.key),
    status: 'pending_review',
    reviewerUid: null,
    reviewNote: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  await ctx.db.collection('clubSuggestions').doc(suggestionId).set(doc);

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Suggestion submitted for review. It grants no ownership or publishing access.',
    data: { suggestion: doc, similarMatches: similar },
  });
}

export async function handleReviewClubSuggestion(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const suggestionId = String(payload['suggestionId'] ?? '').trim();
  const decision = String(payload['decision'] ?? '') as ClubSuggestionRecord['status'];
  const reviewNote = String(payload['reviewNote'] ?? '').trim();

  const ref = ctx.db.collection('clubSuggestions').doc(suggestionId);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Suggestion not found.');
  const sug = snap.data() as ClubSuggestionRecord;
  await requireCampusVerifier(ctx, principal.uid, sug.institutionKey);

  await ref.update({
    status: decision,
    reviewerUid: principal.uid,
    reviewNote: reviewNote || null,
    updatedAtMs: nowMs,
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Suggestion updated to ${decision}.`,
    data: { suggestionId, status: decision },
  });
}

/**
 * Claim or verify ownership of an existing directory club (B1, 09.7).
 * Never auto-approves from Instagram handles or uploaded graphics!
 */
export async function handleClaimClub(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const directoryKey = String(payload['directoryKey'] ?? '').trim();
  const proofMethod = String(payload['proofMethod'] ?? 'campus_channel') as ClubClaimRecord['proofMethod'];
  const proofReference = String(payload['proofReference'] ?? '').trim();
  if (!directoryKey || !proofReference) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Select a club and provide a campus proof reference.');
  }
  const entrySnap = await ctx.db.collection('clubsDirectory').doc(directoryKey).get();
  if (!entrySnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Directory entry not found.');
  const entry = entrySnap.data() as DirectoryClubRecord;

  const claimId = `ccl_${randomTokenBase64Url(7)}`;
  const doc: ClubClaimRecord = {
    claimId,
    directoryKey,
    institutionKey: entry.institutionKey,
    prospectiveOwnerUid: principal.uid,
    proofMethod,
    proofReference: proofReference.slice(0, 200),
    status: 'pending_review',
    reviewerUid: null,
    reviewNote: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  await ctx.db.collection('clubClaims').doc(claimId).set(doc);

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Club claim submitted for institutional review. No administrative rights are granted yet.',
    data: { claim: doc },
  });
}

/**
 * Waitlist join/withdraw and atomic seat offer claim/decline (07.7, 07.8).
 */
export async function handleManageWaitlist(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const action = String(payload['action'] ?? 'join');
  const eventId = String(payload['eventId'] ?? '').trim();
  const sessionId = String(payload['sessionId'] ?? '').trim();

  if (action === 'withdraw') {
    const waitlistId = `${sessionId}_${principal.uid}`;
    const ref = ctx.db.collection('waitlist').doc(waitlistId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.['subjectUid'] !== principal.uid) {
      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Waitlist entry not found.');
    }
    await ref.update({ status: 'withdrawn', updatedAtMs: nowMs });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.CANCELLED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Removed from waitlist.',
    });
  }

  const sesSnap = await ctx.db.collection('sessions').doc(sessionId).get();
  if (!sesSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Session not found.');
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  const fifo = Boolean(evSnap.data()?.['policy']?.['fifoWaitlistRank']);

  const waitlistId = `${sessionId}_${principal.uid}`;
  const ref = ctx.db.collection('waitlist').doc(waitlistId);
  const existing = await ctx.db.collection('waitlist').where('sessionId', '==', sessionId).where('status', '==', 'waiting').get();
  const position = fifo ? existing.size + 1 : null;

  const doc: WaitlistEntryRecord = {
    waitlistId,
    eventId,
    sessionId,
    subjectUid: principal.uid,
    position,
    status: 'waiting',
    seatAlertsOptIn: Boolean(payload['seatAlertsOptIn']),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  await ref.set(doc);
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.WAITLISTED,
    operationId: opId,
    serverTimeMs: nowMs,
    message: position ? `You are on the waitlist at position #${position}.` : 'You are on the waitlist. We will notify you if a seat opens.',
    data: { waitlist: doc },
  });
}

export async function handleRespondSeatOffer(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const offerId = String(payload['offerId'] ?? '').trim();
  const decision = String(payload['decision'] ?? 'claim') as 'claim' | 'decline';
  const ref = ctx.db.collection('seatOffers').doc(offerId);

  return ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.['subjectUid'] !== principal.uid) {
      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Seat offer not found.');
    }
    const offer = snap.data() as SeatOfferRecord;
    if (offer.status !== 'active') {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.CONFLICT,
        operationId: opId,
        serverTimeMs: nowMs,
        message: `This seat offer is already ${offer.status}.`,
      });
    }
    if (offer.expiresAtMs <= nowMs) {
      tx.update(ref, { status: 'expired', decidedAtMs: nowMs });
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.OFFER_EXPIRED,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'This seat offer expired before your response arrived.',
      });
    }
    if (decision === 'decline') {
      tx.update(ref, { status: 'declined', decidedAtMs: nowMs });
      return makeResponse({
        ok: true,
        code: OUTCOME_CODES.DECLINED,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'Seat offer declined. Passed to the next waiting student.',
      });
    }
    const sesRef = ctx.db.collection('sessions').doc(offer.sessionId);
    const sesSnap = await tx.get(sesRef);
    const ses = sesSnap.data() as SessionRecord;
    if (ses.remainingSeats != null && ses.remainingSeats <= 0) {
      tx.update(ref, { status: 'expired', decidedAtMs: nowMs });
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.SESSION_FULL,
        operationId: opId,
        serverTimeMs: nowMs,
        message: 'The seat was no longer available.',
      });
    }
    tx.update(ref, { status: 'claimed', decidedAtMs: nowMs });
    if (ses.remainingSeats != null) {
      tx.update(sesRef, { remainingSeats: ses.remainingSeats - 1, revision: (ses.revision ?? 1) + 1 });
    }
    tx.set(ctx.db.collection('registrations').doc(`${offer.sessionId}_${principal.uid}`), {
      registrationId: `${offer.sessionId}_${principal.uid}`,
      eventId: offer.eventId,
      sessionId: offer.sessionId,
      claimedByUid: principal.uid,
      status: 'claimed',
      claimedAtMs: nowMs,
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: `Seat claimed for ${offer.eventTitle}.`,
      data: { offerId, sessionId: offer.sessionId },
    });
  });
}
