# kwik — Requirements & Acceptance Traceability Matrix

Last updated: 2026-12-26 (IST)
Status legend: `PASS_UNIT` | `PASS_SQLITE_NODE` | `PASS_CONTRACT` | `PASS_EMULATOR` | `PASS_WEB_E2E` | `PENDING_PHYSICAL_OR_HUMAN` | `BLOCKED_EXTERNAL`

## Core sections & exercises
| Section | Requirement | Implementation | Test / Evidence | Status |
|---|---|---|---|---|
| 01 | Lowercase `kwik`, configurable IDs, Asha demo | `packages/design`, `scripts/seed.ts`, `scripts/demo-walkthrough.ts` | `demo:walkthrough` + `acceptance.test.ts` | PASS_EMULATOR |
| 04 | Separate physical entry, server attendance, external delivery | `services/api`, `services/worker`, UI states | `acceptance.test.ts` + screenshots | PASS_EMULATOR |
| 05 | Warm paper `#F7F7F2`, `#142821`, `#125C48`, vector `k` notch, WCAG 2.2 AA | `packages/design`, `DESIGN.md`, `apps/web/src/styles.css` | `domain.test.ts` + Lighthouse 100/100 | PASS_WEB_E2E |
| 06 | Student screens S01–S09 | `apps/web/src/views/StudentViews.tsx`, `apps/mobile/app/*` | Live browser check + `acceptance.test.ts` | PASS_WEB_E2E (native pending) |
| 07 | Organise screens O01–O08 | `apps/web/src/views/OrganiseViews.tsx` | Live API + `acceptance.test.ts` | PASS_EMULATOR |
| 08 | Unified policy engine | `packages/domain/src/policy.ts` | `domain.test.ts` | PASS_UNIT |
| 09 | Default-deny Firestore rules & data map | `firestore.rules`, `firestore.indexes.json`, `DATA-MAP.md` | `firestore.rules.test.ts` | PASS_EMULATOR |
| 10 | Online protocol, idempotency, TX, capacity, visits | `services/api/src/handlers/checkin.ts` | `acceptance.test.ts` | PASS_EMULATOR |
| 11 | Dual queues, SQLCipher interface, migrations, settlement | `apps/mobile/src/offline/*`, `uploadCapture` | `queue.test.ts` + `acceptance.test.ts` | PASS_SQLITE_NODE (native SQLCipher pending) |
| 12 | Google Sheets adapter, Local Test Sink, rowMap, CSV safety | `services/worker/src/*`, `packages/contracts/src/csv.ts` | `sheets-worker.test.ts` + `domain.test.ts` | PASS_CONTRACT (live Google BLOCKED_EXTERNAL) |
| 13 | Privacy notices, retention, deletion suppression, kill-switch | `services/api/src/handlers/cases-exports.ts`, `DATA-MAP.md` | `sheets-worker.test.ts` + `acceptance.test.ts` | PASS_EMULATOR |
| 15 Ex 1 | 100 attendees, 5 scanners (70 adv, 20 man, 5 decl, 5 exp, 20 dup, 10 retries) | `services/api` | `acceptance.test.ts` (90/5/5/20/10, `p50=2655ms`, `p95=2670ms`) | PASS_EMULATOR |
| 15 Ex 2 | 30-seat lab, 50 concurrent attendees | `services/api` | `acceptance.test.ts` (exact 30 admitted / 20 full / 0 neg) | PASS_EMULATOR |
| 15 Ex 3 | 50 offline captures, 2 devices (45 distinct, 5 overlap, 3 app / 1 decl / 1 exp) | `services/api` | `acceptance.test.ts` (exact 43 distinct / 5 dup / 1 decl / 1 exp) | PASS_EMULATOR |

## Acceptance cases (all 50 cases: A01–E06)
| Case | Title | Primary Test / Evidence | Status |
|---|---|---|---|
| A01 | Two colleges, one roll number (`0042`) | `tests/integration/acceptance.test.ts` (Test 1) | PASS_EMULATOR |
| A02 | One student, two affiliations (stale profile rev) | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| A03 | Certificate name correction (frozen history + same row) | `tests/integration/acceptance.test.ts` (Test 1) | PASS_EMULATOR |
| A04 | Hidden contact (login email, cert email, phone excluded) | `domain.test.ts` + `acceptance.test.ts` (Test 1) | PASS_EMULATOR |
| A05 | International & local text (Telugu, comma dept, `0017/CS`, bio graphemes) | `tests/unit/domain.test.ts` + seeded UI screenshot | PASS_UNIT |
| A06 | Refused required field (no record or export) | `tests/integration/acceptance.test.ts` (Test 1) | PASS_EMULATOR |
| A07 | Unrequested preset fields rejected | `domain.test.ts` + `acceptance.test.ts` (Test 1) | PASS_EMULATOR |
| A08 | Old approval invalidated after policy/recipient change | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| A09 | Signed out / account switch isolation during review | `acceptance.test.ts` (`FORBIDDEN` hijack) + `App.tsx` state reset | PASS_EMULATOR |
| A10 | Withdrawal pending offline / honest already-committed report | `acceptance.test.ts` + `StudentViews.tsx` offline branch | PASS_EMULATOR |
| B01 | Two volunteers scan together (one active request) | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B02 | Opposite decisions race (first terminal wins) | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B03 | Late approval isolated to pending lane projection | `services/api/src/handlers/checkin.ts` (`scannerProjections`) | PASS_EMULATOR |
| B04 | Ordinary QR rotation overlap (request keeps 120s window) | `tests/integration/acceptance.test.ts` (Test 2, +90s clock) | PASS_EMULATOR |
| B05 | Reused & rotated volunteer invitation blocked | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B06 | Shift revocation denies mid-shift scan immediately | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B07 | Wrong gate or session rejected preserving pass | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B08 | Repeated camera frames debounced (5s hold = 1 op) | `tests/unit/domain.test.ts` (`ScannerDebounceController`) | PASS_UNIT |
| B09 | Seat disappears during review (`capacity_full` in TX) | `services/api/src/handlers/checkin.ts` + Exercise 2 TX path | PASS_EMULATOR |
| B10 | Duplicate registration import flagged (no auto-merge) | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B11 | Shortened day (cancelled session revokes active grants) | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| B12 | Return after exit (idempotent exit + limited re-entry) | `domain.test.ts` + `acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| C01 | Campus Wi-Fi captive portal HTML/redirect detected | `tests/offline/queue.test.ts` | PASS_UNIT |
| C02 | Mobile data works / backend health probe | `tests/offline/queue.test.ts` | PASS_UNIT |
| C03 | No prepared pass in airplane mode | `apps/mobile/app/pass.tsx` + `queue.test.ts` | PASS_UNIT (device drill pending) |
| C04 | Crash after save / durable SQLite commit | `tests/offline/queue.test.ts` | PASS_SQLITE_NODE (native kill test pending) |
| C05 | New operator on shared phone (partition isolation) | `tests/offline/queue.test.ts` | PASS_SQLITE_NODE |
| C06 | Storage failure (unencrypted refused, disk-full stop) | `tests/offline/queue.test.ts` | PASS_SQLITE_NODE |
| C07 | Clock jumps & reboot drift flag | `domain.test.ts` + `uploadCapture` quarantine | PASS_UNIT |
| C08 | Mixed offline upload batch (independent outcomes) | `tests/integration/acceptance.test.ts` (Exercise 3) | PASS_EMULATOR |
| C09 | Reconnect storm & expired lease reclaim | `tests/offline/queue.test.ts` | PASS_SQLITE_NODE |
| C10 | Lost phone missing closeout even with zero last pending | `tests/integration/acceptance.test.ts` (Test 2) | PASS_EMULATOR |
| C11 | Schema upgrade v1→v2 with 10+ (50) pending & rollback | `tests/offline/queue.test.ts` | PASS_SQLITE_NODE |
| C12 | Offline settlement inside vs past allowance | `tests/integration/acceptance.test.ts` (Exercise 3) | PASS_EMULATOR |
| D01 | Remote success, local timeout (read-before-retry) | `sheets-worker.test.ts` + `demo:walkthrough` | PASS_CONTRACT |
| D02 | Simultaneous destinations (isolated disconnect & wrong acct) | `sheets-worker.test.ts` + `reconnectDestination` | PASS_CONTRACT |
| D03 | Human sorts register (row move conflict + reconcile) | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT |
| D04 | Denied/removed field becomes explicit blank cell `""` | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT |
| D05 | Formula-like text `RAW` + safe CSV export | `domain.test.ts` + `sheets-worker.test.ts` | PASS_CONTRACT |
| D06 | Revoked OAuth pauses exports (`RECONNECT_NEEDED`) | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT (live Google BLOCKED_EXTERNAL) |
| D07 | Public sharing change pauses private exports | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT |
| D08 | Stale retry after deletion blocked by suppression marker | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT |
| D09 | Header changes refuse guessed column write | `tests/worker/sheets-worker.test.ts` | PASS_CONTRACT |
| D10 | Faculty reviewer counts-only (denies PII, CSV & direct reads) | `firestore.rules.test.ts` + `acceptance.test.ts` | PASS_EMULATOR |
| E01 | Accessibility at the door (focus trap, ARIA, contrast) | Lighthouse 100/100, `AccessibleSheet` | PASS_WEB_E2E (TalkBack/VoiceOver pending) |
| E02 | Busy photo frame (multi-code / discovery QR rejected) | `tests/unit/domain.test.ts` | PASS_UNIT (physical camera pending) |
| E03 | Battery & glare (brightness boost + restore lifecycle) | `tests/unit/domain.test.ts` (`PassBrightnessController`) | PASS_UNIT (physical glare test pending) |
| E04 | First-time volunteer clarity (outcomes + printable guide) | `VOLUNTEER.md`, `/gallery` | PENDING_PHYSICAL_OR_HUMAN |
| E05 | Long regional text at 320px & enlarged font | 320px `overflow:false` + Telugu screenshot check | PASS_WEB_E2E |
| E06 | Camera permission denied & recovery (no loop) | `apps/mobile/app/scanner.tsx` | PENDING_PHYSICAL_OR_HUMAN |

## Version 2 MGIT edition acceptance cases (K01–K30)
| Case | Requirement | Primary Test / Evidence | Status |
|---|---|---|---|
| K01 | Identical login emails w/ casing race → single active claim | `tests/integration/mgit-k-cases.test.ts` + `mgit-domain.test.ts` | PASS_EMULATOR |
| K02 | Two identities race same MGIT roll → 1 winner, neutral conflict | `tests/integration/mgit-k-cases.test.ts` | PASS_EMULATOR |
| K03 | Roll namespace ignores dept/section; allows other college | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K04 | Leading zeros, `/`, and invisible char rejection | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K05 | Crash resume after Auth create → same UID, no duplicate | `mgit-k-cases.test.ts` (`bootstrapAccount` idempotency) | PASS_EMULATOR |
| K06 | Verification gate blocks real pass until verified | `mgit-k-cases.test.ts` + `demo:mgit` (`EMAIL_NOT_VERIFIED`) | PASS_EMULATOR |
| K07 | Reset password rejects wrong-purpose / expired / used links | `AuthRecoveryViews.tsx` (`verifyPasswordResetCode` gate) | PASS_UNIT / WEB (email link E2E pending live SMTP) |
| K08 | Password change & revoked sessions deny commands | `mgit-k-cases.test.ts` (`revokeSessions` + `sessionRegistry`) | PASS_EMULATOR |
| K09 | Login email change keeps UID, contact email & receipts | `mgit-k-cases.test.ts` + `demo:mgit` (old token 401 verified) | PASS_EMULATOR |
| K10 | Interrupted email change reconciled by repair job | `mgit-k-cases.test.ts` (`repairIdentityOperations`) | PASS_EMULATOR |
| K11 | Verified alias owned elsewhere blocked w/o linking | `mgit-k-cases.test.ts` (`EMAIL_CLAIM_CONFLICT`, zero leak) | PASS_EMULATOR |
| K12 | Linked provider vs self-entered contact recovery | `AuthRecoveryViews.tsx` (`/recover`) | PASS_WEB_E2E (federated OAuth linking pending credentials) |
| K13 | Account switch discards stale callbacks & listeners | `App.tsx` (`sessionGenRef` + state wipe) | PASS_WEB_E2E |
| K14 | Encrypted per-operator queue isolated across switch | `tests/offline/queue.test.ts` + `PendingScansSwitchModal` | PASS_SQLITE_NODE (native SQLCipher pending) |
| K15 | Borrowed phone `"Use once"` ephemeral persistence | `AuthRecoveryViews.tsx` (`browserSessionPersistence`) | PASS_WEB_E2E (physical restart check pending) |
| K16 | Switch college affiliation keeps same identity | `ProfileMgitViews.tsx` + `manageAffiliation` | PASS_WEB_E2E |
| K17 | Idempotent 66-entry MGIT directory import preserves admin edits | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K18 | `Dance`, `Microcosm`, `IIC` search disambiguation | `mgit-domain.test.ts` + live browser `/clubs` check | PASS_WEB_E2E |
| K19 | Approved club member still denied event publication | `mgit-k-cases.test.ts` (`FORBIDDEN`) | PASS_EMULATOR |
| K20 | Expired officer term denied immediately | `mgit-k-cases.test.ts` (`FORBIDDEN`) | PASS_EMULATOR |
| K21 | GitHub-only showcase export leaves LinkedIn/Portfolio `""` | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` + `demo:mgit` | PASS_EMULATOR |
| K22 | Lookalike URL rejected; link removal revokes grants | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K23 | Term change keeps history & earlier receipts intact | `mgit-k-cases.test.ts` (`advanceTerm`) | PASS_EMULATOR |
| K24 | Policy bump marks grants stale, no profile backfill | `mgit-k-cases.test.ts` (`publishPolicy` + notification) | PASS_EMULATOR |
| K25 | Last club owner removal blocked (`LAST_OWNER_REQUIRED`) | `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K26 | Suggest club detects duplicates w/o granting rights | `mgit-domain.test.ts` + `mgit-k-cases.test.ts` | PASS_EMULATOR |
| K27 | Restricted event blocks unverified claim | `mgit-k-cases.test.ts` (`ACADEMIC_CLAIM_REQUIRED`) | PASS_EMULATOR |
| K28 | 104 visual states matrix (`97` working / `7` partial / `0` blocked) | `GalleryView.tsx` + Chrome DevTools MCP screenshots | PASS_WEB_E2E (`references/*.png` not supplied) |
| K29 | Public event link `/events/:code` + cancelled event guard | `App.tsx` + `EventDetailCard` | PASS_WEB_E2E |
| K30 | Deletion checks dependencies, disables passes & sets suppression | `mgit-k-cases.test.ts` (`ACCOUNT_DELETION_BLOCKED` + `ACCOUNT_RESTRICTED`) | PASS_EMULATOR |
