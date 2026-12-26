# kwik — Build State Ledger

Last updated: 2026-12-26 (IST)
Workspace: Qscan
Project name: `kwik` ("One pass. Quick entry. Your choice.") — lowercase everywhere; store/trademark/domain review open before public release.

## Current phase
- **v1 Core (Phases A–H, A01–E06): COMPLETE locally**
- **v2 MGIT Edition (Sections A–E, K01–K30, Boards 01–13): COMPLETE locally (ready for founder review & physical/external verification)**

## Delivered v2 MGIT components
- [x] `fixtures/mgit-directory.json` + `packages/contracts/src/directory.ts`: all **66 sourced MGIT directory entries (`mgit-001`–`mgit-066`)**, **11 B.Tech** + **5 M.Tech** programmes (source 26), empty fixture memberships, non-joinable types (`campus-unit`, `staff`, `event-series`, `committee`).
- [x] Extended field registry (`packages/contracts/src/fields.ts`, `sheets.ts`, `models.ts`): `certificate_name`, `academic.department`, `academic.programme`, `academic.classLabel`, `academic.section`, `academic.year`, `academic.semester`, `academic.batch`, `academic.labGroup`, `professional.github`, `professional.linkedin`, `professional.portfolio` (all default OFF; 7-col compatibility layout preserved; `buildManagedHeaders` + `extraSchemaFields` wired through `services/worker`).
- [x] Domain helpers (`packages/domain/src/links.ts`, `directory.ts`, `identity.ts`): strict `new URL()` safe-link validator, alias/disambiguation directory search (`Dance`, `Microcosm`, `IIC`), email normalization without dot/plus stripping, institution-wide roll canonicalization rejecting invisible chars.
- [x] `firestore.rules` (updated via `firestore-rules-author`) + `firestore.indexes.json`: added 15 new v2 collections/subcollections preserving `allow write: if false;` on every match block and zero cross-user/cross-club reads.
- [x] `services/api/src/handlers/identity.ts` + `clubs.ts`: keyed HMAC `emailClaims`/`rollClaims` uniqueness, `identityOperations` + `repairIdentityOperations`, verified-email gate on `issuePresentation`, per-device `sessionRegistry` + `"Sign out everywhere"`, campus verifier queue, section-scoped profile saves w/ optimistic revision check, link-removal grant cancellation, term history advance, idempotent directory seeder preserving verified admin edits, follows/applications/memberships/officers with term expiry, suggest/claim/verify, last-owner handover block, policy-bump non-backfill, waitlist & seat offers, deletion dependency checks + suppression markers.
- [x] Mixed-content privacy hardening: `clubApplications` private `decisionNote` and `reviewerUid` stored in server-only `clubClaims/note_{applicationId}` instead of owner-readable docs; `handleRequestAccountDeletion` revokes refresh tokens when unblocked.
- [x] Dual synthetic workspace seed (`scripts/seed.ts` + `scripts/seed-mgit.ts`): preserves Meridian/Lakeside/West Hall (`GITCLOUD`, `SECLAB30`) AND adds MGIT (`mgit`, 66 directory entries, `MGITWORK`, `MGITSHOW`, Asha Rao `TEST-26-CS-0042`, external visitor, scoped `ver_mgit` verifier, demo lead & volunteer).
- [x] Web UI routes & components (`AuthRecoveryViews.tsx`, `ProfileMgitViews.tsx`, `ClubsDirectoryViews.tsx`, `GalleryView.tsx`, `App.tsx`): clean History routing across Boards 01–13, session generation counter discarding stale async callbacks, `PendingScansSwitchModal`, email-verification gate, single-use `oobCode` reset validation (no decorative 6-digit password reset input), 320px horizontal nav polish, **97 working / 7 partial / 0 blocked** across 104 states.

## Open external / physical / unverified items (honestly marked pending)
- Reference screenshots `references/01.png`–`07.png` and standalone supplied `mgit-directory.json` were not present in the workspace; `fixtures/mgit-directory.json` was generated directly from Section B3 of the master brief.
- Physical Android/iOS Expo development build compilation & hardware checks (SQLCipher native binary, camera glare, brightness restore, TalkBack/VoiceOver, airplane mode).
- Real Google Cloud OAuth consent screen & disposable test Google Sheet smoke test.
- Live Firebase staging/production projects, billing budget alerts, DPDP legal review, and `kwik` trademark/domain review.
- `scripts/demo-mgit-walkthrough.ts` step 8 was updated post-run to seed `demo_ev_ws` and assert exact `403 FORBIDDEN` for volunteer CSV export (previously returned `404` on unseeded `ev_mgit_workshop`); re-run `npm.cmd run demo:mgit` to verify `403`.
- Lighthouse noted desktop `/login` CLS `0.345` and mobile `/gallery` CLS `0.252` (from initial auth resolution flip) and 1 local emulator third-party cookie warning (`Best Practices 77` on `/gallery`).

## Fixes applied during v2 verification
1. Fixed `services/api/src/handlers/clubs.ts` & `identity.ts` mixed-content privacy caveat flagged by `firestore-rules-author`.
2. Fixed `apps/web/src/views/GalleryView.tsx` (`QrCodeSvg` import & literal backticks) and `apps/web/src/views/StudentViews.tsx` exhaustive `DisclosableFieldId` switch.
3. Added `--test-concurrency=1` to `package.json` `test:integration` (prevents `acceptance.test.ts` wiping Firestore concurrently with `mgit-k-cases.test.ts`).
4. Updated `scripts/seed.ts` import from `./seed-mgit.js` to `./seed-mgit.ts` for Node `--experimental-strip-types`.
5. Fixed `apps/web/src/styles.css` class aliases (`.text-input`, `.checkbox-row`, `.pass-ticket`), flexible `.mode-switch` tabs, and compact single-row scrollable 320px header nav.
6. Updated `tests/integration/mgit-k-cases.test.ts` to re-authenticate after Auth email change (confirming old token returned `401`) and normalize trailing empty cells (`normaliseReadbackRow`).

## Last successful commands
- `npm.cmd run build` — PASS (all 6 workspaces)
- `npm.cmd run typecheck` — PASS (all 6 workspaces)
- `npm.cmd run test:unit` — PASS (**15/15**)
- `npm.cmd run test:offline` — PASS (**4/4**)
- `npm.cmd run test:worker` — PASS (**4/4**)
- `npm.cmd run test:rules` — PASS (**2/2** suites: v1 + all 15 v2 collections)
- `npm.cmd run test:mgit` — PASS (**3/3** suites covering K01–K30 API/TX paths)
- `npm.cmd run seed` — PASS (Meridian/Lakeside + 66-entry MGIT workspace)
- `npm.cmd run demo:mgit` — PASS (exit 0; note step 8 `403` assertion edit awaits re-run)
- Chrome DevTools MCP Lighthouse: `/login` desktop **Accessibility 100 / Best Practices 100 / SEO 100**; `/gallery` 320×740 mobile **Accessibility 100 / SEO 100 / Best Practices 77**, `overflow: false`, 0 console errors.
