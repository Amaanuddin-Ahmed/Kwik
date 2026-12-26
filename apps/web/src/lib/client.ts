import { initializeApp, getApps } from 'firebase/app';
import {
  applyActionCode,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
  type User,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { validatePublicClientEnv, type CommandResponse } from '@kwik/contracts';

const metaEnv = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

export const CLIENT_ENV = validatePublicClientEnv({
  env: metaEnv['VITE_KWIK_ENV'] ?? 'development',
  projectId: metaEnv['VITE_FIREBASE_PROJECT_ID'] ?? 'demo-kwik-local',
  apiBaseUrl: metaEnv['VITE_KWIK_API_BASE_URL'] ?? 'http://127.0.0.1:5005',
  useEmulators: metaEnv['VITE_FIREBASE_USE_EMULATORS'] ?? 'true',
  sheetAdapter: metaEnv['VITE_KWIK_SHEET_ADAPTER'] ?? 'local_test_sink',
});

export const API_BASE = (metaEnv['VITE_KWIK_API_BASE_URL'] ?? 'http://127.0.0.1:5005').replace(/\/$/, '');

if (!CLIENT_ENV.valid) throw new Error(CLIENT_ENV.errors.join(' '));
if (!CLIENT_ENV.projectId?.startsWith('demo-') && (!metaEnv['VITE_FIREBASE_API_KEY'] || !metaEnv['VITE_FIREBASE_AUTH_DOMAIN'])) {
  throw new Error('Configure the Firebase client for this environment.');
}
const firebaseConfig = {
  apiKey: metaEnv['VITE_FIREBASE_API_KEY'] ?? 'demo-api-key-local-only',
  authDomain: metaEnv['VITE_FIREBASE_AUTH_DOMAIN'] ?? 'demo-kwik-local.firebaseapp.com',
  projectId: CLIENT_ENV.projectId ?? 'demo-kwik-local',
};

const app = getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

let emulatorsBound = false;
if (!emulatorsBound && (metaEnv['VITE_FIREBASE_USE_EMULATORS'] ?? 'true') === 'true') {
  const authHost = metaEnv['VITE_FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';
  const fsHost = metaEnv['VITE_FIREBASE_FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';
  const [fsHostname, fsPort] = fsHost.split(':');
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  connectFirestoreEmulator(db, fsHostname || '127.0.0.1', Number(fsPort || 8080));
  emulatorsBound = true;
}

export function newOperationId(prefix = 'op'): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

async function getIdTokenOrThrow(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  return user.getIdToken();
}

let activeSessionId: string | null = null;
export function setActiveSessionId(id: string | null): void {
  activeSessionId = id;
}
export function getActiveSessionId(): string | null {
  return activeSessionId;
}

export async function apiGet<T = Record<string, unknown>>(
  path: string,
  options?: { public?: boolean }
): Promise<CommandResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (!options?.public) {
    headers['Authorization'] = `Bearer ${await getIdTokenOrThrow()}`;
    if (activeSessionId) headers['X-Kwik-Session-Id'] = activeSessionId;
  }
  const res = await fetch(`${API_BASE}${path}`, { method: 'GET', headers });
  const data = (await res.json()) as CommandResponse<T>;
  return data;
}

export async function apiCommand<T = Record<string, unknown>>(
  command: string,
  payload: Record<string, unknown>,
  options?: { operationId?: string; expectedRevision?: number; deviceId?: string }
): Promise<CommandResponse<T>> {
  const token = await getIdTokenOrThrow();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Kwik-Device-Id': options?.deviceId ?? 'kwik-web',
  };
  if (activeSessionId) headers['X-Kwik-Session-Id'] = activeSessionId;
  const res = await fetch(`${API_BASE}/v1/commands/${command}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      operationId: options?.operationId ?? newOperationId('web'),
      schemaVersion: 1,
      deviceId: options?.deviceId ?? 'kwik-web',
      expectedRevision: options?.expectedRevision,
      payload,
    }),
  });
  return (await res.json()) as CommandResponse<T>;
}

export async function apiDownloadCsv(eventId: string): Promise<{ ok: boolean; status: number; filename: string; text: string }> {
  const token = await getIdTokenOrThrow();
  const res = await fetch(`${API_BASE}/v1/events/${encodeURIComponent(eventId)}/export.csv`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(activeSessionId ? {'X-Kwik-Session-Id': activeSessionId} : {}) },
  });
  const text = await res.text();
  return {
    ok: res.ok,
    status: res.status,
    filename: `kwik-${eventId}.csv`,
    text,
  };
}

export async function apiDevPost(path: string, body: Record<string, unknown>): Promise<CommandResponse> {
  const token = await getIdTokenOrThrow();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as CommandResponse;
}

export {
  applyActionCode,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
  type User,
};
