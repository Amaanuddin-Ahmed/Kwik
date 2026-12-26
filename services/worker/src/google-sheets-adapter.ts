import type {
  SheetAdapter,
  SheetMetadata,
  SheetReadResult,
  SheetSharingStatus,
} from '@kwik/contracts';
import { columnLetter, SheetAdapterError } from './local-test-sink.js';

export interface GoogleTokenProvider {
  getAccessToken(credentialRef: string): Promise<{ accessToken: string; accountEmail: string }>;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Escapes Google Sheets A1 tab names safely (`'` doubled, wrapped in single quotes).
 */
export function escapeSheetTabName(tabTitle: string): string {
  return `'${tabTitle.replaceAll("'", "''")}'`;
}

/**
 * Builds the official Google server-side OAuth 2.0 authorisation URL with PKCE
 * and least-privilege `drive.file` scope (R12, R13).
 */
export function buildGoogleOAuthAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/drive.file');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.loginHint) url.searchParams.set('login_hint', params.loginHint);
  return url.toString();
}

export async function exchangeGoogleAuthCode(params: {
  config: GoogleOAuthConfig;
  code: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; refreshToken?: string; expiresIn: number; idToken?: string }> {
  const f = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    redirect_uri: params.config.redirectUri,
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.codeVerifier,
  });
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new SheetAdapterError('REVOKED', `Google OAuth token exchange failed (HTTP ${res.status}).`, false);
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    id_token?: string;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
    idToken: data.id_token,
  };
}

export async function refreshGoogleAccessToken(params: {
  config: GoogleOAuthConfig;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; expiresIn: number }> {
  const f = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (res.status === 400 || res.status === 401) {
    throw new SheetAdapterError('REVOKED', 'Google OAuth refresh token was revoked or expired.', false);
  }
  if (!res.ok) {
    throw new SheetAdapterError('TRANSIENT', `Google token refresh failed (HTTP ${res.status}).`, true, 2000);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  return { accessToken: data.access_token, expiresIn: data.expires_in };
}

/**
 * Production Google Sheets REST API v4 + Drive API v3 adapter (Section 12).
 * - Uses `valueInputOption=RAW` so roll numbers, phone prefixes, and `=` text
 *   are stored strictly as literal strings without formula evaluation [R14].
 * - Resolves tab names from verified `sheetTabId` so renamed tabs don't misroute writes.
 * - Inspects Drive permissions (`anyone` permission -> `public_warning`).
 */
export class GoogleSheetsAdapter implements SheetAdapter {
  readonly mode = 'google_sheets' as const;
  readonly isMock = false;

  private readonly tokens: GoogleTokenProvider;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { tokens: GoogleTokenProvider; fetchImpl?: typeof fetch }) {
    this.tokens = options.tokens;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async requestJson<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(init.headers ?? {}),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'network error';
      throw new SheetAdapterError('TIMEOUT', `Google API request failed: ${msg}`, true, 1500);
    }

    if (res.status === 401) {
      throw new SheetAdapterError('REVOKED', 'Google authorisation expired or was revoked.', false);
    }
    if (res.status === 403) {
      throw new SheetAdapterError('FORBIDDEN', 'Google denied access to this spreadsheet.', false);
    }
    if (res.status === 404) {
      throw new SheetAdapterError('NOT_FOUND', 'Google spreadsheet was not found.', false);
    }
    if (res.status === 429) {
      const retryHeader = res.headers.get('retry-after');
      const retryMs = retryHeader ? Math.max(1000, Number(retryHeader) * 1000) : 5000;
      throw new SheetAdapterError('RATE_LIMITED', 'Google Sheets API rate limit reached.', true, retryMs);
    }
    if (res.status >= 500) {
      throw new SheetAdapterError('TRANSIENT', `Google API returned HTTP ${res.status}.`, true, 2500);
    }
    if (!res.ok) {
      throw new SheetAdapterError('TRANSIENT', `Google API error HTTP ${res.status}.`, false);
    }
    return (await res.json()) as T;
  }

  private async checkSharingStatus(spreadsheetId: string, accessToken: string): Promise<SheetSharingStatus> {
    try {
      const perms = await this.requestJson<{ nextPageToken?: string; permissions?: { type?: string; role?: string }[] }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions?fields=nextPageToken,permissions(type,role)`,
        accessToken
      );
      const list = perms.permissions ?? [];
      if (!list.length || perms.nextPageToken || list.some(p=>!p.type)) return 'unknown';
      if (list.some((p) => p.type !== 'user')) {
        return 'public_warning';
      }
      return 'restricted';
    } catch {
      return 'unknown';
    }
  }

  async inspectDestination(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId?: number;
    sheetTabTitle: string;
  }): Promise<SheetMetadata> {
    const { accessToken, accountEmail } = await this.tokens.getAccessToken(params.credentialRef);
    const meta = await this.requestJson<{
      spreadsheetId: string;
      properties?: { title?: string };
      sheets?: { properties?: { sheetId?: number; title?: string } }[];
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)`,
      accessToken
    );
    const sheets = meta.sheets ?? [];
    const match =
      params.sheetTabId != null
        ? sheets.find((s) => s.properties?.sheetId === params.sheetTabId)
        : sheets.find((s) => s.properties?.title === params.sheetTabTitle);
    if (!match?.properties || match.properties.sheetId == null || !match.properties.title) {
      throw new SheetAdapterError('TAB_MISSING', `Tab "${params.sheetTabTitle}" not found in spreadsheet.`, false);
    }
    const sharingStatus = await this.checkSharingStatus(params.spreadsheetId, accessToken);
    return {
      spreadsheetId: meta.spreadsheetId,
      spreadsheetTitle: meta.properties?.title ?? 'Untitled spreadsheet',
      sheetTabId: match.properties.sheetId,
      sheetTabTitle: match.properties.title,
      sharingStatus,
      accountEmail,
    };
  }

  async createSpreadsheet(params: {
    credentialRef: string;
    title: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<SheetMetadata> {
    const { accessToken, accountEmail } = await this.tokens.getAccessToken(params.credentialRef);
    const created = await this.requestJson<{
      spreadsheetId: string;
      properties: { title: string };
      sheets: { properties: { sheetId: number; title: string } }[];
    }>('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
      method: 'POST',
      body: JSON.stringify({
        properties: { title: params.title },
        sheets: [{ properties: { title: params.tabTitle, gridProperties: { frozenRowCount: 1 } } }],
      }),
    });
    const first = created.sheets[0]?.properties;
    if (!first) {
      throw new SheetAdapterError('TRANSIENT', 'Google created spreadsheet without a sheet tab.', true);
    }
    await this.ensureHeadersRaw({
      credentialRef: params.credentialRef,
      spreadsheetId: created.spreadsheetId,
      sheetTabId: first.sheetId,
      sheetTabTitle: first.title,
      headers: params.headers,
    });
    const sharingStatus = await this.checkSharingStatus(created.spreadsheetId, accessToken);
    return {
      spreadsheetId: created.spreadsheetId,
      spreadsheetTitle: created.properties.title,
      sheetTabId: first.sheetId,
      sheetTabTitle: first.title,
      sharingStatus,
      accountEmail,
    };
  }

  async readRange(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    startRow: number;
    endRow: number;
    columnCount: number;
  }): Promise<string[][]> {
    const { accessToken } = await this.tokens.getAccessToken(params.credentialRef);
    const range = `${escapeSheetTabName(params.sheetTabTitle)}!A${params.startRow}:${columnLetter(params.columnCount)}${params.endRow}`;
    const res = await this.requestJson<{ values?: string[][] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const rows = res.values ?? [];
    const expectedCount = params.endRow - params.startRow + 1;
    while (rows.length < expectedCount) rows.push([]);
    return rows;
  }

  async readAllManaged(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    columnCount: number;
  }): Promise<SheetReadResult> {
    const { accessToken } = await this.tokens.getAccessToken(params.credentialRef);
    const range = `${escapeSheetTabName(params.sheetTabTitle)}!A1:${columnLetter(params.columnCount)}2000`;
    const res = await this.requestJson<{ values?: string[][] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const all = res.values ?? [];
    const headers = all[0] ?? [];
    const rows: { rowIndex: number; values: string[] }[] = [];
    for (let i = 1; i < all.length; i += 1) {
      rows.push({ rowIndex: i + 1, values: all[i] ?? [] });
    }
    return { headers, rows };
  }

  async writeRowRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    rowIndex: number;
    values: readonly string[];
  }): Promise<{ updatedRange: string }> {
    const { accessToken } = await this.tokens.getAccessToken(params.credentialRef);
    const range = `${escapeSheetTabName(params.sheetTabTitle)}!A${params.rowIndex}:${columnLetter(params.values.length)}${params.rowIndex}`;
    const res = await this.requestJson<{ updatedRange?: string }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          range,
          majorDimension: 'ROWS',
          values: [params.values.map((v) => String(v))],
        }),
      }
    );
    return { updatedRange: res.updatedRange ?? range };
  }

  async ensureHeadersRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    headers: readonly string[];
  }): Promise<void> {
    await this.writeRowRaw({
      credentialRef: params.credentialRef,
      spreadsheetId: params.spreadsheetId,
      sheetTabId: params.sheetTabId,
      sheetTabTitle: params.sheetTabTitle,
      rowIndex: 1,
      values: params.headers,
    });
  }

  async createTabRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<{ sheetTabId: number; sheetTabTitle: string }> {
    const { accessToken } = await this.tokens.getAccessToken(params.credentialRef);
    const res = await this.requestJson<{
      replies?: { addSheet?: { properties?: { sheetId?: number; title?: string } } }[];
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: { title: params.tabTitle, gridProperties: { frozenRowCount: 1 } },
              },
            },
          ],
        }),
      }
    );
    const props = res.replies?.[0]?.addSheet?.properties;
    if (!props || props.sheetId == null || !props.title) {
      throw new SheetAdapterError('TRANSIENT', 'Failed to create managed sheet tab.', true);
    }
    await this.ensureHeadersRaw({
      credentialRef: params.credentialRef,
      spreadsheetId: params.spreadsheetId,
      sheetTabId: props.sheetId,
      sheetTabTitle: props.title,
      headers: params.headers,
    });
    return { sheetTabId: props.sheetId, sheetTabTitle: props.title };
  }
}
