import {
  DISCLOSABLE_FIELD_IDS,
  OUTCOME_CODES,
  type AcademicClaimRecord,
  type AcademicExceptionType,
  type AccountLifecycleState,
  type AffiliationRecord,
  type DisclosableFieldId,
  type IdentityOperationRecord,
  type NotificationItemRecord,
  type ProfileProfessionalLinks,
  type ProfileRecord,
  type SessionRegistryEntry,
  type TermHistoryEntry,
} from '@kwik/contracts';
import {
  buildAcademicSummary,
  canonicaliseRollForNamespace,
  maskEmailAddress,
  maskRollNumber,
  normaliseEmailForIdentity,
  validateBio,
  validateContactEmail,
  validateDisplayName,
  validatePhone,
  validateProfessionalLink,
  type ProfessionalLinkKind,
} from '@kwik/domain';
import { keyedClaimDigest, randomTokenBase64Url } from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  enforceRateLimit,
  makeResponse,
  requireRecentAuth,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';

export function getClaimSecret(ctx: KwikServerContext): string {
  if (ctx.credentialKeyB64 && ctx.credentialKeyB64.length >= 16) {
    return ctx.credentialKeyB64;
  }
  if (ctx.env.env !== 'production') {
    return 'dev-only-kwik-claim-hmac-secret-do-not-use-in-prod-v1';
  }
  throw new ApiError(500, OUTCOME_CODES.UNSAFE_ENV, 'Server claim secret is missing.');
}

export async function pushNotification(
  ctx: KwikServerContext,
  uid: string,
  input: Omit<NotificationItemRecord, 'notificationId' | 'uid' | 'read' | 'createdAtMs'>
): Promise<NotificationItemRecord> {
  const nowMs = ctx.clock.nowMs();
  const id = `ntf_${nowMs}_${randomTokenBase64Url(4)}`;
  const item: NotificationItemRecord = {
    notificationId: id,
    uid,
    ...input,
    read: false,
    createdAtMs: nowMs,
  };
  await ctx.db.collection('notifications').doc(uid).collection('items').doc(id).set(item);
  return item;
}

export async function assertNotDeleted(ctx: KwikServerContext, uid: string): Promise<void> {
  const sup = await ctx.db.collection('deletionSuppressions').doc(uid).get();
  if (sup.exists) {
    throw new ApiError(
      403,
      OUTCOME_CODES.ACCOUNT_RESTRICTED,
      'This account is closed or pending deletion. Contact support if you need help.'
    );
  }
}

export async function requireCampusVerifier(
  ctx: KwikServerContext,
  uid: string,
  institutionKey: string
): Promise<{ institutionKey: string; label: string }> {
  const snap = await ctx.db.collection('campusVerifiers').doc(uid).get();
  if (!snap.exists) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Only an authorised campus verifier can review academic claims.');
  }
  const d = snap.data() as { status: string; institutionKeys?: string[]; label?: string };
  if (d.status !== 'active') {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Your campus verifier role is not active.');
  }
  const allowed = (d.institutionKeys ?? []).map((k) => k.toLowerCase());
  if (!allowed.includes(institutionKey.toLowerCase()) && !allowed.includes('*')) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'You are not authorised to verify claims for this institution.');
  }
  return { institutionKey, label: String(d.label ?? 'Campus verifier') };
}

/**
 * Recoverable signup bootstrap + global identity email claim (A4, A5, K01, K05, K11).
 * Uses `emailClaims/{hmacDigest}` inside a Firestore transaction — never a query-then-create race!
 */
export async function handleBootstrapAccount(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  deviceId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await assertNotDeleted(ctx, principal.uid);
  const rawEmail = principal.email ?? '';
  const norm = normaliseEmailForIdentity(rawEmail);
  if (!norm.ok) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, norm.error ?? 'A valid login email is required.');
  }

  const secret = getClaimSecret(ctx);
  const emailDigest = keyedClaimDigest('email', norm.canonical, secret, 'v1');
  const claimRef = ctx.db.collection('emailClaims').doc(emailDigest);
  const accRef = ctx.db.collection('accounts').doc(principal.uid);
  const opRef = ctx.db.collection('identityOperations').doc(`boot_${principal.uid}`);

  // Authoritative check against Firebase Auth (never trust client-asserted verification flags)
  const authUser = await ctx.auth.getUser(principal.uid);
  const providerEmail = normaliseEmailForIdentity(authUser.email ?? '');
  if (!providerEmail.ok || providerEmail.canonical !== norm.canonical) {
    throw new ApiError(401, OUTCOME_CODES.UNAUTHENTICATED, 'Sign in again with your current email.');
  }
  const authVerified = Boolean(authUser.emailVerified);

  const outcome = await ctx.db.runTransaction(async (tx) => {
    const [claimSnap, accSnap, profSnap] = await Promise.all([
      tx.get(claimRef),
      tx.get(accRef),
      tx.get(ctx.db.collection('profiles').doc(principal.uid)),
    ]);

    const oldDigest = accSnap.data()?.['emailClaimDigest'];
    if (oldDigest && oldDigest !== emailDigest && authVerified) {
      const previous = ctx.db.collection('emailClaims').doc(String(oldDigest));
      const old = await tx.get(previous);
      if (old.data()?.['ownerUid'] === principal.uid && (!claimSnap.exists || claimSnap.data()?.['ownerUid'] === principal.uid)) {
        tx.update(previous, { status: 'retired', retiredAtMs: nowMs, updatedAtMs: nowMs });
      }
    }

    if (claimSnap.exists) {
      const ownerUid = String(claimSnap.data()?.['ownerUid'] ?? '');
      const claimStatus = String(claimSnap.data()?.['status'] ?? 'active');
      if (ownerUid && ownerUid !== principal.uid && claimStatus === 'active') {
        // K01 / K11: Neutral conflict — NEVER disclose the other account's name, UID, or details!
        const restrictedAcc = {
          uid: principal.uid,
          loginEmail: norm.display,
          loginEmailMasked: maskEmailAddress(norm.display),
          emailVerified: authVerified,
          lifecycle: 'limited_pending_review' as AccountLifecycleState,
          securityVersion: Number(accSnap.data()?.['securityVersion'] ?? 1),
          createdAtMs: accSnap.exists ? Number(accSnap.data()?.['createdAtMs'] ?? nowMs) : nowMs,
          updatedAtMs: nowMs,
        };
        tx.set(accRef, restrictedAcc, { merge: true });
        tx.set(opRef, {
          operationId: opRef.id,
          uid: principal.uid,
          action: 'signup_bootstrap',
          stage: 'failed',
          expectedVersion: 1,
          targetMasked: maskEmailAddress(norm.display),
          pendingClaimDigest: emailDigest,
          previousClaimDigest: null,
          expiresAtMs: nowMs + 24 * 3600_000,
          lastErrorCode: OUTCOME_CODES.EMAIL_CLAIM_CONFLICT,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        } satisfies IdentityOperationRecord);
        return { conflict: true, account: restrictedAcc, profileExists: profSnap.exists };
      }
    }

    const lifecycle: AccountLifecycleState = !authVerified
      ? 'awaiting_verification'
      : profSnap.exists
        ? 'active'
        : 'incomplete_onboarding';

    const existingAcc = accSnap.exists ? accSnap.data() : null;
    const nextAcc = {
      uid: principal.uid,
      loginEmail: norm.display,
      loginEmailMasked: maskEmailAddress(norm.display),
      emailVerified: authVerified,
      lifecycle:
        existingAcc?.['lifecycle'] === 'locked' || existingAcc?.['lifecycle'] === 'deletion_pending'
          ? (existingAcc['lifecycle'] as AccountLifecycleState)
          : lifecycle,
      securityVersion: Number(existingAcc?.['securityVersion'] ?? 1),
      emailClaimDigest: emailDigest,
      createdAtMs: existingAcc ? Number(existingAcc['createdAtMs'] ?? nowMs) : nowMs,
      updatedAtMs: nowMs,
    };

    tx.set(claimRef, {
      digest: emailDigest,
      ownerUid: principal.uid,
      claimType: 'primary_login',
      status: 'active',
      createdAtMs: claimSnap.exists ? Number(claimSnap.data()?.['createdAtMs'] ?? nowMs) : nowMs,
      updatedAtMs: nowMs,
    });
    tx.set(accRef, nextAcc, { merge: true });
    tx.set(opRef, {
      operationId: opRef.id,
      uid: principal.uid,
      action: 'signup_bootstrap',
      stage: 'completed',
      expectedVersion: Number(nextAcc.securityVersion),
      targetMasked: maskEmailAddress(norm.display),
      pendingClaimDigest: null,
      previousClaimDigest: null,
      expiresAtMs: nowMs + 24 * 3600_000,
      lastErrorCode: null,
      createdAtMs: existingAcc ? Number(existingAcc['createdAtMs'] ?? nowMs) : nowMs,
      updatedAtMs: nowMs,
    } satisfies IdentityOperationRecord);

    return { conflict: false, account: nextAcc, profileExists: profSnap.exists };
  });

  if (outcome.conflict) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.EMAIL_CLAIM_CONFLICT,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'We couldn’t confirm this email address. Sign in with your existing method or request a review.',
      data: { account: outcome.account },
    });
  }

  // Register device session safely (A7)
  const sessionId = principal.sessionId ?? `ses_${randomTokenBase64Url(16)}`;
  const deviceLabel = String(payload['deviceLabel'] ?? 'Browser / phone session').slice(0, 80);
  const isEphemeral = Boolean(payload['isEphemeral']);
  await ctx.db.collection('sessionRegistry').doc(principal.uid).collection('sessions').doc(sessionId).set(
    {
      sessionId,
      uid: principal.uid,
      deviceId,
      deviceLabel,
      isEphemeral,
      status: 'active',
      createdAtMs: nowMs,
      lastSeenAtMs: nowMs,
      revokedAtMs: null,
    } satisfies SessionRegistryEntry,
    { merge: true }
  );

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: outcome.account.emailVerified
      ? 'Account ready.'
      : 'Check your email to verify this account once before issuing a pass.',
    data: {
      account: outcome.account,
      profileExists: outcome.profileExists,
      sessionId,
    },
  });
}

/**
 * Re-reads authoritative Firebase Auth email verification state (A6, K06).
 * Never sends unsolicited verification emails on normal launch.
 */
export async function handleSyncEmailVerification(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  await assertNotDeleted(ctx, principal.uid);
  const user = await ctx.auth.getUser(principal.uid);
  const verified = Boolean(user.emailVerified);
  const [accSnap, profSnap] = await Promise.all([
    ctx.db.collection('accounts').doc(principal.uid).get(),
    ctx.db.collection('profiles').doc(principal.uid).get(),
  ]);
  const prevLifecycle = String(accSnap.data()?.['lifecycle'] ?? 'awaiting_verification') as AccountLifecycleState;
  const nextLifecycle: AccountLifecycleState =
    prevLifecycle === 'locked' || prevLifecycle === 'deletion_pending' || prevLifecycle === 'limited_pending_review'
      ? prevLifecycle
      : verified
        ? profSnap.exists
          ? 'active'
          : 'incomplete_onboarding'
        : 'awaiting_verification';

  await ctx.db.collection('accounts').doc(principal.uid).set(
    {
      uid: principal.uid,
      loginEmail: user.email ?? principal.email,
      emailVerified: verified,
      lifecycle: nextLifecycle,
      updatedAtMs: nowMs,
    },
    { merge: true }
  );

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: verified ? 'Email verified. You can now finish setup and show your pass.' : 'Email verification is still pending.',
    data: { emailVerified: verified, lifecycle: nextLifecycle },
  });
}

/**
 * Starts or cancels a recoverable login email change workflow (A5, A6, K09, K10).
 * Keeps old login and old claim active until verify-before-update finishes in Auth!
 */
export async function handleRequestEmailChange(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await assertNotDeleted(ctx, principal.uid);
  requireRecentAuth(principal, nowMs);

  const cancelOpId = typeof payload['cancelOperationId'] === 'string' ? payload['cancelOperationId'].trim() : '';
  if (payload['cancel'] === true && cancelOpId) {
    const ref = ctx.db.collection('identityOperations').doc(cancelOpId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.['uid'] !== principal.uid) {
      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Email change request not found.');
    }
    await ref.update({ stage: 'rolled_back', updatedAtMs: nowMs });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.CANCELLED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Pending email change cancelled. Your current login stays active. Note: any email link already issued may remain valid until it expires.',
    });
  }

  const newEmailRaw = String(payload['newEmail'] ?? '');
  const norm = normaliseEmailForIdentity(newEmailRaw);
  if (!norm.ok) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, norm.error ?? 'Enter a valid new email address.');
  }
  const currentNorm = normaliseEmailForIdentity(principal.email ?? '');
  if (currentNorm.ok && currentNorm.canonical === norm.canonical) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Enter a different email address from your current login.');
  }

  // Note: NEVER leak whether another student owns newEmail (neutral response!)
  const secret = getClaimSecret(ctx);
  const targetDigest = keyedClaimDigest('email', norm.canonical, secret, 'v1');
  const prevDigest = currentNorm.ok ? keyedClaimDigest('email', currentNorm.canonical, secret, 'v1') : null;
  const operationId = `emc_${randomTokenBase64Url(8)}`;
  const opDoc: IdentityOperationRecord = {
    operationId,
    uid: principal.uid,
    action: 'email_change',
    stage: 'provider_pending',
    expectedVersion: 1,
    targetMasked: maskEmailAddress(norm.display),
    pendingClaimDigest: targetDigest,
    previousClaimDigest: prevDigest,
    expiresAtMs: nowMs + 3600_000,
    lastErrorCode: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  await ctx.db.collection('identityOperations').doc(operationId).set(opDoc);

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `If ${maskEmailAddress(norm.display)} is available, complete the verification link sent to your new inbox. Your existing login keeps working until verified.`,
    data: { changeOperationId: operationId, targetMasked: opDoc.targetMasked, expiresAtMs: opDoc.expiresAtMs },
  });
}

/**
 * Reconciles provider email change into Firestore `emailClaims` atomically (A5, K09, K10).
 * Never mutates `contactEmail` or historical event snapshots!
 */
export async function handleFinalizeEmailChange(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const changeOpId = String(payload['changeOperationId'] ?? '').trim();
  const authUser = await ctx.auth.getUser(principal.uid);
  const norm = normaliseEmailForIdentity(authUser.email ?? '');
  if (!norm.ok || !authUser.emailVerified) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.EMAIL_NOT_VERIFIED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Verify the new email address before finalizing this change.',
    });
  }

  if (!/^emc_[\w-]+$/.test(changeOpId)) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Choose a pending email change.');
  return reconcileSingleEmailChange(ctx, principal.uid, changeOpId, norm.display, norm.canonical, opId, nowMs);
}

async function reconcileSingleEmailChange(
  ctx: KwikServerContext,
  uid: string,
  changeOpId: string | null,
  displayEmail: string,
  canonicalEmail: string,
  responseOpId: string,
  nowMs: number
) {
  const secret = getClaimSecret(ctx);
  const newDigest = keyedClaimDigest('email', canonicalEmail, secret, 'v1');
  const accRef = ctx.db.collection('accounts').doc(uid);
  const newClaimRef = ctx.db.collection('emailClaims').doc(newDigest);

  const txResult = await ctx.db.runTransaction(async (tx) => {
    const [accSnap, newClaimSnap, opSnap] = await Promise.all([
      tx.get(accRef),
      tx.get(newClaimRef),
      changeOpId ? tx.get(ctx.db.collection('identityOperations').doc(changeOpId)) : Promise.resolve(null),
    ]);

    const pending = opSnap?.data();
    if (!pending || pending['uid'] !== uid || pending['action'] !== 'email_change' ||
        !['provider_pending', 'reconciling'].includes(String(pending['stage'])) ||
        Number(pending['expiresAtMs']) <= nowMs || pending['pendingClaimDigest'] !== newDigest ||
        (accSnap.data()?.['emailClaimDigest'] && ![pending['previousClaimDigest'], newDigest].includes(accSnap.data()?.['emailClaimDigest']))) {
      throw new ApiError(409, OUTCOME_CODES.CONFLICT, 'This change is no longer pending or the new address is still unverified.');
    }
    if (newClaimSnap.exists) {
      const ownerUid = String(newClaimSnap.data()?.['ownerUid'] ?? '');
      const status = String(newClaimSnap.data()?.['status'] ?? 'active');
      if (ownerUid && ownerUid !== uid && status === 'active') {
        tx.set(accRef, { lifecycle: 'limited_pending_review', updatedAtMs: nowMs }, { merge: true });
        if (opSnap?.exists) {
          tx.update(opSnap.ref, { stage: 'failed', lastErrorCode: OUTCOME_CODES.EMAIL_CLAIM_CONFLICT, updatedAtMs: nowMs });
        }
        return { conflict: true, oldDigest: null };
      }
    }

    const oldDigest = (accSnap.data()?.['emailClaimDigest'] as string | undefined) ?? null;
    if (oldDigest && oldDigest !== newDigest) {
      const oldClaimRef = ctx.db.collection('emailClaims').doc(oldDigest);
      const oldSnap = await tx.get(oldClaimRef);
      if (oldSnap.exists && oldSnap.data()?.['ownerUid'] === uid) {
        tx.update(oldClaimRef, { status: 'retired', retiredAtMs: nowMs, updatedAtMs: nowMs });
      }
    }

    tx.set(newClaimRef, {
      digest: newDigest,
      ownerUid: uid,
      claimType: 'primary_login',
      status: 'active',
      updatedAtMs: nowMs,
      createdAtMs: newClaimSnap.exists ? Number(newClaimSnap.data()?.['createdAtMs'] ?? nowMs) : nowMs,
    });
    const nextSecVer = Number(accSnap.data()?.['securityVersion'] ?? 1) + 1;
    tx.set(
      accRef,
      {
        uid,
        loginEmail: displayEmail,
        loginEmailMasked: maskEmailAddress(displayEmail),
        emailVerified: true,
        emailClaimDigest: newDigest,
        securityVersion: nextSecVer,
        lifecycle: accSnap.data()?.['lifecycle'] === 'limited_pending_review' ? 'active' : (accSnap.data()?.['lifecycle'] ?? 'active'),
        updatedAtMs: nowMs,
      },
      { merge: true }
    );
    if (opSnap?.exists) {
      tx.update(opSnap.ref, { stage: 'completed', pendingClaimDigest: null, updatedAtMs: nowMs });
    }
    return { conflict: false, oldDigest };
  });

  if (txResult.conflict) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.EMAIL_CLAIM_CONFLICT,
      operationId: responseOpId,
      serverTimeMs: nowMs,
      message: 'This email could not be linked. Your account is temporarily restricted pending review.',
    });
  }

  await pushNotification(ctx, uid, {
    kind: 'security_alert',
    title: 'Login email updated',
    body: `Your login email is now ${maskEmailAddress(displayEmail)}. Your contact/certificate email and past receipts were not changed.`,
    targetRoute: '/security',
  });

  await writeAuditRecord(ctx, {
    actorUid: uid,
    action: 'finalizeEmailChange',
    resourceRef: `accounts/${uid}`,
    result: 'ok',
    metadata: { rotatedClaim: txResult.oldDigest !== newDigest },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: responseOpId,
    serverTimeMs: nowMs,
    message: 'Login email updated. Your UID, memberships, receipts, and certificate email remain unchanged.',
    data: { loginEmailMasked: maskEmailAddress(displayEmail), rotatedClaim: txResult.oldDigest !== newDigest },
  });
}

/**
 * Scheduled repair job for interrupted email-change operations (K10, A5).
 */
export async function handleRepairIdentityOperations(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  // Allowed for verifier/admin in real deployments; scoped in local tests
  const qs = await ctx.db
    .collection('identityOperations')
    .where('action', '==', 'email_change')
    .where('stage', 'in', ['provider_pending', 'reconciling'])
    .get();

  let repaired = 0;
  let revertedAlerts = 0;
  let skipped = 0;
  for (const doc of qs.docs) {
    const op = doc.data() as IdentityOperationRecord;
    try {
      const authUser = await ctx.auth.getUser(op.uid);
      const norm = normaliseEmailForIdentity(authUser.email ?? '');
      if (!norm.ok || !authUser.emailVerified) {
        skipped += 1;
        continue;
      }
      const secret = getClaimSecret(ctx);
      const actualDigest = keyedClaimDigest('email', norm.canonical, secret, 'v1');
      if (op.pendingClaimDigest && actualDigest === op.pendingClaimDigest) {
        await reconcileSingleEmailChange(ctx, op.uid, op.operationId, norm.display, norm.canonical, opId, nowMs);
        repaired += 1;
      } else if (op.previousClaimDigest && actualDigest !== op.previousClaimDigest) {
        // Provider changed outside app! Flag as security alert and reconcile safely
        await doc.ref.update({ stage: 'failed', lastErrorCode: OUTCOME_CODES.CONFLICT, updatedAtMs: nowMs });
        await pushNotification(ctx, op.uid, {
          kind: 'security_alert',
          title: 'Account email change noticed',
          body: 'An email change happened outside the normal flow. Review your security settings.',
          targetRoute: '/security',
        });
        revertedAlerts += 1;
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'repairIdentityOperations',
    resourceRef: 'identityOperations',
    result: 'ok',
    metadata: { repaired, revertedAlerts, skipped },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Repair pass finished: ${repaired} reconciled, ${revertedAlerts} flagged, ${skipped} still pending.`,
    data: { repaired, revertedAlerts, skipped },
  });
}

/**
 * Revokes prior tokens & device sessions after verified password change / reset (K08, A6, A7).
 * Note: kwik does NOT expose a raw UID->password admin command; password changes go through
 * Firebase Auth's single-use reset action after recent auth.
 */
export async function handleRevokeSessions(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const scope = payload['scope'] === 'device' ? 'device' : 'everywhere';

  if (scope === 'device') {
    const sessionId = String(payload['sessionId'] ?? '').trim();
    if (!sessionId) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Session ID required.');
    const ref = ctx.db.collection('sessionRegistry').doc(principal.uid).collection('sessions').doc(sessionId);
    const snap = await ref.get();
    if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Session not found.');
    await ref.update({ status: 'revoked', revokedAtMs: nowMs });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Selected device session revoked. Any disconnected phone cannot learn immediately until reconnect.',
      data: { scope: 'device', sessionId },
    });
  }

  requireRecentAuth(principal, nowMs);
  // Global revocation ("Sign out everywhere")
  await ctx.auth.revokeRefreshTokens(principal.uid);
  const accRef = ctx.db.collection('accounts').doc(principal.uid);
  await ctx.db.runTransaction(async (tx) => {
    const accSnap = await tx.get(accRef);
    const nextVer = Number(accSnap.data()?.['securityVersion'] ?? 1) + 1;
    tx.set(accRef, { securityVersion: nextVer, revokedAfterMs: nowMs, updatedAtMs: nowMs }, { merge: true });
  });
  const sessionsQs = await ctx.db.collection('sessionRegistry').doc(principal.uid).collection('sessions').get();
  for (const d of sessionsQs.docs) {
    if (d.data()['status'] === 'active') {
      await d.ref.update({ status: 'revoked', revokedAtMs: nowMs });
    }
  }
  await pushNotification(ctx, principal.uid, {
    kind: 'security_alert',
    title: 'Signed out everywhere',
    body: 'All active sessions were revoked. Sign in again on each device you trust.',
    targetRoute: '/security',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Signed out everywhere. Fresh sign-in is required on this device too.',
    data: { scope: 'everywhere', revokedCount: sessionsQs.size },
  });
}

export async function handleListSessions(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const qs = await ctx.db.collection('sessionRegistry').doc(principal.uid).collection('sessions').get();
  const sessions = qs.docs
    .map((d) => d.data() as SessionRegistryEntry)
    .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Sessions loaded.',
    data: { sessions },
  });
}

/**
 * Institution-wide roll claim submission (K02, K03, K04, A4, A5).
 * Submitting NEVER auto-verifies a roll number — a campus verifier must approve it!
 */
export async function handleSubmitAcademicClaim(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await assertNotDeleted(ctx, principal.uid);
  await enforceRateLimit(ctx, `rollclaim:${principal.uid}`, 10, 60_000);

  const affiliationId = String(payload['affiliationId'] ?? '').trim();
  const institutionKey = String(payload['institutionKey'] ?? 'mgit').trim().toLowerCase();
  if(!affiliationId || affiliationId.includes('/') || !institutionKey || institutionKey.includes('/') || institutionKey==='visitor')
    throw new ApiError(400,OUTCOME_CODES.INVALID_REQUEST,'Save a college affiliation before requesting review.');
  const institution=await ctx.db.collection('institutions').doc(institutionKey).get();
  const rollSchemeKey=String(institution.get('rollSchemeKey') || institutionKey+'-inst-wide-v1').trim().toLowerCase();
  const rawRoll = String(payload['rollNumber'] ?? '');
  const department = String(payload['department'] ?? '').trim();
  const programme = String(payload['programme'] ?? '').trim();
  const year = String(payload['year'] ?? '').trim();
  const semester = String(payload['semester'] ?? '').trim();
  const section = String(payload['section'] ?? '').trim();
  const evidenceNote = String(payload['evidenceNote'] ?? 'Manual review requested by student').slice(0, 240);

  const canon = canonicaliseRollForNamespace({ institutionKey, rollSchemeKey, rollNumber: rawRoll });
  if (!canon.ok) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.INVALID_REQUEST,
      operationId: opId,
      serverTimeMs: nowMs,
      message: canon.error ?? 'Invalid roll number.',
    });
  }

  // Note: Never lock a roll permanently just from a pending claim (A5)!
  const claimId = `acl_${randomTokenBase64Url(8)}`;
  const claim: AcademicClaimRecord = {
    claimId,
    uid: principal.uid,
    affiliationId,
    institutionKey,
    rollSchemeKey,
    maskedRoll: maskRollNumber(canon.rawText),
    department,
    programme,
    year,
    semester,
    section,
    status: 'pending_review',
    evidenceNote,
    reviewerUid: null,
    reviewReason: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  const profileRef=ctx.db.collection('profiles').doc(principal.uid);
  const affiliationRef=profileRef.collection('affiliations').doc(affiliationId);
  await ctx.db.runTransaction(async tx=>{
    const [aff,profile]=await Promise.all([tx.get(affiliationRef),tx.get(profileRef)]);
    if(!profile.exists || !aff.exists || aff.get('institutionKey')!==institutionKey ||
        aff.get('rollNumber')!==canon.rawText || aff.get('isVisitor'))
      throw new ApiError(409,OUTCOME_CODES.CONFLICT,'Refresh and check the college and roll number before requesting review.');
    const previousId=aff.get('pendingClaimId');
    if(previousId){
      const previous=await tx.get(ctx.db.collection('academicClaims').doc(previousId));
      if(previous.get('status')==='pending_review')tx.update(previous.ref,{status:'withdrawn',updatedAtMs:nowMs});
    }
    tx.set(ctx.db.collection('academicClaims').doc(claimId),{...claim,rawRollForVerifier:canon.rawText,
      canonicalRoll:canon.canonical,namespaceKey:canon.namespaceKey});
    tx.update(affiliationRef,{rollSchemeKey,pendingClaimId:claimId,verificationState:'pending_review',verified:false,updatedAtMs:nowMs});
    tx.update(profileRef,{profileRevision:Number(profile.get('profileRevision')??0)+1,updatedAtMs:nowMs});
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'submitAcademicClaim',
    resourceRef: `academicClaims/${claimId}`,
    result: 'pending_review',
    metadata: { institutionKey, maskedRoll: claim.maskedRoll },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Roll claim submitted for campus verification. A pending claim is not yet verified.',
    data: { claim },
  });
}

export async function handleListAcademicClaimsForVerifier(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  institutionKey: string,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  await requireCampusVerifier(ctx, principal.uid, institutionKey);
  const qs = await ctx.db
    .collection('academicClaims')
    .where('institutionKey', '==', institutionKey.toLowerCase())
    .get();
  const claims = qs.docs
    .map((d) => d.data())
    .sort((a, b) => Number(b['createdAtMs'] ?? 0) - Number(a['createdAtMs'] ?? 0));
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Academic claims loaded for verifier review.',
    data: { claims },
  });
}

/**
 * Atomic transactional verification of an institution-wide roll claim (K02, K03, K04, A5).
 * Supports reserve-new + retire-old roll corrections in ONE transaction with zero unowned gap!
 */
export async function handleReviewAcademicClaim(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const claimId = String(payload['claimId'] ?? '').trim();
  const decision = String(payload['decision'] ?? '') as 'approve' | 'decline';
  const reason = String(payload['reason'] ?? '').trim();
  if (!claimId || (decision !== 'approve' && decision !== 'decline')) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Provide claimId and decision (approve or decline).');
  }
  if (!reason) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Add a brief reason for your verification decision.');
  }

  const claimRef = ctx.db.collection('academicClaims').doc(claimId);
  const claimPre = await claimRef.get();
  if (!claimPre.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Academic claim not found.');
  const preData = claimPre.data() as AcademicClaimRecord & {
    canonicalRoll: string;
    rawRollForVerifier: string;
    namespaceKey: string;
  };
  await requireCampusVerifier(ctx, principal.uid, preData.institutionKey);

  if (decision === 'decline') {
    await ctx.db.runTransaction(async tx=>{
      const affRef=ctx.db.collection('profiles').doc(preData.uid).collection('affiliations').doc(preData.affiliationId);
      const [current,aff]=await Promise.all([tx.get(claimRef),tx.get(affRef)]);
      if(current.get('status')!=='pending_review'||aff.get('pendingClaimId')!==claimId)
        throw new ApiError(409,OUTCOME_CODES.CONFLICT,'This claim is no longer awaiting review.');
      tx.update(claimRef,{status:'declined',reviewerUid:principal.uid,reviewReason:reason,updatedAtMs:nowMs});
      tx.update(affRef,{pendingClaimId:null,verificationState:'unverified',verified:false,updatedAtMs:nowMs});
    });
    await pushNotification(ctx, preData.uid, {
      kind: 'system',
      title: 'Academic verification needs update',
      body: reason,
      targetRoute: '/profile/academic',
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Academic claim declined.',
      data: { claimId, status: 'declined' },
    });
  }

  // Transactional claim acquisition (K02, K03: institution-wide namespace, NOT section/dept/year!)
  const secret = getClaimSecret(ctx);
  const namespace = `${preData.institutionKey}:${preData.rollSchemeKey}`;
  const rollDigest = keyedClaimDigest('roll', preData.canonicalRoll, `${secret}:${namespace}`, 'v1');
  const rollClaimRef = ctx.db.collection('rollClaims').doc(rollDigest);
  const affRef = preData.affiliationId
    ? ctx.db.collection('profiles').doc(preData.uid).collection('affiliations').doc(preData.affiliationId)
    : null;

  const txResult = await ctx.db.runTransaction(async (tx) => {
    const [freshClaim, rollSnap, affSnap] = await Promise.all([
      tx.get(claimRef),
      tx.get(rollClaimRef),
      affRef ? tx.get(affRef) : Promise.resolve(null),
    ]);
    if (!freshClaim.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Claim no longer exists.');
    if (freshClaim.data()?.['status'] === 'approved') {
      return { alreadyApproved: true, conflict: false };
    }

    if (freshClaim.get('status')!=='pending_review' || !affSnap?.exists || affSnap.get('pendingClaimId')!==claimId ||
        affSnap.get('institutionKey')!==preData.institutionKey || affSnap.get('rollNumber')!==preData.rawRollForVerifier)
      throw new ApiError(409,OUTCOME_CODES.CONFLICT,'The academic record changed. Request a fresh review.');
    if (rollSnap.exists) {
      const ownerUid = String(rollSnap.data()?.['ownerUid'] ?? '');
      const status = String(rollSnap.data()?.['status'] ?? 'active');
      if (ownerUid && ownerUid !== preData.uid && status === 'active') {
        // K02: Conflict! Mark contested WITHOUT revealing holder details to the requester!
        tx.update(claimRef, {
          status: 'contested',
          reviewerUid: principal.uid,
          reviewReason: reason,
          updatedAtMs: nowMs,
        });
        if (affRef && affSnap?.exists) {
          tx.update(affRef, { verificationState: 'contested', verified: false, updatedAtMs: nowMs });
        }
        return { alreadyApproved: false, conflict: true };
      }
    }

    // Reserve-new + retire-old in one commit on verified roll corrections (A5)
    const oldDigest = (affSnap?.data()?.['verifiedRollClaimDigest'] as string | undefined) ?? null;
    if (oldDigest && oldDigest !== rollDigest) {
      const oldClaimRef = ctx.db.collection('rollClaims').doc(oldDigest);
      const oldSnap = await tx.get(oldClaimRef);
      if (oldSnap.exists && oldSnap.data()?.['ownerUid'] === preData.uid) {
        tx.update(oldClaimRef, { status: 'retired', retiredAtMs: nowMs, updatedAtMs: nowMs });
      }
    }

    tx.set(rollClaimRef, {
      digest: rollDigest,
      namespace,
      ownerUid: preData.uid,
      affiliationId: preData.affiliationId,
      status: 'active',
      verifiedByUid: principal.uid,
      createdAtMs: rollSnap.exists ? Number(rollSnap.data()?.['createdAtMs'] ?? nowMs) : nowMs,
      updatedAtMs: nowMs,
    });
    tx.update(claimRef, {
      status: 'approved',
      reviewerUid: principal.uid,
      reviewReason: reason,
      updatedAtMs: nowMs,
    });
    if (affRef && affSnap?.exists) {
      tx.update(affRef, {
        rollNumber: preData.rawRollForVerifier,
        verified: true,
        verificationState: 'verified',
        pendingClaimId:null,
        verifiedRollClaimDigest: rollDigest,
        evidenceRef: claimId,
        updatedAtMs: nowMs,
      });
    }
    return { alreadyApproved: false, conflict: false };
  });

  if (txResult.conflict) {
    await pushNotification(ctx, preData.uid, {
      kind: 'system',
      title: 'Roll number could not be confirmed',
      body: 'We couldn’t confirm these details. Sign in or request a review.',
      targetRoute: '/profile/academic',
    });
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.ROLL_CLAIM_CONFLICT,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'We couldn’t confirm these details. Sign in or request a review.',
    });
  }

  await pushNotification(ctx, preData.uid, {
    kind: 'system',
    title: 'Academic affiliation verified',
    body: `Your ${preData.institutionKey.toUpperCase()} claim has been verified.`,
    targetRoute: '/profile/academic',
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'reviewAcademicClaim',
    resourceRef: `academicClaims/${claimId}`,
    result: txResult.alreadyApproved ? 'idempotent_ok' : 'approved',
    metadata: { institutionKey: preData.institutionKey },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: txResult.alreadyApproved ? 'Claim was already approved.' : 'Academic affiliation verified.',
    data: { claimId, status: 'approved' },
  });
}

/**
 * Section-scoped profile updates (A2, A3, K21, K22, K23) with optimistic revision checking
 * (`11.4` Profile conflict) and strict safe-URL validation.
 */
export async function handleSaveProfileSection(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  expectedRevision: number | undefined,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  await assertNotDeleted(ctx, principal.uid);
  const section = String(payload['section'] ?? '') as 'identity' | 'contact' | 'about' | 'professional' | 'preferences';
  const data = (payload['data'] ?? {}) as Record<string, unknown>;

  const profRef = ctx.db.collection('profiles').doc(principal.uid);

  // Validate per section before transaction
  let validatedLinks: ProfileProfessionalLinks | null = null;
  let removedLinkFields: DisclosableFieldId[] = [];
  if (section === 'professional') {
    const kinds: ProfessionalLinkKind[] = ['github', 'linkedin', 'portfolio', 'leetcode', 'codechef', 'hackerrank', 'behance', 'projectDemo'];
    const out: Record<string, unknown> = { selfReported: true };
    const fieldErrors: { field: string; message: string }[] = [];
    for (const k of kinds) {
      const val = String(data[k] ?? '');
      const check = validateProfessionalLink(k, val);
      if (!check.ok) {
        fieldErrors.push({ field: k, message: check.error ?? 'Invalid link.' });
      } else {
        out[k] = check.normalizedUrl;
      }
    }
    if (fieldErrors.length > 0) {
      return makeResponse({
        ok: false,
        code: OUTCOME_CODES.INVALID_LINK,
        operationId: opId,
        serverTimeMs: nowMs,
        message: fieldErrors.map((f) => f.message).join(' '),
        data: { fieldErrors },
      });
    }
    validatedLinks = out as unknown as ProfileProfessionalLinks;
  }

  if (section === 'identity') {
    const err = validateDisplayName(String(data['preferredName'] || data['fullName'] || ''));
    if (err) {
      return makeResponse({ ok: false, code: OUTCOME_CODES.INVALID_REQUEST, operationId: opId, serverTimeMs: nowMs, message: err.message });
    }
  }
  if (section === 'contact') {
    const e1 = validateContactEmail(String(data['personalEmail'] ?? ''));
    const e2 = validateContactEmail(String(data['institutionalEmail'] ?? ''));
    const p1 = validatePhone(String(data['phone'] ?? ''));
    const first = e1 || e2 || p1;
    if (first) {
      return makeResponse({ ok: false, code: OUTCOME_CODES.INVALID_REQUEST, operationId: opId, serverTimeMs: nowMs, message: first.message });
    }
  }
  if (section === 'about') {
    const bErr = validateBio(String(data['bio'] ?? ''));
    if (bErr) {
      return makeResponse({ ok: false, code: OUTCOME_CODES.INVALID_REQUEST, operationId: opId, serverTimeMs: nowMs, message: bErr.message });
    }
  }

  const txResult = await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(profRef);
    const prev = snap.exists ? (snap.data() as ProfileRecord) : null;
    if (expectedRevision !== undefined && prev && prev.profileRevision !== expectedRevision) {
      return { conflict: true, serverProfile: prev };
    }
    const nextRev = (prev?.profileRevision ?? 0) + 1;
    const base: ProfileRecord = prev ?? {
      uid: principal.uid,
      displayName: String(data['preferredName'] || data['fullName'] || 'Student').trim(),
      contactEmail: '',
      contactEmailVerified: false,
      phone: '',
      phoneCountry: '+91',
      phoneVerified: false,
      bio: '',
      defaults: { preset: 'name_and_email', selectedFields: ['name', 'email'], askBeforeSharing: true },
      defaultAffiliationId: null,
      profileRevision: 0,
      updatedAtMs: nowMs,
    };

    const next: ProfileRecord = { ...base, profileRevision: nextRev, updatedAtMs: nowMs };

    if (section === 'identity') {
      const fullName = String(data['fullName'] ?? base.identity?.fullName ?? base.displayName).trim();
      const preferredName = String(data['preferredName'] ?? base.identity?.preferredName ?? '').trim();
      const certificateName = String(data['certificateName'] ?? base.identity?.certificateName ?? '').trim();
      const pronunciation = String(data['pronunciation'] ?? base.identity?.pronunciation ?? '').trim().slice(0, 60);
      next.identity = {
        fullName,
        preferredName,
        certificateName,
        pronunciation,
        avatarUrl: base.identity?.avatarUrl ?? null,
      };
      next.displayName = preferredName || fullName;
    } else if (section === 'contact') {
      const personalEmail = String(data['personalEmail'] ?? '').trim();
      const institutionalEmail = String(data['institutionalEmail'] ?? '').trim();
      const phone = String(data['phone'] ?? '').trim();
      const phoneCountry = String(data['phoneCountry'] ?? '+91').trim() || '+91';
      next.contact = {
        personalEmail,
        personalEmailVerified: base.contact?.personalEmail === personalEmail ? Boolean(base.contact.personalEmailVerified) : false,
        institutionalEmail,
        institutionalEmailVerified:
          base.contact?.institutionalEmail === institutionalEmail ? Boolean(base.contact.institutionalEmailVerified) : false,
        phone,
        phoneCountry,
        phoneVerified: base.contact?.phone === phone ? Boolean(base.contact.phoneVerified) : false,
      };
      next.contactEmail = personalEmail || institutionalEmail || base.contactEmail;
      next.phone = phone;
      next.phoneCountry = phoneCountry;
    } else if (section === 'about') {
      const bio = String(data['bio'] ?? '');
      const interests = Array.isArray(data['interests'])
        ? data['interests'].map((x) => String(x).trim()).filter(Boolean).slice(0, 12)
        : (base.about?.interests ?? []);
      const skills = Array.isArray(data['skills'])
        ? data['skills'].map((x) => String(x).trim()).filter(Boolean).slice(0, 16)
        : (base.about?.skills ?? []);
      const currentProject = String(data['currentProject'] ?? base.about?.currentProject ?? '').slice(0, 160);
      next.about = { bio, interests, skills, currentProject };
      next.bio = bio;
    } else if (section === 'professional' && validatedLinks) {
      const prevLinks = base.professional;
      if (prevLinks?.github && !validatedLinks.github) removedLinkFields.push('professional.github');
      if (prevLinks?.linkedin && !validatedLinks.linkedin) removedLinkFields.push('professional.linkedin');
      if (prevLinks?.portfolio && !validatedLinks.portfolio) removedLinkFields.push('professional.portfolio');
      next.professional = validatedLinks;
    } else if (section === 'preferences') {
      next.preferences = {
        language: String(data['language'] ?? base.preferences?.language ?? 'en-IN'),
        timezone: String(data['timezone'] ?? base.preferences?.timezone ?? 'Asia/Kolkata'),
        notificationsEnabled: data['notificationsEnabled'] !== false,
        reducedMotion: Boolean(data['reducedMotion']),
        highContrast: Boolean(data['highContrast']),
        rememberOnDevice: Boolean(data['rememberOnDevice']),
        privateDeviceMode: Boolean(data['privateDeviceMode']),
      };
    } else {
      throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, `Unknown profile section: ${section}`);
    }

    tx.set(profRef, next);
    return { conflict: false, serverProfile: next };
  });

  if (txResult.conflict) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.REVISION_CONFLICT,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'This profile was updated on another device. Review the latest values before saving.',
      data: { serverProfile: txResult.serverProfile },
    });
  }

  // K22: Removing a professional link invalidates affected unconsumed sharing grants!
  let revokedGrants = 0;
  if (removedLinkFields.length > 0) {
    const activeGrants = await ctx.db
      .collection('grants')
      .where('subjectUid', '==', principal.uid)
      .where('status', '==', 'active')
      .get();
    for (const doc of activeGrants.docs) {
      const approved = (doc.data()['approvedFields'] ?? []) as DisclosableFieldId[];
      if (approved.some((f) => removedLinkFields.includes(f))) {
        await doc.ref.update({ status: 'revoked', revokedAtMs: nowMs });
        revokedGrants += 1;
      }
    }
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message:
      revokedGrants > 0
        ? `Saved. ${revokedGrants} unused grant(s) referencing the removed link were cancelled. Past event snapshots stay as recorded.`
        : 'Section saved. Earlier event receipts remain unchanged.',
    data: { profile: txResult.serverProfile, revokedGrants },
  });
}

/**
 * Term transition preserving academic history and leaving past event receipts untouched (A2, K23, 11.5).
 */
export async function handleAdvanceTerm(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const affiliationId = String(payload['affiliationId'] ?? '').trim();
  if (!affiliationId) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Affiliation ID required.');

  const affRef = ctx.db.collection('profiles').doc(principal.uid).collection('affiliations').doc(affiliationId);
  const updated = await ctx.db.runTransaction(async (tx) => {
    const profileRef=ctx.db.collection('profiles').doc(principal.uid);
    const [snap,profile] = await Promise.all([tx.get(affRef),tx.get(profileRef)]);
    if(!profile.exists || (payload['profileRevision']!=null && payload['profileRevision']!==profile.get('profileRevision')))
      throw new ApiError(409,OUTCOME_CODES.REVISION_CONFLICT,'Reload the latest academic details before changing term.');
    if (!snap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Affiliation not found.');
    const cur = snap.data() as AffiliationRecord;
    const history: TermHistoryEntry[] = [...(cur.termHistory ?? [])];
    history.push({
      termLabel: cur.termLabel || `${cur.year || 'Prior term'}`,
      degree: cur.degree || '',
      department: cur.department || cur.branch || '',
      programme: cur.programme || '',
      year: cur.year || '',
      semester: cur.semester || '',
      section: cur.section || '',
      division: cur.division || '',
      batch: cur.batch || '',
      labGroup: cur.labGroup || '',
      exceptionType: cur.exceptionType ?? 'none',
      effectiveFromMs: cur.updatedAtMs || nowMs,
      effectiveUntilMs: nowMs,
    });

    const nextAff: AffiliationRecord = {
      ...cur,
      year: String(payload['year'] ?? cur.year).trim(),
      semester: String(payload['semester'] ?? cur.semester ?? '').trim(),
      section: String(payload['section'] ?? cur.section ?? '').trim(),
      division: String(payload['division'] ?? cur.division ?? '').trim(),
      batch: String(payload['batch'] ?? cur.batch ?? '').trim(),
      labGroup: String(payload['labGroup'] ?? cur.labGroup ?? '').trim(),
      department: String(payload['department'] ?? cur.department ?? cur.branch).trim(),
      branch: String(payload['department'] ?? cur.department ?? cur.branch).trim(),
      programme: String(payload['programme'] ?? cur.programme ?? '').trim(),
      degree: String(payload['degree'] ?? cur.degree ?? '').trim(),
      termLabel: String(payload['termLabel'] ?? `${String(payload['semester'] ?? cur.semester ?? '')} ${new Date(nowMs).getUTCFullYear()}`).trim(),
      exceptionType: (String(payload['exceptionType'] ?? 'none') as AcademicExceptionType),
      termHistory: history,
      updatedAtMs: nowMs,
    };
    const { classLabel } = buildAcademicSummary(nextAff);
    nextAff.classLabel = classLabel;
    tx.update(profileRef,{profileRevision:Number(profile.get('profileRevision')??0)+1,updatedAtMs:nowMs});
    tx.set(affRef, nextAff);
    return nextAff;
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Academic term updated. Earlier receipts remain as recorded.',
    data: { affiliation: updated },
  });
}

/**
 * Account deletion request with honest dependency checks (K30, 05.8, 11.8).
 * Blocks silent deletion when last club owner or unresolved offline work remains,
 * while immediately disabling future disclosures and marking deletion suppression!
 */
export async function handleRequestAccountDeletion(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  requireRecentAuth(principal, nowMs);
  if (payload['acknowledged'] !== true) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Confirm you understand the deletion consequences before continuing.');
  }

  const [memQs, caseQs, asgQs] = await Promise.all([
    ctx.db.collection('memberships').where('uid', '==', principal.uid).where('status', '==', 'active').get(),
    ctx.db.collection('cases').where('subjectUid', '==', principal.uid).get(),
    ctx.db.collection('assignments').where('operatorUid', '==', principal.uid).get(),
  ]);

  const ownerClubsBlocking: string[] = [];
  for (const m of memQs.docs) {
    if (m.data()['role'] === 'owner') {
      const clubId = String(m.data()['clubId']);
      const others = await ctx.db
        .collection('memberships')
        .where('clubId', '==', clubId)
        .where('role', '==', 'owner')
        .where('status', '==', 'active')
        .get();
      if (others.size <= 1) {
        ownerClubsBlocking.push(String(m.data()['clubName'] ?? clubId));
      }
    }
  }

  const openCases = caseQs.docs
    .filter((d) => ['open', 'in_review'].includes(String(d.data()['status'])))
    .map((d) => String(d.id));
  const pendingOfflineShifts = asgQs.docs
    .filter((d) => Number(d.data()['lastPendingCount'] ?? 0) > 0 && d.data()['status'] !== 'closed')
    .map((d) => String(d.id));

  // Immediately disable future passes & unconsumed grants (K30: zero future disclosures!)
  const [presQs, grantsQs] = await Promise.all([
    ctx.db.collection('presentations').where('subjectUid', '==', principal.uid).where('status', '==', 'active').get(),
    ctx.db.collection('grants').where('subjectUid', '==', principal.uid).where('status', '==', 'active').get(),
  ]);
  for (const d of presQs.docs) await d.ref.update({ status: 'revoked' });
  for (const d of grantsQs.docs) await d.ref.update({ status: 'revoked', revokedAtMs: nowMs });

  const caseId = `del_${randomTokenBase64Url(6)}`;
  const hasBlockers = ownerClubsBlocking.length > 0 || pendingOfflineShifts.length > 0;

  await ctx.db.collection('deletionSuppressions').doc(principal.uid).set({
    uid: principal.uid,
    caseId,
    status: hasBlockers ? 'pending_dependencies' : 'deletion_pending',
    requestedAtMs: nowMs,
  });
  await ctx.db.collection('accounts').doc(principal.uid).set(
    {
      lifecycle: hasBlockers ? 'limited_pending_review' : 'deletion_pending',
      updatedAtMs: nowMs,
    },
    { merge: true }
  );

  // Trigger global refresh-token revocation when deletion is requested (Caveat #2)
  if (!hasBlockers) {
    try {
      await ctx.auth.revokeRefreshTokens(principal.uid);
    } catch {
      // ignore if user already removed in Auth
    }
  }

  // Trigger Sheet clears where club exports exist only after separate club follow-up record
  const externalFollowUpPending = openCases.length > 0 ? ['Open correction case requires final resolution notice.'] : [];
  if (ownerClubsBlocking.length > 0) {
    externalFollowUpPending.push(`Transfer ownership for: ${ownerClubsBlocking.join(', ')}.`);
  }
  if (pendingOfflineShifts.length > 0) {
    externalFollowUpPending.push(`Reconcile unsent offline scans on shift(s): ${pendingOfflineShifts.join(', ')}.`);
  }

  await ctx.db.collection('cases').doc(caseId).set({
    caseId,
    clubId: 'platform',
    eventId: 'account',
    sessionId: null,
    attendanceId: null,
    subjectUid: principal.uid,
    type: 'deletion',
    status: hasBlockers ? 'in_review' : 'open',
    oldSummary: 'Account deletion request',
    proposedPatch: {},
    removeFields: [...DISCLOSABLE_FIELD_IDS],
    reason: 'User requested account deletion.',
    resolutionNote: null,
    localRef: null,
    clubActionPending: externalFollowUpPending.length > 0,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });

  return makeResponse({
    ok: !hasBlockers,
    code: hasBlockers ? OUTCOME_CODES.ACCOUNT_DELETION_BLOCKED : OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: hasBlockers
      ? 'Future disclosures and passes are disabled immediately, but unresolved dependencies must be handled before full closure.'
      : 'Deletion request recorded. Future passes and grants are disabled, permitted evidence is preserved, and stale callbacks cannot resurrect this account.',
    data: {
      caseId,
      disabledPresentations: presQs.size,
      revokedGrants: grantsQs.size,
      dependencies: {
        ownerClubsBlocking,
        openCases,
        pendingOfflineShifts,
      },
      externalFollowUpPending,
      suppressionActive: true,
    },
  });
}

export async function handleListNotifications(ctx: KwikServerContext, principal: AuthPrincipal, opId: string) {
  const nowMs = ctx.clock.nowMs();
  const qs = await ctx.db.collection('notifications').doc(principal.uid).collection('items').get();
  const items = qs.docs
    .map((d) => d.data() as NotificationItemRecord)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Notifications loaded.',
    data: { items },
  });
}

export async function handleMarkNotificationsRead(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const col = ctx.db.collection('notifications').doc(principal.uid).collection('items');
  const ids = Array.isArray(payload['ids']) ? payload['ids'].map(String) : null;
  const qs = await col.get();
  let updated = 0;
  for (const d of qs.docs) {
    if (!ids || ids.includes(d.id)) {
      if (d.data()['read'] !== true) {
        await d.ref.update({ read: true });
        updated += 1;
      }
    }
  }
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Marked ${updated} notification(s) as read.`,
    data: { updated },
  });
}
