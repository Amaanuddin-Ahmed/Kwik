# kwik

One pass. Quick entry. Your choice.

**kwik** is a privacy-first campus event check-in system. Students enter their details once and approve what each club receives at the door. Volunteers get one clear lane decision without ever seeing student phone numbers or emails. Club leads get a trustworthy record, safe offline settlement, and a reconciled Google Sheet (or local test sink in development) with blank cells for unapproved details.

> **Name & release notice:** Keep the lowercase name `kwik` during development. Store listings, domain ownership, trademark review, institutional DPDP Act legal review, and real Google OAuth consent approval are open founder release checklist items — never treat them as cleared yet.

## What works today (verified locally in this repo)

- **Shared contracts, policy engine & design system** (`packages/contracts`, `packages/domain`, `packages/design`): pure TypeScript validation, grapheme bio counter, Telugu/Unicode support, inclusive names, text roll numbers (`0017/CS`), unified event policy blocker rules, visit/exit/re-entry state machine, scanner frame debounce, captive-portal connectivity probe, OWASP CSV formula-injection defense, `RAW` sheet projection, and WCAG 2.2 AA light/dark tokens.
- **Authoritative backend API** (`services/api`): authenticated commands, Firestore transactions, `operationId` idempotency, strict role & shift checks, concurrent duplicate protection, offline mixed-batch settlement, corrections, deletion suppression markers, faculty reviewer aggregate-only views, safe CSV export, and emergency kill-switch.
- **Durable Google Sheets worker & Local Test Sink** (`services/worker`): transactional `rowMap` reservation (no blind `values.append`), timeout-after-write readback check, explicit blank cells on unapproved/removed fields, header mismatch & public sharing blockers, human row-sort reconciliation, plus real `GoogleSheetsAdapter` (`drive.file` + `RAW`) behind the exact same interface.
- **Firestore security rules** (`firestore.rules`): default-deny, zero direct client writes, owner-only reads for personal projections, faculty reviewer blocked from individual attendance rows.
- **Responsive web companion & console** (`apps/web`): public `/e/:eventCode` preview, student pass & approval sheet (S01–S09), organise workspace, control room, scanner, cases, local test sink fault-injection panel (O01–O08), and `/gallery` stress-length view.
- **Expo React Native mobile app** (`apps/mobile`): Expo Router app shell, encrypted SQLCipher offline queue (`expo-sqlite` + `expo-secure-store`), versioned migrations (v1 → v2 with rollback), single drain coordinator, reversible brightness controller, camera permission fallback. *(Android/iOS native compilation and physical device drills require Android SDK/Xcode or EAS — not run locally on this machine.)*

## Quick start (Windows PowerShell)

On Windows PowerShell where script execution policy disables `.ps1` wrappers, use **`npm.cmd`** and **`npx.cmd`** instead of `npm` and `npx`.

```powershell
# 1. Install workspace dependencies
npm.cmd install

# 2. Build all shared packages, services, and web companion
npm.cmd run build

# 3. Validate isolated local environment (refuses unsafe prod defaults)
npm.cmd run verify:env

# 4. Run unit, offline SQLite, and Sheets worker tests (no emulator needed)
npm.cmd run test:unit
npm.cmd run test:offline
npm.cmd run test:worker

# 5. Start Firebase Auth + Firestore emulators (requires Java 21, keep window open)
npm.cmd run emulators
```

In a **second PowerShell window**:

```powershell
# 6. Seed fictional campus data (Asha, Ravi, N. Rao, Priya, Karan, Meera, Dr. Arjun)
npm.cmd run seed

# 7. Start the kwik backend API (http://127.0.0.1:5005)
npm.cmd run dev:api
```

In a **third PowerShell window**:

```powershell
# 8. Start the responsive web companion (http://127.0.0.1:5173)
npm.cmd run dev:web
```

Or run Firestore rules + full integration acceptance tests automatically in one command:

```powershell
npm.cmd run test:rules
npm.cmd run test:integration
```

## Sample fictional demo accounts

All seeded emulator accounts share password: `kwik-demo-pass-2026` (never use in production).

| Account | Role | Purpose |
|---|---|---|
| `asha.login@example.invalid` | Student | Asha Rao — Lakeside `0017/CS` + Meridian `0042`, contact email `asha@example.invalid` |
| `ravi.login@example.invalid` | Student | `రవి తేజ` — Meridian `0042` (same roll as Asha's exchange, Telugu script) |
| `nila.login@example.invalid` | Student | `N. Rao` — certificate name correction demo (A03) |
| `priya.lead@example.invalid` | Club owner | Meridian Coding Club (`GITCLOUD`, `SECLAB30`) |
| `karan.vol@example.invalid` | Volunteer | West Hall door scanner shift |
| `meera.vol@example.invalid` | Volunteer | East door scanner shift |
| `arjun.reviewer@example.invalid` | Faculty reviewer | Aggregate counts only (individual rows & CSV blocked) |
| `dev.otherclub@example.invalid` | Club owner | Meridian Tech Society (similarly named separate club) |

## Physical phone testing on local Wi-Fi

1. Start emulators and `dev:api` bound only on your trusted LAN test network (never public Wi-Fi).
2. Copy `.env.example` to `apps/mobile/.env` and replace `127.0.0.1` with your computer's LAN IPv4 address for `EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST`, `EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST`, and `EXPO_PUBLIC_KWIK_API_BASE_URL`.
3. Run `npm.cmd --prefix apps/mobile install` and build a development client for SQLCipher/camera testing (see [SETUP.md](./SETUP.md)). Expo Go is suitable only for compatible UI previews — **not** encrypted SQLCipher storage.

## Documentation index

- [SETUP.md](./SETUP.md) — Firebase project, Google OAuth, emulators, dev builds, real Sheets smoke test
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Trust boundaries, dual queues, sequence diagrams
- [DATA-MAP.md](./DATA-MAP.md) — Fields, access, retention, sample disclosure, deletion suppression
- [VOLUNTEER.md](./VOLUNTEER.md) — Printable one-page gate guide
- [OPERATIONS.md](./OPERATIONS.md) — Rehearsal, pilot runbook, costs, incident response, rollback
- [DESIGN.md](./DESIGN.md) — Tokens, palette, typography, accessibility checklist
- [TEST-REPORT.md](./TEST-REPORT.md) — Actual executed commands, outcomes, and untested gaps
- [docs/BUILD-STATE.md](./docs/BUILD-STATE.md) & [docs/TRACEABILITY.md](./docs/TRACEABILITY.md) — Living phase ledger and 50 acceptance cases
