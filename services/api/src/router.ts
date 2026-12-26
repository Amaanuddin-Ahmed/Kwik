import type { IncomingMessage, ServerResponse } from 'node:http';
import { OUTCOME_CODES, type CommandEnvelope } from '@kwik/contracts';
import { randomTokenBase64Url } from '@kwik/worker';
import type { KwikServerContext } from './firebase.js';
import { ApiError, authenticateRequest, makeResponse, requireClubRole } from './helpers.js';
import { logOperational } from './logger.js';
import {
  handleClaimRegistration,
  handleExportMyData,
  handleGetEventPreview,
  handleGetMyHistory,
  handleGetProfile,
  handleInvalidateAllPresentations,
  handleIssuePresentation,
  handleListPublicEvents,
  handleManageAffiliation,
  handlePrepareSession,
  handleRevokePreparation,
  handleSaveProfile,
} from './handlers/student.js';
import {
  handleApproveShift,
  handleCloseEvent,
  handleCancelSession,
  handleCloseShift,
  handleCreateClub,
  handleCreateEvent,
  handleCreateInvite,
  handleGetEventReport,
  handleGetWorkspace,
  handleHeartbeatDevice,
  handleImportRoster,
  handleJoinShift,
  handleListEventStaff,
  handlePublishPolicy,
  handleRevokeShift,
  handleRotateInvite,
  handleSetEmergencyPause,
  handleTransferClubOwnership,
  handleUpdateEvent,
} from './handlers/organise.js';
import {
  handleDecideRequest,
  handleGetAttempt,
  handleRecordAssistedArrival,
  handleSubmitScan,
  handleUploadCapture,
} from './handlers/checkin.js';
import {
  handleConnectDestination,
  handleExportEventCsv,
  handleFileCase,
  handleGetIntegrationStatus,
  handleGoogleOAuthCallback,
  handleListCases,
  handleRebuildManagedTab,
  handleReconcileExport,
  handleReconnectDestination,
  handleResolveCase,
  handleRetryDelivery,
  handleRunCleanupJob,
  handleStartGoogleOAuth,
} from './handlers/cases-exports.js';
import {
  handleAdvanceTerm,
  handleBootstrapAccount,
  handleFinalizeEmailChange,
  handleListAcademicClaimsForVerifier,
  handleListNotifications,
  handleListSessions,
  handleMarkNotificationsRead,
  handleRepairIdentityOperations,
  handleRequestAccountDeletion,
  handleRequestEmailChange,
  handleReviewAcademicClaim,
  handleRevokeSessions,
  handleSaveProfileSection,
  handleSubmitAcademicClaim,
  handleSyncEmailVerification,
} from './handlers/identity.js';
import {
  handleApplyToClub,
  handleAppointOfficer,
  handleClaimClub,
  handleGetMyClubs,
  handleListClubApplications,
  handleManageWaitlist,
  handleRespondSeatOffer,
  handleReviewClubApplication,
  handleReviewClubSuggestion,
  handleSearchDirectory,
  handleSuggestClub,
  handleToggleClubFollow,
} from './handlers/clubs.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function setCors(res: ServerResponse, origin: string | undefined, allowed: string[]): void {
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (allowed.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Kwik-Device-Id, X-Kwik-Session-Id');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const raw = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(raw);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new ApiError(413, OUTCOME_CODES.INVALID_REQUEST, 'Request body exceeds 2 MB limit.');
    }
    chunks.push(buf);
  }
  if (total === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Invalid JSON body.');
  }
}

export function createKwikApiHandler(ctx: KwikServerContext) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const startMs = Date.now();
    ctx.metrics.requestsTotal += 1;
    const origin = req.headers.origin;
    setCors(res, origin, ctx.allowedOrigins);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const fallbackOpId = `op_${randomTokenBase64Url(8)}`;

    try {
      // --- Health check (lightweight, credential-free for captive portal detection C01) ---
      if (req.method === 'GET' && path === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'kwik-api',
          env: ctx.env.env,
          isNonProduction: ctx.env.isNonProduction,
          projectId: ctx.env.projectId,
          sheetAdapter: ctx.sheetAdapter.mode,
          sheetAdapterIsMock: ctx.sheetAdapter.isMock,
          serverTimeMs: ctx.clock.nowMs(),
          uptimeMs: Math.round(process.uptime() * 1000),
          metrics: ctx.metrics,
        });
        return;
      }

      // --- Public unauthenticated routes (zero PII, zero roster!) ---
      if (req.method === 'GET' && path === '/v1/public/events') {
        sendJson(res, 200, await handleListPublicEvents(ctx, fallbackOpId));
        return;
      }
      const pubEventMatch = path.match(/^\/v1\/public\/events\/([A-Za-z0-9-]+)$/);
      if (req.method === 'GET' && pubEventMatch) {
        sendJson(res, 200, await handleGetEventPreview(ctx, pubEventMatch[1]!, fallbackOpId));
        return;
      }

      // --- Google OAuth callback (state-verified redirect, no tokens in URL!) ---
      if (req.method === 'GET' && path === '/v1/oauth/google/callback') {
        const state = url.searchParams.get('state') ?? '';
        const code = url.searchParams.get('code') ?? '';
        if (!state || (!code && !url.searchParams.has('error'))) {
          throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Missing OAuth state or code.');
        }
        const cb = await handleGoogleOAuthCallback(ctx, state, code);
        res.statusCode = 302;
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Referrer-Policy','no-referrer');
        res.setHeader('Location', cb.redirectTo);
        res.end();
        return;
      }

      // --- Authenticated routes ---
      const sessionHeader = typeof req.headers['x-kwik-session-id'] === 'string' ? req.headers['x-kwik-session-id'] : undefined;
      const principal = await authenticateRequest(ctx, req.headers.authorization, sessionHeader);
      // An email action or public invitation never grants access to the organiser workspace.
      const preVerification = ['/v1/commands/bootstrapAccount', '/v1/commands/syncEmailVerification',
        '/v1/commands/requestEmailChange', '/v1/commands/finalizeEmailChange',
        '/v1/commands/reserveVerificationSend', '/v1/commands/revokeSessions', '/v1/commands/saveProfile'];
      if (!principal.emailVerified && !preVerification.includes(path)) {
        throw new ApiError(403, OUTCOME_CODES.EMAIL_NOT_VERIFIED, 'Verify your email and refresh your session.');
      }
      if (['/v1/commands/repairIdentityOperations', '/v1/commands/runCleanupJob'].includes(path)) {
        const admin = await ctx.auth.getUser(principal.uid);
        if (admin.customClaims?.['kwikMaintenance'] !== true) {
          throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'Maintenance permission required.');
        }
      }
      const headerDevice = typeof req.headers['x-kwik-device-id'] === 'string' ? req.headers['x-kwik-device-id'] : 'web-device';

      // v2 MGIT edition GET endpoints
      if (req.method === 'GET' && path === '/v1/directory') {
        sendJson(
          res,
          200,
          await handleSearchDirectory(
            ctx,
            {
              q: url.searchParams.get('q') ?? '',
              category: url.searchParams.get('category') ?? 'all',
              department: url.searchParams.get('department') ?? '',
              institutionKey: url.searchParams.get('institutionKey') ?? '',
            },
            fallbackOpId
          )
        );
        return;
      }
      if (req.method === 'GET' && path === '/v1/clubs/my') {
        sendJson(res, 200, await handleGetMyClubs(ctx, principal, fallbackOpId));
        return;
      }
      const clubAppsMatch = path.match(/^\/v1\/clubs\/([A-Za-z0-9_-]+)\/applications$/);
      if (req.method === 'GET' && clubAppsMatch) {
        sendJson(res, 200, await handleListClubApplications(ctx, principal, clubAppsMatch[1]!, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/notifications') {
        sendJson(res, 200, await handleListNotifications(ctx, principal, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/security/sessions') {
        sendJson(res, 200, await handleListSessions(ctx, principal, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/verifier/claims') {
        const inst = url.searchParams.get('institutionKey') ?? 'mgit';
        sendJson(res, 200, await handleListAcademicClaimsForVerifier(ctx, principal, inst, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/offers') {
        const qs = await ctx.db.collection('seatOffers').where('subjectUid', '==', principal.uid).get();
        sendJson(
          res,
          200,
          makeResponse({
            ok: true,
            code: OUTCOME_CODES.OK,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: 'Offers loaded.',
            data: { offers: qs.docs.map((d) => d.data()) },
          })
        );
        return;
      }

      // GET endpoints
      if (req.method === 'GET' && path === '/v1/profile') {
        sendJson(res, 200, await handleGetProfile(ctx, principal, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/history') {
        sendJson(res, 200, await handleGetMyHistory(ctx, principal, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/workspace') {
        sendJson(res, 200, await handleGetWorkspace(ctx, principal, fallbackOpId));
        return;
      }
      if (req.method === 'GET' && path === '/v1/inbox') {
        const qs = await ctx.db
          .collection('inboxProjections')
          .doc(principal.uid)
          .collection('items')
          .get();
        sendJson(
          res,
          200,
          makeResponse({
            ok: true,
            code: OUTCOME_CODES.OK,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: 'Inbox loaded.',
            data: {
              items: qs.docs
                .map((d) => d.data())
                .sort((a, b) => Number(b['createdAtMs'] ?? 0) - Number(a['createdAtMs'] ?? 0)),
            },
          })
        );
        return;
      }
      if (req.method === 'GET' && path === '/v1/scanner/projections') {
        const qs = await ctx.db
          .collection('scannerProjections')
          .doc(principal.uid)
          .collection('items')
          .get();
        sendJson(
          res,
          200,
          makeResponse({
            ok: true,
            code: OUTCOME_CODES.OK,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: 'Scanner projections loaded.',
            data: {
              items: qs.docs
                .map((d) => d.data())
                .sort((a, b) => Number(b['updatedAtMs'] ?? 0) - Number(a['updatedAtMs'] ?? 0)),
            },
          })
        );
        return;
      }

      const attemptMatch = path.match(/^\/v1\/attempts\/([A-Za-z0-9_-]+)$/);
      if (req.method === 'GET' && attemptMatch) {
        sendJson(res, 200, await handleGetAttempt(ctx, principal, attemptMatch[1]!, fallbackOpId));
        return;
      }

      const staffMatch = path.match(/^\/v1\/events\/([A-Za-z0-9_-]+)\/staff$/);
      if (req.method === 'GET' && staffMatch) {
        sendJson(res, 200, await handleListEventStaff(ctx, principal, staffMatch[1]!, fallbackOpId));
        return;
      }

      const reportMatch = path.match(/^\/v1\/events\/([A-Za-z0-9_-]+)\/report$/);
      if (req.method === 'GET' && reportMatch) {
        const sessionFilter = url.searchParams.get('sessionId');
        sendJson(res, 200, await handleGetEventReport(ctx, principal, reportMatch[1]!, sessionFilter, fallbackOpId));
        return;
      }

      const casesMatch = path.match(/^\/v1\/events\/([A-Za-z0-9_-]+)\/cases$/);
      if (req.method === 'GET' && casesMatch) {
        sendJson(res, 200, await handleListCases(ctx, principal, casesMatch[1]!, fallbackOpId));
        return;
      }

      const intMatch = path.match(/^\/v1\/events\/([A-Za-z0-9_-]+)\/integration$/);
      if (req.method === 'GET' && intMatch) {
        sendJson(res, 200, await handleGetIntegrationStatus(ctx, principal, intMatch[1]!, fallbackOpId));
        return;
      }

      const csvMatch = path.match(/^\/v1\/events\/([A-Za-z0-9_-]+)\/export\.csv$/);
      if (req.method === 'GET' && csvMatch) {
        const file = await handleExportEventCsv(ctx, principal, csvMatch[1]!);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
        res.setHeader('X-Kwik-Formula-Neutralized', String(file.neutralizedCount));
        res.end(file.csv);
        return;
      }

      async function authorisedDemoSheet(id: string) {
        if (!/^[\w-]+$/.test(id)) throw new ApiError(400, OUTCOME_CODES.INVALID_REQUEST, 'Select an event.');
        const ev = (await ctx.db.collection('events').doc(id).get()).data();
        if (!ev) throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Event not found.');
        const club = String(ev['clubId']);
        await requireClubRole(ctx, principal.uid, club, ['owner','admin','lead']);
        const binding = (await ctx.db.collection('integrations').doc(club + '_' + id).get()).data();
        return binding?.['provider'] === 'local_test_sink' ? binding['spreadsheetId'] : null;
      }
      // Non-production Local Test Sink inspection & fault injection endpoints
      if (req.method === 'GET' && path === '/v1/dev/sinks') {
        if (ctx.env.env === 'production' || !ctx.localSink) {
          throw new ApiError(403, OUTCOME_CODES.UNSAFE_ENV, 'Local test sink inspection is disabled.');
        }
        const sheetId = await authorisedDemoSheet(url.searchParams.get('eventId') ?? '');
        sendJson(
          res,
          200,
          makeResponse({
            ok: true,
            code: OUTCOME_CODES.OK,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: 'Local test register for this event.',
            data: { isMock: true, spreadsheets: ctx.localSink.listSpreadsheets().filter(
              sheet => sheet.spreadsheetId === sheetId) },
          })
        );
        return;
      }

      if (req.method === 'POST' && path === '/v1/dev/sinks/fault') {
        if (ctx.env.env === 'production' || !ctx.localSink) {
          throw new ApiError(403, OUTCOME_CODES.UNSAFE_ENV, 'Local test sink fault injection is disabled.');
        }
        const body = await readJsonBody(req);
        const eventId = String(body['eventId'] ?? '');
        const spreadsheetId = String(body['spreadsheetId'] ?? '');
        if (!spreadsheetId || spreadsheetId !== await authorisedDemoSheet(eventId)) {
          throw new ApiError(403, OUTCOME_CODES.FORBIDDEN, 'No test register for this event.');
        }
        const kind = String(body['kind'] ?? '');
        if (kind === 'timeout_after_write') ctx.localSink.setFaults(spreadsheetId, { timeoutAfterWriteCount: 1 });
        else if (kind === 'rate_limit') ctx.localSink.setFaults(spreadsheetId, { rateLimitCount: 1 });
        else if (kind === 'revoke') ctx.localSink.setRevoked(spreadsheetId, true);
        else if (kind === 'restore_grant') ctx.localSink.setRevoked(spreadsheetId, false);
        else if (kind === 'make_public') ctx.localSink.setSharingStatus(spreadsheetId, 'public_warning');
        else if (kind === 'make_restricted') ctx.localSink.setSharingStatus(spreadsheetId, 'restricted');
        else if (kind === 'swap_rows') ctx.localSink.swapRows(spreadsheetId, Number(body['sheetTabId'] ?? 1), 2, 3);
        else if (kind === 'corrupt_headers') {
          ctx.localSink.mutateHeaders(spreadsheetId, Number(body['sheetTabId'] ?? 1), [
            'Timestamp', 'Name', 'Email', 'Contact Changed', 'Roll No', 'Bio', 'Branch',
            'Year', 'College', 'Session', 'Attendance Status', 'Local Ref', 'Revision',
          ]);
        }
        sendJson(
          res,
          200,
          makeResponse({
            ok: true,
            code: OUTCOME_CODES.OK,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: `Injected "${kind}" on local test sink ${spreadsheetId}.`,
          })
        );
        return;
      }

      // POST unified versioned command endpoint (`POST /v1/commands/:command`)
      const cmdMatch = path.match(/^\/v1\/commands\/([A-Za-z0-9_-]+)$/);
      if (req.method === 'POST' && cmdMatch) {
        const command = cmdMatch[1]!;
        const body = (await readJsonBody(req)) as unknown as Partial<CommandEnvelope<Record<string, unknown>>>;
        const opId = typeof body.operationId === 'string' && body.operationId.trim() ? body.operationId.trim() : fallbackOpId;
        const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : headerDevice;
        const payload = (body.payload ?? body) as Record<string, unknown>;

        let result;
        switch (command) {
          case 'saveProfile':
            result = await handleSaveProfile(ctx, principal, opId, payload);
            break;
          case 'manageAffiliation':
            result = await handleManageAffiliation(ctx, principal, opId, payload);
            break;
          case 'issuePresentation':
            result = await handleIssuePresentation(ctx, principal, opId, deviceId, payload);
            break;
          case 'prepareSession':
            result = await handlePrepareSession(ctx, principal, opId, payload);
            break;
          case 'revokePreparation':
            result = await handleRevokePreparation(ctx, principal, opId, payload);
            break;
          case 'invalidatePresentations':
            result = await handleInvalidateAllPresentations(ctx, principal, opId);
            break;
          case 'exportMyData':
            result = await handleExportMyData(ctx, principal, opId);
            break;
          case 'claimRegistration':
            result = await handleClaimRegistration(ctx, principal, opId, payload);
            break;
          case 'createClub':
            result = await handleCreateClub(ctx, principal, opId, payload);
            break;
          case 'transferClubOwnership':
            result = await handleTransferClubOwnership(ctx, principal, opId, payload);
            break;
          case 'createEvent':
            result = await handleCreateEvent(ctx, principal, opId, payload);
            break;
          case 'updateEvent':
            result = await handleUpdateEvent(ctx, principal, opId, body.expectedRevision, payload);
            break;
          case 'publishPolicy':
            result = await handlePublishPolicy(ctx, principal, opId, payload);
            break;
          case 'closeEvent':
            result = await handleCloseEvent(ctx,principal,opId,payload);
            break;
          case 'cancelSession':
            result = await handleCancelSession(ctx, principal, opId, payload);
            break;
          case 'importRoster':
            result = await handleImportRoster(ctx, principal, opId, payload);
            break;
          case 'createInvite':
            result = await handleCreateInvite(ctx, principal, opId, payload);
            break;
          case 'rotateInvite':
            result = await handleRotateInvite(ctx, principal, opId, payload);
            break;
          case 'joinShift':
            result = await handleJoinShift(ctx, principal, opId, deviceId, payload);
            break;
          case 'approveShift':
            result = await handleApproveShift(ctx, principal, opId, payload);
            break;
          case 'revokeShift':
            result = await handleRevokeShift(ctx, principal, opId, payload);
            break;
          case 'heartbeatDevice':
            result = await handleHeartbeatDevice(ctx, principal, opId, payload);
            break;
          case 'closeShift':
            result = await handleCloseShift(ctx, principal, opId, payload);
            break;
          case 'setEmergencyPause':
            result = await handleSetEmergencyPause(ctx, principal, opId, payload);
            break;
          case 'submitScan':
            result = await handleSubmitScan(ctx, principal, opId, deviceId, payload);
            break;
          case 'decideRequest':
            result = await handleDecideRequest(ctx, principal, opId, payload);
            break;
          case 'recordAssistedArrival':
            result = await handleRecordAssistedArrival(ctx, principal, opId, payload);
            break;
          case 'uploadCapture':
            result = await handleUploadCapture(ctx, principal, opId, payload);
            break;
          case 'fileCase':
            result = await handleFileCase(ctx, principal, opId, payload);
            break;
          case 'resolveCase':
            result = await handleResolveCase(ctx, principal, opId, payload);
            break;
          case 'connectDestination':
            result = await handleConnectDestination(ctx, principal, opId, payload);
            break;
          case 'startGoogleOAuth':
            result = await handleStartGoogleOAuth(ctx, principal, opId, payload);
            break;
          case 'reconnectDestination':
            result = await handleReconnectDestination(ctx, principal, opId, payload);
            break;
          case 'retryDelivery':
            result = await handleRetryDelivery(ctx, principal, opId, payload);
            break;
          case 'reconcileExport':
            result = await handleReconcileExport(ctx, principal, opId, payload);
            break;
          case 'rebuildManagedTab':
            result = await handleRebuildManagedTab(ctx, principal, opId, payload);
            break;
          case 'runCleanupJob':
            result = await handleRunCleanupJob(ctx, principal, opId);
            break;
          // v2 MGIT edition commands
          case 'reserveVerificationSend': {
            const ref = ctx.db.collection('verificationCooldowns').doc(principal.uid);
            const now = ctx.clock.nowMs();
            await ctx.db.runTransaction(async tx => {
              const prior = await tx.get(ref);
              if (Number(prior.data()?.['nextAtMs'] ?? 0) > now) {
                throw new ApiError(429, OUTCOME_CODES.RATE_LIMITED, 'Wait one minute before requesting another link.');
              }
              tx.set(ref, { nextAtMs: now + 60_000 });
            });
            result = makeResponse({ ok: true, code: OUTCOME_CODES.OK, operationId: opId,
              serverTimeMs: now, message: 'Verification request allowed.' });
            break;
          }
          case 'bootstrapAccount':
            result = await handleBootstrapAccount(ctx, principal, opId, deviceId, payload);
            break;
          case 'syncEmailVerification':
            result = await handleSyncEmailVerification(ctx, principal, opId);
            break;
          case 'requestEmailChange':
            result = await handleRequestEmailChange(ctx, principal, opId, payload);
            break;
          case 'finalizeEmailChange':
            result = await handleFinalizeEmailChange(ctx, principal, opId, payload);
            break;
          case 'repairIdentityOperations':
            result = await handleRepairIdentityOperations(ctx, principal, opId);
            break;
          case 'revokeSessions':
            result = await handleRevokeSessions(ctx, principal, opId, payload);
            break;
          case 'submitAcademicClaim':
            result = await handleSubmitAcademicClaim(ctx, principal, opId, payload);
            break;
          case 'reviewAcademicClaim':
            result = await handleReviewAcademicClaim(ctx, principal, opId, payload);
            break;
          case 'saveProfileSection':
            result = await handleSaveProfileSection(ctx, principal, opId, body.expectedRevision, payload);
            break;
          case 'advanceTerm':
            result = await handleAdvanceTerm(ctx, principal, opId, payload);
            break;
          case 'requestAccountDeletion':
            result = await handleRequestAccountDeletion(ctx, principal, opId, payload);
            break;
          case 'markNotificationsRead':
            result = await handleMarkNotificationsRead(ctx, principal, opId, payload);
            break;
          case 'toggleClubFollow':
            result = await handleToggleClubFollow(ctx, principal, opId, payload);
            break;
          case 'applyToClub':
            result = await handleApplyToClub(ctx, principal, opId, payload);
            break;
          case 'reviewClubApplication':
            result = await handleReviewClubApplication(ctx, principal, opId, payload);
            break;
          case 'appointOfficer':
            result = await handleAppointOfficer(ctx, principal, opId, payload);
            break;
          case 'suggestClub':
            result = await handleSuggestClub(ctx, principal, opId, payload);
            break;
          case 'reviewClubSuggestion':
            result = await handleReviewClubSuggestion(ctx, principal, opId, payload);
            break;
          case 'claimClub':
            result = await handleClaimClub(ctx, principal, opId, payload);
            break;
          case 'manageWaitlist':
            result = await handleManageWaitlist(ctx, principal, opId, payload);
            break;
          case 'respondSeatOffer':
            result = await handleRespondSeatOffer(ctx, principal, opId, payload);
            break;
          default:
            throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, `Unknown command: ${command}`);
        }

        const latencyMs = Date.now() - startMs;
        logOperational({
          level: 'info',
          event: `command:${command}`,
          operationId: opId,
          code: result.code,
          latencyMs,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      throw new ApiError(404, OUTCOME_CODES.NOT_FOUND, 'Route not found.');
    } catch (err) {
      ctx.metrics.errorsTotal += 1;
      const latencyMs = Date.now() - startMs;
      if (err instanceof ApiError) {
        logOperational({
          level: err.status >= 500 ? 'error' : 'warn',
          event: 'api_error',
          operationId: fallbackOpId,
          code: err.code,
          latencyMs,
          meta: { path, status: err.status },
        });
        sendJson(
          res,
          err.status,
          makeResponse({
            ok: false,
            code: err.code,
            operationId: fallbackOpId,
            serverTimeMs: ctx.clock.nowMs(),
            message: err.message,
            retryable: err.retryable,
            nextAction: err.nextAction,
          })
        );
        return;
      }
      logOperational({
        level: 'error',
        event: 'unhandled_error',
        operationId: fallbackOpId,
        code: OUTCOME_CODES.PROVIDER_ERROR,
        latencyMs,
        meta: { path, errName: err instanceof Error ? err.name : 'unknown' },
      });
      // Never leak stack traces or internal errors to clients (Section 18)
      sendJson(
        res,
        500,
        makeResponse({
          ok: false,
          code: OUTCOME_CODES.PROVIDER_ERROR,
          operationId: fallbackOpId,
          serverTimeMs: ctx.clock.nowMs(),
          message: 'Something interrupted this request. Retry using the same operation reference.',
          retryable: true,
        })
      );
    }
  };
}
