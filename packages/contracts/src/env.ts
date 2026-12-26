export const KWIK_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type KwikEnv = (typeof KWIK_ENVS)[number];

export const SHEET_ADAPTER_MODES = ['local_test_sink', 'google_sheets'] as const;
export type SheetAdapterMode = (typeof SHEET_ADAPTER_MODES)[number];

export interface EnvValidationResult {
  valid: boolean;
  env: KwikEnv | null;
  projectId: string | null;
  sheetAdapter: SheetAdapterMode | null;
  isNonProduction: boolean;
  errors: string[];
  warnings: string[];
}

export interface RawEnvMap {
  [key: string]: string | undefined;
}

/**
 * Validates server or client environment configuration without ever printing
 * secret values. Prevents local_test_sink in production and prevents staging
 * binaries/servers from resolving production endpoints or demo defaults.
 */
export function validateServerEnv(raw: RawEnvMap): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const envRaw = (raw['KWIK_ENV'] ?? '').trim();
  const env = (KWIK_ENVS as readonly string[]).includes(envRaw) ? (envRaw as KwikEnv) : null;
  if (!env) {
    errors.push(`KWIK_ENV must be one of ${KWIK_ENVS.join(', ')}. Got "${envRaw || '(empty)'}".`);
  }

  const projectId = (raw['FIREBASE_PROJECT_ID'] ?? '').trim() || null;
  if (!projectId) {
    errors.push('FIREBASE_PROJECT_ID is required.');
  } else if (env === 'production' && projectId.startsWith('demo-')) {
    errors.push('Production environment must not use a demo-* FIREBASE_PROJECT_ID.');
  } else if (env === 'staging' && /(^|-)prod(uction)?($|-)/i.test(projectId)) {
    errors.push('Staging environment must not resolve a production Firebase project ID.');
  } else if ((env === 'development' || env === 'test') && !projectId.startsWith('demo-')) {
    warnings.push('Development/test environment is using a non-demo project ID. Verify isolation.');
  }

  const adapterRaw = (raw['KWIK_SHEET_ADAPTER'] ?? 'local_test_sink').trim();
  const sheetAdapter = (SHEET_ADAPTER_MODES as readonly string[]).includes(adapterRaw)
    ? (adapterRaw as SheetAdapterMode)
    : null;
  if (!sheetAdapter) {
    errors.push(`KWIK_SHEET_ADAPTER must be one of ${SHEET_ADAPTER_MODES.join(', ')}.`);
  }

  if (env === 'production' && sheetAdapter === 'local_test_sink') {
    errors.push('local_test_sink export adapter is strictly forbidden in production.');
  }

  if ((env === 'production' || env === 'staging') && (raw['FIRESTORE_EMULATOR_HOST'] || raw['FIREBASE_AUTH_EMULATOR_HOST'])) {
    errors.push('Emulator host variables are only for development or test.');
  }

  const credKey = (raw['KWIK_CREDENTIAL_KEY_B64'] ?? '').trim();
  if (env === 'staging' && projectId?.startsWith('demo-')) errors.push('Use a dedicated staging project.');
  if ((env === 'production' || env === 'staging' || sheetAdapter === 'google_sheets') && !/^[A-Za-z0-9+/]{43}=$/.test(credKey)) {
    errors.push('KWIK_CREDENTIAL_KEY_B64 must be configured with a strong 32-byte key encoded as base64.');
  } else if (!credKey && sheetAdapter === 'google_sheets') {
    errors.push('KWIK_CREDENTIAL_KEY_B64 is required when KWIK_SHEET_ADAPTER=google_sheets.');
  }

  if (sheetAdapter === 'google_sheets') {
    if (!(raw['GOOGLE_OAUTH_CLIENT_ID'] ?? '').trim()) {
      errors.push('GOOGLE_OAUTH_CLIENT_ID is required for google_sheets adapter.');
    }
    if (!(raw['GOOGLE_OAUTH_CLIENT_SECRET'] ?? '').trim()) {
      errors.push('GOOGLE_OAUTH_CLIENT_SECRET is required for google_sheets adapter.');
    }
    if (!(raw['GOOGLE_OAUTH_REDIRECT_URI'] ?? '').trim()) {
      errors.push('GOOGLE_OAUTH_REDIRECT_URI is required for google_sheets adapter.');
    }
  } else if (sheetAdapter === 'local_test_sink') {
    warnings.push('Using isolated local_test_sink adapter — real Google Sheets delivery is not active.');
  }

  return {
    valid: errors.length === 0,
    env,
    projectId,
    sheetAdapter,
    isNonProduction: env !== 'production',
    errors,
    warnings,
  };
}

export function validatePublicClientEnv(raw: {
  env?: string;
  projectId?: string;
  apiBaseUrl?: string;
  useEmulators?: string;
  sheetAdapter?: string;
}): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const envRaw = (raw.env ?? '').trim();
  const env = (KWIK_ENVS as readonly string[]).includes(envRaw) ? (envRaw as KwikEnv) : null;
  if (!env) {
    errors.push(`Client environment must be one of ${KWIK_ENVS.join(', ')}.`);
  }
  const projectId = (raw.projectId ?? '').trim() || null;
  if (!projectId) {
    errors.push('Client Firebase project ID is required.');
  } else if (env === 'production' && projectId.startsWith('demo-')) {
    errors.push('Production build cannot target a demo-* project.');
  } else if (env === 'staging' && /(^|-)prod(uction)?($|-)/i.test(projectId)) {
    errors.push('Staging build cannot target a production project.');
  }

  const sheetAdapter = (SHEET_ADAPTER_MODES as readonly string[]).includes(raw.sheetAdapter ?? '')
    ? (raw.sheetAdapter as SheetAdapterMode)
    : null;
  if (env === 'production' && sheetAdapter === 'local_test_sink') {
    errors.push('Production client must not advertise or use local_test_sink.');
  }

  const apiUrl = (raw.apiBaseUrl ?? '').trim();
  if (!apiUrl) {
    errors.push('API base URL is required.');
  } else if (env === 'production' && !apiUrl.startsWith('https://')) {
    errors.push('Production API base URL must use https://.');
  }

  if (env === 'staging' && (projectId?.startsWith('demo-') || !apiUrl.startsWith('https://'))) {
    errors.push('Staging needs a dedicated project and HTTPS API.');
  }
  if ((env === 'production' || env === 'staging') && raw.useEmulators !== 'false') {
    errors.push('Production client must not enable Firebase emulators.');
  }

  return {
    valid: errors.length === 0,
    env,
    projectId,
    sheetAdapter,
    isNonProduction: env !== 'production',
    errors,
    warnings,
  };
}
