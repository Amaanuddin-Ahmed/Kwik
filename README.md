# kwik

One pass. Quick entry. Your choice.

Students approve event-specific details. Volunteers see gate decisions. Club leads manage events, attendance and export. This branch is a development build for synthetic data. [Test evidence](TEST-REPORT.md) and [remaining work](docs/ISSUES.md) describe its release limits.

## Run the Windows demo

Use Node 24, npm 11, JDK 21 and PowerShell. Start in the directory containing this README. The first install and Firebase CLI or emulator downloads require internet access. Leave each terminal open. The development defaults use only the demo project.

**Terminal 1**

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
npm.cmd run emulators
```

**Terminal 2**, after the emulators report ready

```powershell
npm.cmd run seed
npm.cmd run dev:api
```

**Terminal 3**

```powershell
npm.cmd run dev:web
```

Visit [kwik](http://127.0.0.1:5173). Use `asha.mgit@example.invalid` for an MGIT student or `priya.lead@example.invalid` for a club owner. The emulator-only password is `kwik-demo-pass-2026`. All seed identities are fictional. Auth uses port 9099 and Firestore uses 8080. The API is on 5005. A new local signup produces a development link in the Auth Emulator. No Gmail or Google Sheets delivery takes place in this mode. Keep emulator logs private.

## Run checks

With all three processes running, use `npm.cmd run test:browser` in a fourth terminal with Chrome installed. It checks the project and mock adapter before creating disposable accounts. It changes local demo state. Stop the three servers with Ctrl+C before running the emulator suites on their default ports.

```powershell
npm.cmd run verify:env
npm.cmd run typecheck
npm.cmd run test:all
```

## Android development

Use the same built workspace. Install Android Studio and configure the Android SDK and an authorised debug device. Run the three desktop demo services. From another terminal use

```powershell
npm.cmd --prefix apps/mobile ci --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck:mobile
adb reverse tcp:5005 tcp:5005
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8080 tcp:8080
adb reverse tcp:9099 tcp:9099
npm.cmd --prefix apps/mobile run android
```

For subsequent sessions use `npm.cmd run dev:mobile` with the development build installed. Native iOS builds require macOS and Xcode or an authorised build service. Neither platform has passed a real-device drill.

## Project map

- `apps/web` contains React screens, the authentication action handler and the organiser console.
- `apps/mobile` contains the Expo client, camera and protected queue.
- `packages` contains contracts, domain policy, seed directory and design tokens.
- `services/api` authenticates commands and runs Firestore transactions. `services/worker` handles managed register delivery.
- [Setup](SETUP.md), [architecture](ARCHITECTURE.md), [data map](DATA-MAP.md), [volunteer guide](VOLUNTEER.md), [operations](OPERATIONS.md) and [design](DESIGN.md) describe the system and intended pilot.
- [Build state](docs/BUILD-STATE.md), [traceability](docs/TRACEABILITY.md), [audit CSV](docs/audit-checklist.csv) and [test report](TEST-REPORT.md) identify verified and outstanding requirements.

Keep source-control exclusions for secrets, personal data, captures, build artifacts and emulator logs. Campus privacy approval, domain, branding clearance, Google consent and physical usability checks remain open.
