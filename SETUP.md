# kwik — Setup & Deployment Guide

This guide explains how to run **kwik** locally with zero paid credentials, and exactly what external steps are still needed before staging or production deployment.

## 1. Local development (no cloud credentials needed)

Prerequisites verified on this machine:
- Node.js 22+ (tested on `v24.20.0`)
- Java 11 or 21 LTS (tested on OpenJDK `21.0.12` — required by Firebase Emulator Suite)
- Windows PowerShell 5.1 (use `npm.cmd` and `npx.cmd` if `.ps1` execution is disabled)

Steps:
1. Follow the [local commands](README.md). For custom configuration set server process variables in the shell or a secret manager. Vite reads client variables under apps/web and Expo reads public variables under apps/mobile. Never copy server secrets to a client.
2. Emulator ports configured in `firebase.json`:
   - Auth Emulator: `127.0.0.1:9099`
   - Firestore Emulator: `127.0.0.1:8080`
   - Emulator UI: `127.0.0.1:4000`
   - kwik API: `127.0.0.1:5005`
   - kwik Web Companion: `127.0.0.1:5173`
3. Verify config rejects unsafe production setups:
   ```powershell
   npm.cmd run verify:env
   ```
4. Reset isolated local data at any time:
   ```powershell
   npm.cmd run reset
   ```

## 2. Firebase staging & production projects *(NOT YET PROVISIONED)*

Keep **development**, **staging**, and **production** in completely separate Firebase projects:
1. Create `kwik-staging` and `kwik-prod` (with billing budget alerts before enabling production Cloud Functions).
2. Enable **Email/Password** authentication (leave Anonymous Auth **disabled**!).
3. Configure authorized domains (bare hostname only, e.g. `app.yourdomain.tld` — no `https://` or port).
4. Deploy Firestore rules & composite indexes:
   ```powershell
   npx.cmd -y firebase-tools@14.27.0 deploy --only firestore:rules,firestore:indexes --project <PROJECT_ID>
   ```
5. Configure the Firebase email template handler to use your trusted HTTPS web origin at `/auth/action`. Serve deep links via the app shell. Keep action codes and query strings out of logs. Configure staging `KWIK_ENV`, `FIREBASE_PROJECT_ID`, `KWIK_ALLOWED_ORIGINS`, application default credentials and the protected 32-byte credential key. Unset emulator host variables. Set client variables with prefixes `VITE_` and `EXPO_PUBLIC_` for `KWIK_ENV`, `KWIK_API_BASE_URL`, `KWIK_SHEET_ADAPTER`, `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_API_KEY` and `FIREBASE_USE_EMULATORS=false`. Rebuild before testing. Verify the project ID and template for every action separately.
6. Select your region after reviewing campus latency, data residency, and cost (e.g. `asia-south1` for India-first pilots).

## 3. Google Sheets OAuth integration *(EXTERNAL APPROVAL REQUIRED)*

The real `GoogleSheetsAdapter` is implemented in `services/worker/src/google-sheets-adapter.ts` behind the same `SheetAdapter` interface as `LocalTestSinkAdapter`, with mocked HTTP contract checks in `tests/worker/sheets-worker.test.ts`. Live delivery remains unverified.

To perform the real Google smoke test with a **disposable club test account**:
1. In Google Cloud Console (for your staging project), enable:
   - **Google Sheets API**
   - **Google Drive API**
2. Configure the OAuth Consent Screen:
   - Add least-privilege scopes: `openid`, `email`, `https://www.googleapis.com/auth/drive.file`. The app creates an event register with file-specific access. No full spreadsheet scope is requested.
   - Add your test Google account under **Test users** while in Testing mode.
3. Create a **Web application** OAuth 2.0 Client ID with authorized redirect URI:
   - Local: `http://127.0.0.1:5005/v1/oauth/google/callback`
   - Staging/Prod: `https://<your-api-domain>/v1/oauth/google/callback`
4. Set server-only environment variables (never `VITE_*` or `EXPO_PUBLIC_*`!):
   - `KWIK_SHEET_ADAPTER=google_sheets`
   - `KWIK_CREDENTIAL_KEY_B64=<32-byte base64 key>`
   - `GOOGLE_OAUTH_CLIENT_ID=<client id>`
   - `GOOGLE_OAUTH_CLIENT_SECRET=<client secret>`
   - `GOOGLE_OAUTH_REDIRECT_URI=<redirect uri>`
   - `GOOGLE_OAUTH_ALLOWED_RETURN_ORIGINS=<web companion origin>`
5. Run the smoke test: connect the disposable account from **Organise → Sheets & sync**, check in one synthetic student with email blank, verify literal `RAW` storage (e.g. `0017/CS`, `=Test`), revoke access in Google Account settings, confirm kwik pauses with `RECONNECT_NEEDED`, reconnect, and verify zero duplicate rows.

## 4. Mobile development builds (`apps/mobile`)

`expo-sqlite` with **SQLCipher** (`useSQLCipher: true` in `apps/mobile/app.config.ts`) and `expo-camera` require a **development build** (`expo prebuild` / `eas build --profile development`), not Expo Go:
1. Install Android Studio + Android SDK (or use EAS cloud build).
2. Configure `KWIK_ANDROID_PACKAGE`, `KWIK_IOS_BUNDLE_ID`, and `KWIK_APP_SCHEME` per environment.
3. Verify `PRAGMA cipher_version` returns a non-empty string at runtime on the real device before enabling offline capture.
4. Confirm `allowBackup: false` keeps encrypted SQLCipher databases out of Android Auto Backup.
5. Run physical airplane-mode, brightness-restore, glare, low-end camera, and TalkBack/VoiceOver checks before any student pilot.
