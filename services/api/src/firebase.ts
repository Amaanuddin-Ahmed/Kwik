import { initializeApp, getApps, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { validateServerEnv, type EnvValidationResult, type SheetAdapter } from '@kwik/contracts';
import { SystemClock, type Clock } from '@kwik/domain';
import { GoogleSheetsAdapter, LocalTestSinkAdapter, decryptSecret, refreshGoogleAccessToken } from '@kwik/worker';

export interface KwikServerContext {
  env: EnvValidationResult;
  app: App;
  auth: Auth;
  db: Firestore;
  clock: Clock;
  sheetAdapter: SheetAdapter;
  localSink: LocalTestSinkAdapter | null;
  credentialKeyB64: string;
  allowedOrigins: string[];
  oauthConfig: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    allowedReturnOrigins: string[];
  } | null;
  metrics: {
    requestsTotal: number;
    errorsTotal: number;
    rateLimitedTotal: number;
  };
}

let cachedDefaultApp: App | null = null;

export function createServerContext(options?: {
  rawEnv?: Record<string, string | undefined>;
  clock?: Clock;
  sheetAdapter?: SheetAdapter;
  localSink?: LocalTestSinkAdapter | null;
  appName?: string;
}): KwikServerContext {
  const raw = options?.rawEnv ?? process.env;
  const env = validateServerEnv(raw);
  if (!env.valid) {
    throw new Error(`Invalid kwik server configuration:\n- ${env.errors.join('\n- ')}`);
  }

  const projectId = env.projectId!;
  const appName = options?.appName ?? `kwik-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing ?? initializeApp({ projectId }, appName);
  if (!options?.appName) cachedDefaultApp = app;

  const auth = getAuth(app);
  const db = getFirestore(app);
  // Ignore undefined properties safely across optional fields
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // settings() throws if already called on this Firestore instance
  }

  const credentialKeyB64 = (raw['KWIK_CREDENTIAL_KEY_B64'] ?? '').trim();
  let localSink: LocalTestSinkAdapter | null = options?.localSink ?? null;
  let sheetAdapter: SheetAdapter;

  if (options?.sheetAdapter) {
    sheetAdapter = options.sheetAdapter;
  } else if (env.sheetAdapter === 'local_test_sink') {
    localSink =
      localSink ??
      new LocalTestSinkAdapter({
        env: env.env!,
        persistDir: raw['KWIK_LOCAL_SINK_DIR'] ?? '.local-sink-data',
      });
    sheetAdapter = localSink;
  } else {
    const clientId = (raw['GOOGLE_OAUTH_CLIENT_ID'] ?? '').trim();
    const clientSecret = (raw['GOOGLE_OAUTH_CLIENT_SECRET'] ?? '').trim();
    const redirectUri = (raw['GOOGLE_OAUTH_REDIRECT_URI'] ?? '').trim();
    const tokenCache = new Map<string, { accessToken: string; accountEmail: string; expiresAtMs: number }>();
    const inflightRefresh = new Map<string, Promise<{ accessToken: string; accountEmail: string }>>();

    sheetAdapter = new GoogleSheetsAdapter({
      tokens: {
        async getAccessToken(credentialRef: string) {
          const cached = tokenCache.get(credentialRef);
          if (cached && cached.expiresAtMs > Date.now() + 60_000) {
            return { accessToken: cached.accessToken, accountEmail: cached.accountEmail };
          }
          // Single coordinated refresh path per credentialRef (Section 12)
          const pending = inflightRefresh.get(credentialRef);
          if (pending) return pending;
          const p = (async () => {
            const snap = await db.collection('providerCredentials').doc(credentialRef).get();
            if (!snap.exists) throw new Error('Provider credential not found.');
            const data = snap.data() as {
              encryptedRefreshToken: string;
              accountEmail: string;
            };
            const refreshToken = decryptSecret(data.encryptedRefreshToken, credentialKeyB64);
            const refreshed = await refreshGoogleAccessToken({
              config: { clientId, clientSecret, redirectUri },
              refreshToken,
            });
            const entry = {
              accessToken: refreshed.accessToken,
              accountEmail: data.accountEmail,
              expiresAtMs: Date.now() + refreshed.expiresIn * 1000,
            };
            tokenCache.set(credentialRef, entry);
            return { accessToken: entry.accessToken, accountEmail: entry.accountEmail };
          })().finally(() => {
            inflightRefresh.delete(credentialRef);
          });
          inflightRefresh.set(credentialRef, p);
          return p;
        },
      },
    });
  }

  const allowedOrigins = (raw['KWIK_ALLOWED_ORIGINS'] ?? 'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8081,http://localhost:8081')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const oauthConfig =
    (raw['GOOGLE_OAUTH_CLIENT_ID'] ?? '').trim() &&
    (raw['GOOGLE_OAUTH_CLIENT_SECRET'] ?? '').trim() &&
    (raw['GOOGLE_OAUTH_REDIRECT_URI'] ?? '').trim()
      ? {
          clientId: raw['GOOGLE_OAUTH_CLIENT_ID']!.trim(),
          clientSecret: raw['GOOGLE_OAUTH_CLIENT_SECRET']!.trim(),
          redirectUri: raw['GOOGLE_OAUTH_REDIRECT_URI']!.trim(),
          allowedReturnOrigins: (raw['GOOGLE_OAUTH_ALLOWED_RETURN_ORIGINS'] ?? allowedOrigins.join(','))
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }
      : null;

  return {
    env,
    app,
    auth,
    db,
    clock: options?.clock ?? SystemClock,
    sheetAdapter,
    localSink,
    credentialKeyB64,
    allowedOrigins,
    oauthConfig,
    metrics: { requestsTotal: 0, errorsTotal: 0, rateLimitedTotal: 0 },
  };
}

export function getCachedDefaultApp(): App | null {
  return cachedDefaultApp;
}
