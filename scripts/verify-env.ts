import { validateServerEnv, validatePublicClientEnv } from '@kwik/contracts';

const serverResult = validateServerEnv({
  KWIK_ENV: process.env['KWIK_ENV'] ?? 'development',
  FIREBASE_PROJECT_ID: process.env['FIREBASE_PROJECT_ID'] ?? 'demo-kwik-local',
  FIRESTORE_EMULATOR_HOST: process.env['FIRESTORE_EMULATOR_HOST'],
  FIREBASE_AUTH_EMULATOR_HOST: process.env['FIREBASE_AUTH_EMULATOR_HOST'],
  KWIK_SHEET_ADAPTER: process.env['KWIK_SHEET_ADAPTER'] ?? 'local_test_sink',
  KWIK_CREDENTIAL_KEY_B64: process.env['KWIK_CREDENTIAL_KEY_B64'],
  GOOGLE_OAUTH_CLIENT_ID: process.env['GOOGLE_OAUTH_CLIENT_ID'],
  GOOGLE_OAUTH_CLIENT_SECRET: process.env['GOOGLE_OAUTH_CLIENT_SECRET'],
  GOOGLE_OAUTH_REDIRECT_URI: process.env['GOOGLE_OAUTH_REDIRECT_URI'],
});

const clientResult = validatePublicClientEnv({
  env: process.env['VITE_KWIK_ENV'] ?? process.env['KWIK_ENV'] ?? 'development',
  projectId: process.env['VITE_FIREBASE_PROJECT_ID'] ?? process.env['FIREBASE_PROJECT_ID'] ?? 'demo-kwik-local',
  apiBaseUrl: process.env['VITE_KWIK_API_BASE_URL'] ?? 'http://127.0.0.1:5005',
  useEmulators: process.env['VITE_FIREBASE_USE_EMULATORS'] ?? 'true',
  sheetAdapter: process.env['VITE_KWIK_SHEET_ADAPTER'] ?? process.env['KWIK_SHEET_ADAPTER'] ?? 'local_test_sink',
});

console.log('kwik environment validation');
console.log('  server env :', serverResult.env, '| project:', serverResult.projectId, '| adapter:', serverResult.sheetAdapter);
console.log('  client env :', clientResult.env, '| project:', clientResult.projectId, '| non-prod:', clientResult.isNonProduction);

for (const w of [...serverResult.warnings, ...clientResult.warnings]) {
  console.log('  WARNING:', w);
}

const errors = [...serverResult.errors, ...clientResult.errors];
if (serverResult.projectId !== clientResult.projectId || serverResult.env !== clientResult.env) errors.push('Web and API must target the same environment and project.');
if (errors.length > 0) {
  console.error('  ERRORS:');
  for (const e of errors) console.error('   -', e);
  process.exit(1);
}

console.log('  STATUS: OK');
