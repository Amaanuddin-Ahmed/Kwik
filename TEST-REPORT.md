# kwik verification report

Windows PowerShell, Node 24.20.0, npm 11.19.0, Temurin JDK 21.0.12.1 and Firebase CLI 14.27.0. Tests used synthetic records in demo-kwik-local. Browser clients used local Chrome via Playwright. The browser emulator pair ran on separate loopback ports 9199 and 8180. The CLI suites used 9099 and 8080. No test evidence here demonstrates contact with Gmail, Google Drive, a live Sheet or a physical phone.

## Executed checks

| Command or suite | Result | Evidence |
|---|---|---|
| npm.cmd run build | Passed | TypeScript packages, worker, API, Vite web bundle |
| npm.cmd run typecheck and npm.cmd run typecheck:mobile | Passed | Workspace and separate Expo project. Web typecheck and service builds repeated after the final edits |
| npm.cmd run verify:env | Passed | Demo project and local test adapter warning |
| npm.cmd run test:unit | 15 passed | Domain, policy, QR types, directory, contrast, text, links, clock and CSV |
| npm.cmd run test:offline | 4 passed | Node SQLite durability, ownership, leases, simulated failures and migration rollback |
| npm.cmd run test:worker | 6 passed | Local register and mocked Google HTTP, wrong account and isolation |
| npm.cmd run test:rules | 2 passed | Emulator permission tests |
| npm.cmd run test:integration | 12 passed | Auth and Firestore emulator suites including event close and prior offline settlement |
| npm.cmd run test:browser | Passed | Seven auth and ten journey checkpoints described below |
| Expo export for Android and iOS | Passed | Hermes JavaScript and assets for both platforms. Native binary, installation and hardware behavior unverified |

The five suites in `npm.cmd run test:all` total **39 passed, 0 failed, 0 skipped**. Browser checkpoints are separate. Each checkpoint maps to existing acceptance cases. The [184-row audit](docs/audit-checklist.csv) distinguishes 12 locally passed cases, 62 partial, five blocked and one missing. The corresponding 104 screen entries include 22 working locally, 81 partial and one missing. These counts assess primary workflows. Visual comparison remains outstanding. The [issue log](docs/ISSUES.md) and [traceability table](docs/TRACEABILITY.md) list gaps and reproduction surfaces.

## Browser checks

[Authentication](tests/browser/auth.mjs) checked login at 320, 360, 390, 430, 768 and 1280 pixels, cleared passwords across forms, a locked pass before verification and no repeat send on reload. A second browser context used the emulator-issued action code. The test rejected a wrong-purpose link and a spent reset link, restored a verified pass after reload, switched accounts, rejected the old password and wrong reauthentication, and verified that reset and login email change kept the same UID.

[Event journey](tests/browser/journey.mjs) published a two-gate event, connected a local destination, confirmed roster import and generated a single-use invite. A fresh student followed the invitation, verified through another context, saved a profile and claimed a registration. Another user joined, left and rejoined a waitlist, declined an offer, requested a shift and was approved. The test decoded rendered SVG pixels and submitted the QR payloads through the scanner form. A late approval updated the correct lane row while the next attendee stayed pending and then declined. One reconciled test row excluded login email. The test searched Dance, Microcosm and IIC at 320 pixels, advanced a term, switched colleges with separate text rolls and confirmed closed entry on the public link.

## Load and integrity

- Exercise 1 used 100 attendees on five scanners. Seventy advance and 20 manual approvals produced 90 records and 90 export jobs, with five declined, five expired, 20 duplicates and 10 operation replays. The concurrent advance batch measured P50/P95 of 2164/3713 ms.
- Exercise 2 admitted exactly 30 of 50 simultaneous attempts and refused the other 20. P50/P95 measured 2477/3657 ms.
- Exercise 3 uploaded 50 offline captures for 45 people including five overlaps. Forty advance approvals and three manual approvals yielded 43 attendances. One student declined and one decision expired.
- Timing varied with host contention. Another concurrent run measured P95 above 12 seconds on both online workloads. The suite asserts outcomes. Production latency and multi-instance throughput are still unknown. A physical rehearsal is required.

## Limits and next checks

No authorisation or configuration for an owner-controlled test mailbox, staging Firebase app or disposable Google destination was available. Real verification, inbox placement, cross-device HTTPS links, timed expiration, Google permissions, token renewal and delivery are unverified. Never publish action codes, tokens, private logs or QR values. Local HTTP mocks exercise request shape and error handling. They cannot establish external delivery.

No Android SDK device or iOS test phone was exercised. Test SQLCipher, process death, offline withdrawal, foreground sync, glare, camera permissions, screen reader use and real volunteer handoff. The nine PNGs and separate release checklist must still be compared against the application.

## Implementation references

The distinction between emulator links and real inbox verification follows the [Firebase Auth Emulator guide](https://firebase.google.com/docs/emulator-suite/connect_auth). The web flow follows [Firebase custom action handlers](https://firebase.google.com/docs/auth/custom-email-handler) and [web user management](https://firebase.google.com/docs/auth/web/manage-users). The register adapter uses [file-specific Drive access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) and [RAW Sheets input](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption). Native storage verification requires a build with [Expo SQLite and SQLCipher](https://docs.expo.dev/versions/latest/sdk/sqlite/#sqlcipher).
