import { initializeApp, getApps } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { validatePublicClientEnv } from '@kwik/contracts';

const envCheck = validatePublicClientEnv({
  env: process.env.EXPO_PUBLIC_KWIK_ENV ?? 'development',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? 'demo-kwik-local',
  apiBaseUrl: process.env.EXPO_PUBLIC_KWIK_API_BASE_URL ?? 'http://127.0.0.1:5005',
  useEmulators: process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS ?? 'true',
  sheetAdapter: process.env.EXPO_PUBLIC_KWIK_SHEET_ADAPTER ?? 'local_test_sink',
});

if (!envCheck.valid) {
  throw new Error(`Invalid kwik mobile config: ${envCheck.errors.join(' ')}`);
}

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? 'demo-api-key-local-only',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'demo-kwik-local.firebaseapp.com',
  projectId: envCheck.projectId!,
};

if (!envCheck.projectId?.startsWith('demo-') && (!process.env.EXPO_PUBLIC_FIREBASE_API_KEY || !process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN)) throw new Error('Configure the Firebase client first.');
const app = getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

let emulatorsConnected = false;
if (!emulatorsConnected && (process.env.EXPO_PUBLIC_FIREBASE_USE_EMULATORS ?? 'true') === 'true') {
  const authHost = process.env.EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
  const fsHost = process.env.EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const [fsHostname, fsPortStr] = fsHost.split(':');
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  connectFirestoreEmulator(db, fsHostname || '127.0.0.1', Number(fsPortStr || 8080));
  emulatorsConnected = true;
}

export const KWIK_API_BASE = (process.env.EXPO_PUBLIC_KWIK_API_BASE_URL ?? 'http://127.0.0.1:5005').replace(/\/$/, '');
export const KWIK_IS_NON_PROD = envCheck.isNonProduction;
