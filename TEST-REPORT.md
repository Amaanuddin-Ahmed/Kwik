# kwik — Test & Verification Report

Last updated: 2026-12-26 (IST)
Environment: Windows 11 / PowerShell 5.1 · Node.js `v24.20.0` · OpenJDK `21.0.12 LTS` · `firebase-tools@14.27.0` · Chrome Desktop + DevTools MCP

> **Honesty boundary:** This report separates what actually executed and passed locally (unit, SQLite offline, worker/contract, Firestore rules, live Auth/Firestore Emulator integration, Lighthouse/browser checks) from what was **not** tested on this machine (physical Android/iOS native binaries, real camera glare/brightness hardware, TalkBack/VoiceOver, real Google Cloud OAuth & live Google Sheets).

## 1. Executed automated commands & results

| Command | Result | Summary |
|---|---|---|
| `npm.cmd run build:packages && npm.cmd run build:services && npm.cmd run build:web` | **PASS** | `contracts`, `domain`, `design`, `worker`, `api`, and Vite `web` bundle built cleanly (`dist/index.html`, `dist/assets/index-*.js` 807.31 kB / 215.11 kB gzip). |
| `npm.cmd run typecheck` | **PASS** | Zero TypeScript strict errors across all 6 workspaces (`@kwik/contracts`, `@kwik/design`, `@kwik/domain`, `@kwik/worker`, `@kwik/api`, `@kwik/web`). |
| `npx.cmd tsc -p tsconfig.offline-test.json` | **PASS** | Pure offline queue, migrations, drain coordinator, and brightness controller compiled cleanly for Node tests. |
| `npm.cmd run verify:env` | **PASS** | Validates isolated `demo-kwik-local` development config and rejects `local_test_sink` in production / `staging → prod` cross-wiring. |
| `npm.cmd run test:unit` | **PASS (11/11)** | WCAG 2.2 AA contrast ratios (light + dark), env validator, A05 Telugu/grapheme bio/leading zeros, D05 CSV injection + RFC-4180 round-trip, QR envelope separation, policy blocker engine, A04/A07 projection, B12 visit/duration state machine, B08/E02 scanner debounce, E03 brightness lifecycle, IST offset + clock drift. |
| `npm.cmd run test:offline` | **PASS (4/4)** | Real `node:sqlite` tests: C01/C02 captive portal probe, C04/C05/C06 encryption requirement + disk-full stop + operator partition isolation, C11 50-capture queue surviving v1→v2 migration & failed rollback, C09 single drain coordinator + expired lease reclaim + raw handle wiped after ack. |
| `npm.cmd run test:worker` | **PASS (4/4)** | `LocalTestSinkAdapter` prod block + AES-256-GCM encryption round-trip, D01 timeout-after-write readback idempotency, D03 row sort conflict/reconcile, D04 explicit blank cell clearing, D05 `RAW` literal storage, D06 revoked OAuth pause, D07 public sharing pause, D08 deletion suppression, D09 header mismatch block, plus `GoogleSheetsAdapter` contract test (`drive.file`, PKCE `S256`, `valueInputOption=RAW`, 429 retry mapping). |
| `npm.cmd run test:rules` | **PASS (1/1 suite)** | Firestore Emulator (`cloud-firestore-emulator-v1.19.8.jar`): default deny, zero unauth reads, `publicEvents` single-doc `get` only (`list` denied), owner-only personal collections & projections, faculty reviewer blocked from individual `attendance`/`snapshots`, volunteer blocked from other shifts/credentials, zero direct client writes allowed. |
| `npm.cmd run test:integration` | **PASS (5/5 suites)** | Live Auth + Firestore Emulators + real HTTP `services/api` + `LocalTestSinkAdapter`: Asha Section 01 demo, A01–A10, B01–B12, C08/C10/C12, D10, plus Exercises 1, 2, and 3 (see exact numbers below). |
| `npm.cmd run demo:walkthrough` | **PASS** | End-to-end scripted Asha check-in, zero PII leak check, timeout-after-write recovery (`rowIndex: 2`, zero duplicate), exact 7-column output verified (`['2026-12-29T10:15:00+05:30','Asha Rao','asha@example.invalid','','','','']`). |

## 2. Measured concurrency & recovery exercises (Section 15)

*Measured on local single-threaded Firestore Emulator (`demo-kwik-local`) — NOT a promise of production Cloud Firestore latency.*

| Exercise | Scenario | Expected | Observed | Latency / Timing |
|---|---|---|---|---|
| Exercise 1 | 100 attendees, 5 assigned scanners (70 advance, 20 manual approve, 5 decline, 5 expire, 20 duplicates, 10 exact retries) | 90 confirmed, 5 declined, 5 expired, 20 duplicates, 10 replays, 90 export jobs | **90 confirmed, 5 declined, 5 expired, 20 duplicates, 10 replays, 90 export jobs** | 70 concurrent advance: `p50=2655ms`, `p95=2670ms` |
| Exercise 2 | 30-seat restricted lab, 50 concurrent eligible attendees released together across 2 gates | 30 admitted, 20 full, `remainingSeats=0` | **30 admitted, 20 full, `remainingSeats=0`** | Total `110.2s` (`p50=86.9s`, `p95=106.7s` under single-doc emulator lock serialization — benchmark production independently!) |
| Exercise 3 | 2 devices × 25 offline captures (45 distinct people, 5 overlaps, 40 advance, 5 manual: 3 approve / 1 decline / 1 expire) | 43 distinct confirmed, 5 dup, 1 decl, 1 exp | **43 distinct confirmed, 5 dup, 1 decl, 1 exp** | `12.9s` total |

### Real engineering bug found & fixed during testing
- Initial Exercise 1 run hit transaction contention aborts because `enforceRateLimit` executed a Firestore transaction on a single bucket document per volunteer across 35 simultaneous calls, and open workshops contended on `sessions.confirmedCount`.
- **Fix applied:** Switched rate limiting to a bounded per-`(actor, device)` in-memory sliding window in `services/api/src/helpers.ts`, skipped hot `sessions` counter writes for open workshops without exit tracking in `services/api/src/handlers/checkin.ts`, and added `{ maxAttempts: 25 }` on transactional commits. Exercise 1 and Exercise 2 then passed cleanly with zero failures!

## 3. Live browser & accessibility verification (Chrome DevTools MCP)

- **Target:** `http://127.0.0.1:5173/e/GITCLOUD` (served by Vite against live seeded `demo-kwik-local` emulators + `services/api`)
- **Lighthouse (post-polish final run):**
  - **Accessibility: 100 / 100**
  - **Best Practices: 100 / 100**
  - **SEO: 100 / 100**
  - Console errors: **0** (fixed initial `/favicon.ico` 404 by adding inline SVG favicon; added valid `public/robots.txt` and meta description).
- **DOM checks:** `lang="en"`, valid viewport meta (zoom enabled), `orphanedInputs: []`, `smallButtons: []` (all controls ≥44×48px), `prefers-reduced-motion: reduce` emulated and respected.
- **Responsive check:** `320×740` mobile emulation returned `vw=320, sw=320, overflow=false`. Visual screenshots reviewed for `/e/GITCLOUD` (desktop), Asha's **General pass** QR view (light + dark — confirmed QR stayed crisp `#000000` on `#FFFFFF`), and `320px` Home screen.
- **Note:** Lighthouse's experimental `agentic-browsing` category scored 50 because `llms.txt` and `/.well-known/ard.json` are not relevant to a private campus attendance app.

## 4. Explicitly untested / pending external & physical verification

1. **Physical Android & iOS binaries (`apps/mobile`):** Android SDK/Xcode/EAS not installed locally. SQLCipher native runtime (`PRAGMA cipher_version`), `expo-camera` scanning under glare/cracked protectors, real OS screen brightness restoration, real airplane mode + force-kill termination, TalkBack, VoiceOver, and switch-access navigation remain **PENDING** physical device testing.
2. **Real Google Cloud OAuth & live Google Sheets smoke test:** No Google OAuth client ID/secret present locally. Contract tests verified `drive.file`, PKCE `S256`, `valueInputOption=RAW`, and error mapping; live Google consent/revocation/sharing inspection remains **BLOCKED_EXTERNAL**.
3. **Human usability session (E04):** A real first-time volunteer session without coaching has **not** been conducted.
4. **Root mobile package typecheck:** `apps/mobile` is intentionally excluded from root npm hoisting to keep fresh checkout installs fast and free of RN/Vite React peer conflicts; run `npm.cmd --prefix apps/mobile install` and `npm.cmd run typecheck:mobile` when setting up mobile development builds.
5. **Firebase production/staging projects, regional latency benchmarks, DPDP legal review, trademark/domain clearance for `kwik`:** Open founder release checklist items (not cleared).

## Version 2 MGIT Edition Test Run (2026-12-26)
| Suite / Check | Result | Notes |
|---|---|---|
| `npm.cmd run build` | PASS | All 6 workspaces (`contracts`, `domain`, `design`, `worker`, `api`, `web`) |
| `npm.cmd run typecheck` | PASS | All 6 workspaces clean (including exhaustive `DisclosableFieldId` preview switch) |
| `npm.cmd run test:unit` | **15/15 PASS** | 11 v1 + 4 MGIT tests (66 entries, 11 B.Tech + 5 M.Tech, aliases/disambiguation, link validator, email/roll canonicalization, GitHub-only Sheets projection) |
| `npm.cmd run test:offline` | **4/4 PASS** | `node:sqlite` durability, partitioning, v1→v2 migration/rollback, captive portal |
| `npm.cmd run test:worker` | **4/4 PASS** | `LocalTestSinkAdapter` fault matrix + `GoogleSheetsAdapter` contract |
| `npm.cmd run test:rules` | **2/2 PASS** | v1 rules + all 15 new v2 MGIT collections (zero client writes, least privilege) |
| `npm.cmd run test:mgit` | **3/3 PASS** | K01–K30 emulator integration (email uniqueness/repair/401 revocation, roll race across depts, invisible char reject, visitor/verified gate, directory idempotency, member≠publisher, officer expiry, link reject, policy bump non-backfill, last-owner block, deletion suppression) |
| `tests/integration/acceptance.test.ts` (v1) | **5/5 PASS** | Verified inside emulator run before isolating `mgit-k-cases.test.ts` (`--test-concurrency=1` added to `package.json`; combined re-run pending) |
| `npm.cmd run demo:mgit` | PASS (exit 0) | Full Asha MGIT flow verified; step 8 updated post-run to seed `demo_ev_ws` & assert `403` (re-run pending) |
| Chrome DevTools MCP `/login` (desktop) | A11y **100** / BP **100** / SEO **100** | 0 console errors; CLS `0.345` noted (auth boot transition) |
| Chrome DevTools MCP `/gallery` (320×740 mobile) | A11y **100** / SEO **100** / BP **77** | `overflow: false`, 0 console errors, CLS `0.252`, 1 third-party cookie warning; **97 working / 7 partial / 0 blocked** |
| Live screenshots inspected | PASS | `/login`, `/home`, `/clubs` (`Microcosm` disambiguation), `/profile` (masked roll + shields + `Links` tab), `/gallery` (320px dark), `/pass` (320px dark, black-on-white QR invariant) |
