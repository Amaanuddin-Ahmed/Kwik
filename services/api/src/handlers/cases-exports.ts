import {
  buildSafeCsv,
  buildManagedHeaders,
  FULL_MANAGED_HEADERS,
  OUTCOME_CODES,
  projectRowValues,
  type AttendanceRecord,
  type CaseRecord,
  type DisclosableFieldId,
  type EventRecord,
} from '@kwik/contracts';
import { formatIsoWithOffset } from '@kwik/domain';
import {
  buildGoogleOAuthAuthorizeUrl,
  encryptSecret,
  exchangeGoogleAuthCode,
  generatePkcePair,
  processExportJob,
  randomTokenBase64Url,
  reconcileDestination,
  sha256Hex,
} from '@kwik/worker';
import type { KwikServerContext } from '../firebase.js';
import {
  ApiError,
  createFirestoreWorkerStore,
  jobDocToWorkerState,
  makeResponse,
  requireClubRole,
  requireRecentAuth,
  writeAuditRecord,
  type AuthPrincipal,
} from '../helpers.js';

export async function handleFileCase(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const type = String(payload['type'] ?? 'missing_attendance') as CaseRecord['type'];
  const eventId = String(payload['eventId'] ?? '').trim();
  const attendanceId = payload['attendanceId'] ? String(payload['attendanceId']).trim() : null;
  const reason = String(payload['reason'] ?? '').trim();
  const proposedPatch = (payload['proposedPatch'] ?? {}) as Partial<Record<DisclosableFieldId, string>>;
  const removeFields = Array.isArray(payload['removeFields']) ? (payload['removeFields'].map(String) as DisclosableFieldId[]) : [];

  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;

  let oldSummary = 'No attendance record yet';
  let sessionId: string | null = payload['sessionId'] ? String(payload['sessionId']) : null;
  let localRef: string | null = payload['localRef'] ? String(payload['localRef']) : null;

  if (attendanceId) {
    const attSnap = await ctx.db.collection('attendance').doc(attendanceId).get();
    if (!attSnap.exists || attSnap.data()?.['subjectUid'] !== principal.uid) {
      throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'You can only file a request for your own attendance.');
    }
    const att = attSnap.data() as AttendanceRecord;
    sessionId = att.sessionId;
    localRef = att.localRowRef;
    oldSummary = `Receipt ${att.receiptSuffix} (rev ${att.currentRevision})`;
  }

  const caseId = `cas_${randomTokenBase64Url(6)}`;
  const doc: CaseRecord = {
    caseId,
    clubId: ev.clubId,
    eventId: ev.eventId,
    sessionId,
    attendanceId,
    subjectUid: principal.uid,
    type,
    status: 'open',
    oldSummary,
    proposedPatch,
    removeFields,
    reason: reason || `Requested ${type.replace('_', ' ')}`,
    resolutionNote: null,
    localRef,
    clubActionPending: false,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  await ctx.db.collection('cases').doc(caseId).set(doc);
  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId: ev.eventId,
    action: 'fileCase',
    resourceRef: `cases/${caseId}`,
    result: type,
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Case ${caseId} submitted. Track progress from your history.`,
    data: { case: doc },
  });
}

export async function handleListCases(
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
  const qs = await ctx.db.collection('cases').where('eventId', '==', eventId).get();
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Cases loaded.',
    data: { cases: qs.docs.map((d) => d.data() as CaseRecord) },
  });
}

/**
 * Resolves corrections (A03), field removal (D04), and deletions with suppression (D08).
 */
export async function handleResolveCase(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const caseId = String(payload['caseId'] ?? '').trim();
  const approve = payload['decision'] === 'approve';
  const resolutionNote = String(payload['resolutionNote'] ?? '').trim();

  const caseRef = ctx.db.collection('cases').doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Case not found.');
  const c = caseSnap.data() as CaseRecord;
  await requireClubRole(ctx, principal.uid, c.clubId, ['owner', 'admin', 'lead']);

  if (!approve) {
    await caseRef.update({
      status: 'declined',
      resolutionNote: resolutionNote || 'Declined after review.',
      updatedAtMs: nowMs,
    });
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.DECLINED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Case declined with recorded reason.',
    });
  }

  let scheduledJobId: string | null = null;
  let clubActionPending = false;

  if (c.attendanceId && (c.type === 'correction' || c.type === 'field_removal' || c.type === 'deletion')) {
    const attRef = ctx.db.collection('attendance').doc(c.attendanceId);
    const intRef = ctx.db.collection('integrations').doc(`${c.clubId}_${c.eventId}`);

    await ctx.db.runTransaction(async (tx) => {
      const [attSnap, intSnap] = await Promise.all([tx.get(attRef), tx.get(intRef)]);
      if (!attSnap.exists) return;
      const att = attSnap.data() as AttendanceRecord;
      const snapRef = ctx.db.collection('snapshots').doc(att.snapshotId);
      const snapDoc = await tx.get(snapRef);
      const snapData = snapDoc.data() as {
        approvedFields: DisclosableFieldId[];
        values: Partial<Record<DisclosableFieldId, string>>;
      };

      const nextRev = att.currentRevision + 1;
      const hasConnectedSheet =
        intSnap.exists &&
        (intSnap.data()?.['provider'] === 'google_sheets' || intSnap.data()?.['provider'] === 'local_test_sink');
      const sheetDisconnected =
        hasConnectedSheet &&
        (intSnap.data()?.['status'] === 'disconnected' || intSnap.data()?.['status'] === 'reconnect_needed');

      if (c.type === 'correction') {
        const nextValues = { ...(snapData?.values ?? {}) };
        const nextFields = new Set<DisclosableFieldId>(snapData?.approvedFields ?? att.approvedFields);
        for (const [k, v] of Object.entries(c.proposedPatch ?? {})) {
          if (typeof v === 'string') {
            nextValues[k as DisclosableFieldId] = v.trim();
            nextFields.add(k as DisclosableFieldId);
          }
        }
        tx.update(snapRef, {
          values: nextValues,
          approvedFields: Array.from(nextFields),
          revision: nextRev,
          updatedAtMs: nowMs,
        });
        tx.update(attRef, {
          lifecycle: 'corrected',
          currentRevision: nextRev,
          approvedFields: Array.from(nextFields),
          exportStatus: hasConnectedSheet ? 'pending' : 'local_only',
        });
      } else if (c.type === 'field_removal') {
        // D04: Remove field from snapshot so worker writes explicit `""` cell!
        const nextValues = { ...(snapData?.values ?? {}) };
        const nextFields = (snapData?.approvedFields ?? att.approvedFields).filter(
          (f) => !c.removeFields.includes(f)
        );
        for (const rf of c.removeFields) {
          delete nextValues[rf];
        }
        tx.update(snapRef, {
          values: nextValues,
          approvedFields: nextFields,
          revision: nextRev,
          updatedAtMs: nowMs,
        });
        tx.update(attRef, {
          lifecycle: 'corrected',
          currentRevision: nextRev,
          approvedFields: nextFields,
          exportStatus: hasConnectedSheet ? 'pending' : 'local_only',
        });
      } else if (c.type === 'deletion') {
        // D08: Redact snapshot + write suppression marker so delayed create jobs NEVER repopulate!
        tx.update(snapRef, {
          values: {},
          approvedFields: [],
          redacted: true,
          redactedAtMs: nowMs,
          revision: nextRev,
        });
        tx.update(attRef, {
          lifecycle: 'redacted',
          currentRevision: nextRev,
          approvedFields: [],
          exportStatus: hasConnectedSheet ? 'pending' : 'local_only',
        });
        tx.set(ctx.db.collection('suppressions').doc(att.attendanceId), {
          attendanceId: att.attendanceId,
          suppressedAtMs: nowMs,
          reason: 'deletion_case_approved',
          caseId,
        });
        if (sheetDisconnected) clubActionPending = true;
      }

      if (hasConnectedSheet) {
        scheduledJobId = `job_${randomTokenBase64Url(8)}`;
        tx.set(ctx.db.collection('exportJobs').doc(scheduledJobId), {
          jobId: scheduledJobId,
          destinationKey: `${c.clubId}_${c.eventId}`,
          eventId: c.eventId,
          sessionId: att.sessionId,
          clubId: c.clubId,
          attendanceId: att.attendanceId,
          localRowRef: att.localRowRef,
          destinationRevision: att.destinationRevision,
          action: c.type === 'deletion' ? 'clear' : 'upsert',
          desiredRevision: nextRev,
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
    });
  }

  await caseRef.update({
    status: clubActionPending ? 'app_removed_club_pending' : 'approved',
    clubActionPending,
    resolutionNote:
      resolutionNote ||
      (clubActionPending
        ? 'App data removed. Google Sheet is disconnected — club owner follow-up remains pending.'
        : 'Approved and scheduled for export update.'),
    updatedAtMs: nowMs,
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: c.clubId,
    eventId: c.eventId,
    action: `resolveCase:${c.type}`,
    resourceRef: `cases/${caseId}`,
    result: 'approved',
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: clubActionPending
      ? 'App data removed; club owner action pending for disconnected spreadsheet.'
      : 'Resolution applied. Same attendance record revised with no duplicate check-in.',
    data: { caseId, scheduledJobId, clubActionPending },
  });
}

export async function handleConnectDestination(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const provider = String(payload['provider'] ?? 'local_test_sink');
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  if (provider === 'local_test_sink' && ctx.env.env === 'production') {
    throw new ApiError(403, OUTCOME_CODES.UNSAFE_ENV, 'Local test sink is strictly disabled in production.');
  }

  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  if (provider === 'kwik_only') {
    await ctx.db.collection('integrations').doc(destinationKey).set(
      {
        destinationKey,
        clubId: ev.clubId,
        eventId: ev.eventId,
        provider: 'none',
        status: 'local_only',
        updatedAtMs: nowMs,
      },
      { merge: true }
    );
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Event set to kwik only. No external spreadsheet will receive records.',
    });
  }

  if (provider !== 'local_test_sink' || !ctx.sheetAdapter.isMock) {
    throw new ApiError(409,OUTCOME_CODES.INVALID_REQUEST,'Use the verified OAuth flow to connect a Google account.');
  }
  const accountEmail = String(payload['accountEmail'] ?? 'club-sheet@example.invalid').trim();
  const title = `kwik — ${ev.title} — ${formatIsoWithOffset(ev.startAtMs, ev.timezone).slice(0, 10)}`;
  const tabTitle = String(payload['tabTitle'] ?? 'Attendance').trim();
  const meta = await ctx.sheetAdapter.createSpreadsheet({
    credentialRef: accountEmail,
    title,
    tabTitle,
    headers: buildManagedHeaders(ev.policy.extraSchemaFields),
  });

  // Update event policy destinationType so disclosure notices reflect the connected sheet
  const intDoc = {
    destinationKey,
    clubId: ev.clubId,
    eventId: ev.eventId,
    provider: ctx.sheetAdapter.mode,
    isMock: ctx.sheetAdapter.isMock,
    accountEmail: meta.accountEmail,
    credentialRef: accountEmail,
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.spreadsheetTitle,
    sheetTabId: meta.sheetTabId,
    sheetTabTitle: meta.sheetTabTitle,
    sharingStatus: meta.sharingStatus,
    status: 'connected',
    destinationRevision: ev.destinationRevision,
    nextRowPointer: 2,
    columns: buildManagedHeaders(ev.policy.extraSchemaFields),
    extraSchemaFields: ev.policy.extraSchemaFields ?? [],
    allowCsvDownload: ev.policy.allowCsvDownload,
    lastVerifiedAtMs: nowMs,
    lastWriteAtMs: null,
    lastErrorCode: null,
    updatedAtMs: nowMs,
  };
  await ctx.db.collection('integrations').doc(destinationKey).set(intDoc);

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: ctx.sheetAdapter.isMock
      ? 'Connected to LOCAL TEST SINK (isolated demo — not a real Google Sheet).'
      : 'Connected to Google Sheets.',
    data: { integration: intDoc },
  });
}

export async function handleStartGoogleOAuth(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  requireRecentAuth(principal, nowMs);
  if (!ctx.oauthConfig || ctx.sheetAdapter.isMock) {
    return makeResponse({
      ok: false,
      code: OUTCOME_CODES.RECONNECT_NEEDED,
      operationId: opId,
      serverTimeMs: nowMs,
      message: 'Google OAuth credentials are not configured in this local environment. Use the clearly labelled Local Test Sink for demos or follow SETUP.md.',
      data: { externalSetupRequired: true },
    });
  }

  const eventId = String(payload['eventId'] ?? '').trim();
  const returnOrigin = String(payload['returnOrigin'] ?? ctx.oauthConfig.allowedReturnOrigins[0] ?? '');
  if (!ctx.oauthConfig.allowedReturnOrigins.includes(returnOrigin)) {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Unapproved return origin.');
  }
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  if (ev.policy.destinationType !== 'google_sheets' || payload['confirm'] !== true || ev.rehearsal ||
      !['draft','live'].includes(ev.lifecycle)) {
    throw new ApiError(409, OUTCOME_CODES.INVALID_POLICY,'Choose Google Sheets in the event policy and confirm the connection first.');
  }
  const state = randomTokenBase64Url(24);
  const { codeVerifier, codeChallenge } = generatePkcePair();
  await ctx.db.collection('oauthStates').doc(sha256Hex(state)).set({
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId: ev.eventId,
    returnOrigin,
    revision: ev.revision,
    codeVerifierEncrypted: encryptSecret(codeVerifier, ctx.credentialKeyB64),
    used: false,
    expiresAtMs: nowMs + 10 * 60_000,
  });

  const authUrl = buildGoogleOAuthAuthorizeUrl({
    clientId: ctx.oauthConfig.clientId,
    redirectUri: ctx.oauthConfig.redirectUri,
    state,
    codeChallenge,
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Redirecting to Google consent screen.',
    data: { authUrl },
  });
}

export async function handleGoogleOAuthCallback(
  ctx: KwikServerContext,
  state: string,
  code: string
): Promise<{ redirectTo: string }> {
  const nowMs = ctx.clock.nowMs();
  if (!ctx.oauthConfig) throw new ApiError(500, OUTCOME_CODES.PROVIDER_ERROR, 'OAuth not configured.');
  const stateRef = ctx.db.collection('oauthStates').doc(sha256Hex(state));
  const s = await ctx.db.runTransaction(async tx=>{
    const stateDoc = await tx.get(stateRef);
    const saved = stateDoc.data() as {used:boolean;expiresAtMs:number;actorUid:string;clubId:string;eventId:string;revision:number;returnOrigin:string;codeVerifierEncrypted:string} | undefined;
    if (!saved || saved.used || saved.expiresAtMs <= nowMs || !ctx.oauthConfig?.allowedReturnOrigins.includes(saved.returnOrigin)) {
      throw new ApiError(400, OUTCOME_CODES.EXPIRED, 'Request expired or already used. Start again from the event.');
    }
    tx.update(stateRef,{used:true,codeVerifierEncrypted:null});
    return saved;
  });
  const result = (status:string)=>({redirectTo:s.returnOrigin+'/organise/sheets?eventId='+encodeURIComponent(s.eventId)+'&oauth='+status});
  if (!code) return result('cancelled');
  await requireClubRole(ctx,s.actorUid,s.clubId,['owner','admin','lead']);
  const eventRef = ctx.db.collection('events').doc(s.eventId);
  const ev = (await eventRef.get()).data() as EventRecord | undefined;
  if (!ev || ev.revision!==s.revision || ev.clubId!==s.clubId || ev.policy.destinationType!=='google_sheets' || ctx.sheetAdapter.isMock) {
    return result('changed');
  }
  const destinationKey = ev.clubId+'_'+ev.eventId;
  const binding = ctx.db.collection('integrations').doc(destinationKey);
  const old = await binding.get();
  const { decryptSecret } = await import('@kwik/worker');
  const codeVerifier = decryptSecret(s.codeVerifierEncrypted, ctx.credentialKeyB64);
  const tokens = await exchangeGoogleAuthCode({
    config: ctx.oauthConfig,
    code,
    codeVerifier,
  });
  if (!tokens.refreshToken || !tokens.accessToken) return result('permission');
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
    headers:{Authorization:'Bearer '+tokens.accessToken}, signal:AbortSignal.timeout(10000)
  });
  if (!response.ok) return result('permission');
  const info = await response.json() as {email?:string; email_verified?:boolean};
  if (!info.email || info.email_verified!==true) return result('permission');
  const email = info.email.trim().toLowerCase();
  if (old.get('spreadsheetId') && (old.get('provider')!=='google_sheets' ||
      email!==String(old.get('accountEmail')).toLowerCase())) return result('mismatch');
  const credRef = 'cred_'+randomTokenBase64Url(16);
  await ctx.db.collection('providerCredentials').doc(credRef).set({
    credRef,
    ownerUid: s.actorUid,
    clubId: s.clubId,
    eventId: s.eventId,
    accountEmail: email,
    encryptedRefreshToken: tokens.refreshToken
      ? encryptSecret(tokens.refreshToken, ctx.credentialKeyB64)
      : null,
    createdAtMs: nowMs,
  });
  try {
    const columns = buildManagedHeaders(ev.policy.extraSchemaFields);
    const meta = old.get('spreadsheetId')
      ? await ctx.sheetAdapter.inspectDestination({credentialRef:credRef,spreadsheetId:old.get('spreadsheetId'),sheetTabId:old.get('sheetTabId'),sheetTabTitle:old.get('sheetTabTitle')})
      : await ctx.sheetAdapter.createSpreadsheet({credentialRef:credRef,title:'kwik — '+ev.title,tabTitle:'Attendance',headers:columns});
    if (meta.sharingStatus!=='restricted' || meta.accountEmail.toLowerCase()!==email) {
      throw new Error('Unverified account or sharing');
    }
    await ctx.db.runTransaction(async tx=>{
      const [current,latest,member] = await Promise.all([tx.get(binding),tx.get(eventRef),tx.get(ctx.db.collection('memberships').doc(s.clubId+'_'+s.actorUid))]);
      if (current.exists!==old.exists || (old.exists && !old.updateTime!.isEqual(current.updateTime!)) ||
          latest.get('revision')!==s.revision || member.get('status')!=='active' ||
          !['owner','admin','lead'].includes(member.get('role')) ||
          (member.get('effectiveUntilMs') && member.get('effectiveUntilMs')<=ctx.clock.nowMs())) throw new Error('Event or owner changed');
      tx.set(binding,{
        destinationKey,clubId:s.clubId,eventId:s.eventId,provider:'google_sheets',isMock:false,
        credentialRef:credRef,accountEmail:email,spreadsheetId:meta.spreadsheetId,spreadsheetTitle:meta.spreadsheetTitle,
        sheetTabId:meta.sheetTabId,sheetTabTitle:meta.sheetTabTitle,sharingStatus:meta.sharingStatus,
        status:'connected',destinationRevision:ev.destinationRevision,nextRowPointer:old.get('nextRowPointer') ?? 2,
        columns:old.get('columns') ?? columns,extraSchemaFields:old.get('extraSchemaFields') ?? ev.policy.extraSchemaFields ?? [],
        allowCsvDownload:ev.policy.allowCsvDownload,lastVerifiedAtMs:nowMs,lastWriteAtMs:old.get('lastWriteAtMs') ?? null,
        lastErrorCode:null,updatedAtMs:nowMs,
      });
      if (old.get('provider')==='google_sheets' && old.get('credentialRef')) tx.delete(ctx.db.collection('providerCredentials').doc(old.get('credentialRef')));
    });
    return result('connected');
  } catch {
    // Check for an acknowledged write lost in transit before removing an unused credential.
    if ((await binding.get()).get('credentialRef')===credRef) return result('connected');
    await ctx.db.collection('providerCredentials').doc(credRef).delete();
    return result('failed');
  }
}

export async function handleRetryDelivery(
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

  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  const jobsQs = await ctx.db
    .collection('exportJobs')
    .where('destinationKey', '==', destinationKey)
    .get();
  const store = createFirestoreWorkerStore(ctx);
  const runnable = jobsQs.docs.filter((d) => {
    const st = String(d.data()['status']);
    return st === 'pending' || st === 'failed' || st === 'paused';
  });

  const results = [];
  for (const jDoc of runnable) {
    const job = jobDocToWorkerState(jDoc.id, jDoc.data() as Record<string, unknown>);
    const res = await processExportJob({ job, store, adapter: ctx.sheetAdapter, nowMs });
    results.push({ jobId: job.jobId, ...res });
  }

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Processed ${results.length} export job(s).`,
    data: { results },
  });
}

export async function handleReconcileExport(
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

  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  const store = createFirestoreWorkerStore(ctx);
  const summary = await reconcileDestination({
    destinationKey,
    store,
    adapter: ctx.sheetAdapter,
    nowMs,
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: summary.publicRisk
      ? 'Public sharing detected! Private exports paused.'
      : summary.headersValid
        ? `Reconciled: ${summary.matchedCount}/${summary.expectedCount} matched.`
        : 'Header mismatch detected — writes paused until repaired.',
    data: { summary },
  });
}

export async function handleRebuildManagedTab(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const confirmRebuild = payload['confirm'] === true;
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  const store = createFirestoreWorkerStore(ctx);
  const integration = await store.getIntegration(destinationKey);
  if (!integration) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'No sheet destination connected.');

  const records = await store.listDesiredRecordsForEvent(eventId);
  const eligible = records.filter((r) => !r.suppressed); // NEVER restores deleted records!
  if (!confirmRebuild) {
    return makeResponse({
      ok: true,
      code: OUTCOME_CODES.OK,
      operationId: opId,
      serverTimeMs: nowMs,
      message: `Preview: would rebuild a new tab with ${eligible.length} authorised record(s); ${records.length - eligible.length} removed record(s) stay excluded.`,
      data: { previewCount: eligible.length, excludedSuppressedCount: records.length - eligible.length },
    });
  }

  const verified = await ctx.sheetAdapter.inspectDestination(integration);
  if (verified.sharingStatus!=='restricted' || (integration.expectedAccountEmail && verified.accountEmail.toLowerCase()!==integration.expectedAccountEmail.toLowerCase()))
    throw new ApiError(409,OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,'Verify the owner and restrict sharing before rebuilding.');
  const tab = await ctx.sheetAdapter.createTabRaw({
    credentialRef: integration.credentialRef,
    spreadsheetId: integration.spreadsheetId,
    tabTitle: `Attendance rebuilt ${formatIsoWithOffset(nowMs, ev.timezone).slice(0, 10)}`,
    headers: integration.headers.length ? integration.headers : FULL_MANAGED_HEADERS,
  });

  let rowIdx = 2;
  for (const r of eligible) {
    const vals = projectRowValues({
      timestampIsoWithOffset: r.timestampIsoWithOffset,
      approvedFields: r.approvedFields,
      approvedValues: r.approvedValues,
      sessionName: r.sessionName,
      attendanceStatus: r.attendanceStatus,
      localRowRef: r.localRowRef,
      revision: r.currentRevision,
      includeExtended: true, extraSchemaFields:integration.extraSchemaFields,
    });
    await ctx.sheetAdapter.writeRowRaw({
      credentialRef: integration.credentialRef,
      spreadsheetId: integration.spreadsheetId,
      sheetTabId: tab.sheetTabId,
      sheetTabTitle: tab.sheetTabTitle,
      rowIndex: rowIdx,
      values: vals,
    });
    await store.updateRowMap(destinationKey, r.localRowRef, {
      rowIndex: rowIdx,
      sheetTabId: tab.sheetTabId,
      lastWrittenRevision: r.currentRevision,
      status: 'written',
    });
    rowIdx += 1;
  }

  await store.updateIntegration(destinationKey, {
    sheetTabId: tab.sheetTabId,
    sheetTabTitle: tab.sheetTabTitle,
    nextRowPointer: rowIdx,
    status: 'connected',
    lastVerifiedAtMs: nowMs,
    lastWriteAtMs: nowMs,
    lastErrorCode: null,
  });

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId,
    action: 'rebuildManagedTab',
    resourceRef: `integrations/${destinationKey}`,
    result: 'ok',
    metadata: { rowCount: eligible.length, newTabId: tab.sheetTabId },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Rebuilt clean tab "${tab.sheetTabTitle}" with ${eligible.length} authorised record(s).`,
    data: { sheetTabId: tab.sheetTabId, sheetTabTitle: tab.sheetTabTitle, rowCount: eligible.length },
  });
}

export async function handleReconnectDestination(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string,
  payload: Record<string, unknown>
) {
  const nowMs = ctx.clock.nowMs();
  const eventId = String(payload['eventId'] ?? '').trim();
  const accountEmail = String(payload['accountEmail'] ?? '').trim();
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);

  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  const intRef = ctx.db.collection('integrations').doc(destinationKey);
  const intSnap = await intRef.get();
  if (!intSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Destination not found.');
  const d = intSnap.data() as Record<string, unknown>;

  // D02: Verify account matches authorised destination before resuming exports!
  if (!d['spreadsheetId'] || d['provider']!==ctx.sheetAdapter.mode) throw new ApiError(409,OUTCOME_CODES.RECONNECT_NEEDED,'Select the original destination.');
  {
    const meta = await ctx.sheetAdapter.inspectDestination({
      credentialRef: String(d['credentialRef']),
      spreadsheetId: String(d['spreadsheetId']),
      sheetTabId: Number(d['sheetTabId']),
      sheetTabTitle: String(d['sheetTabTitle']),
    });
    if (meta.accountEmail.toLowerCase()!==String(d['accountEmail']).toLowerCase() || (accountEmail && meta.accountEmail.toLowerCase() !== accountEmail.toLowerCase())) {
      throw new ApiError(
        403,
        OUTCOME_CODES.RECONNECT_NEEDED,
        `Account mismatch: expected ${meta.accountEmail}, got ${accountEmail}. No queued data moved.`
      );
    }
    if (meta.sharingStatus !== 'restricted') {
      throw new ApiError(
        409,
        OUTCOME_CODES.PUBLIC_SHARING_BLOCKED,
        'Spreadsheet is still public. Restrict sharing before resuming exports.'
      );
    }
  }

  await intRef.update({ status: 'connected', lastErrorCode: null, lastVerifiedAtMs: nowMs });
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Destination verified and reconnected.',
  });
}

/**
 * Permission-checked, audited, OWASP formula-injection safe CSV export (D05, D10).
 */
export async function handleExportEventCsv(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  eventId: string
): Promise<{ filename: string; csv: string; neutralizedCount: number; rowCount: number }> {
  const nowMs = ctx.clock.nowMs();
  const evSnap = await ctx.db.collection('events').doc(eventId).get();
  if (!evSnap.exists) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
  const ev = evSnap.data() as EventRecord;
  // D10: Faculty reviewer is explicitly denied individual record CSV exports!
  await requireClubRole(ctx, principal.uid, ev.clubId, ['owner', 'admin', 'lead']);
  if (!ev.policy.allowCsvDownload) {
    throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'CSV downloads are disabled by this event policy.');
  }

  const store = createFirestoreWorkerStore(ctx);
  const records = await store.listDesiredRecordsForEvent(eventId);
  const rows = records
    .filter((r) => !r.suppressed)
    .map((r) =>
      projectRowValues({
        timestampIsoWithOffset: r.timestampIsoWithOffset,
        approvedFields: r.approvedFields,
        approvedValues: r.approvedValues,
        sessionName: r.sessionName,
        attendanceStatus: r.attendanceStatus,
        localRowRef: r.localRowRef,
        revision: r.currentRevision,
        includeExtended: true,
      })
    );

  const built = buildSafeCsv(FULL_MANAGED_HEADERS, rows);
  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    clubId: ev.clubId,
    eventId,
    action: 'exportEventCsv',
    resourceRef: `events/${eventId}`,
    result: 'ok',
    metadata: { rowCount: built.rowCount, neutralizedCount: built.neutralizedCount },
  });

  return {
    filename: `kwik-${ev.eventCode.toLowerCase()}.csv`,
    ...built,
  };
}

export async function handleGetIntegrationStatus(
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
  const destinationKey = `${ev.clubId}_${ev.eventId}`;
  const [intSnap, jobsQs] = await Promise.all([
    ctx.db.collection('integrations').doc(destinationKey).get(),
    ctx.db.collection('exportJobs').where('destinationKey', '==', destinationKey).get(),
  ]);
  const jobs = jobsQs.docs.map((d) => d.data() as Record<string, unknown>);
  const pendingJobs = jobs.filter((j) => j['status'] === 'pending' || j['status'] === 'leased' || j['status'] === 'paused');
  const failedJobs = jobs.filter((j) => j['status'] === 'failed' || j['status'] === 'quarantined');
  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: 'Destination status loaded.',
    data: {
      integration: intSnap.exists ? { ...intSnap.data(), credentialRef:undefined } : null,
      pendingJobsCount: pendingJobs.length,
      failedJobsCount: failedJobs.length,
      oldestPendingAtMs:
        pendingJobs.length > 0 ? Math.min(...pendingJobs.map((j) => Number(j['createdAtMs'] ?? nowMs))) : null,
    },
  });
}

/**
 * Retention & cleanup job (Section 13).
 * Removes expired presentations & declined request details >24h while preserving suppression markers.
 */
export async function handleRunCleanupJob(
  ctx: KwikServerContext,
  principal: AuthPrincipal,
  opId: string
) {
  const nowMs = ctx.clock.nowMs();
  let purgedPresentations = 0;
  let purgedDeclined = 0;

  const presQs = await ctx.db.collection('presentations').get();
  for (const d of presQs.docs) {
    const exp = Number(d.data()['graceUntilMs'] ?? d.data()['expiresAtMs'] ?? 0);
    if (exp > 0 && exp + 3600_000 < nowMs) {
      await d.ref.delete();
      purgedPresentations += 1;
    }
  }
  const reqQs = await ctx.db.collection('requests').where('status', '==', 'declined').get();
  for (const d of reqQs.docs) {
    const decided = Number(d.data()['decidedAtMs'] ?? 0);
    if (decided > 0 && decided + 24 * 3600_000 < nowMs) {
      await d.ref.delete();
      purgedDeclined += 1;
    }
  }

  await writeAuditRecord(ctx, {
    actorUid: principal.uid,
    action: 'runCleanupJob',
    resourceRef: 'system/cleanup',
    result: 'ok',
    metadata: { purgedPresentations, purgedDeclined },
  });

  return makeResponse({
    ok: true,
    code: OUTCOME_CODES.OK,
    operationId: opId,
    serverTimeMs: nowMs,
    message: `Cleanup complete: ${purgedPresentations} expired presentation(s), ${purgedDeclined} declined request(s) removed.`,
    data: { purgedPresentations, purgedDeclined },
  });
}
