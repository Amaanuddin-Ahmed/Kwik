import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  SheetAdapter,
  SheetMetadata,
  SheetReadResult,
  SheetSharingStatus,
} from '@kwik/contracts';
import { randomTokenBase64Url } from './crypto.js';

export class SheetAdapterError extends Error {
  readonly code:
    | 'TIMEOUT'
    | 'RATE_LIMITED'
    | 'REVOKED'
    | 'NOT_FOUND'
    | 'TAB_MISSING'
    | 'FORBIDDEN'
    | 'TRANSIENT';
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    code: SheetAdapterError['code'],
    message: string,
    retryable: boolean,
    retryAfterMs?: number
  ) {
    super(message);
    this.name = 'SheetAdapterError';
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface SinkTab {
  sheetTabId: number;
  sheetTabTitle: string;
  rows: Record<string, string[]>; // 1-indexed row number as string -> cell array
}

export interface SinkSpreadsheet {
  spreadsheetId: string;
  spreadsheetTitle: string;
  accountEmail: string;
  sharingStatus: SheetSharingStatus;
  revoked: boolean;
  tabs: SinkTab[];
}

export interface SinkFaultConfig {
  timeoutAfterWriteCount?: number;
  rateLimitCount?: number;
  transientErrorCount?: number;
}

interface SinkStoreShape {
  spreadsheets: Record<string, SinkSpreadsheet>;
  faults: Record<string, SinkFaultConfig>;
}

/**
 * Isolated local test sink implementing the exact `SheetAdapter` contract (Section 12).
 * - Strictly refuses instantiation when `KWIK_ENV === 'production'`.
 * - Simulates real Google Sheets trailing-empty omission on readback!
 * - Supports fault injection: timeout-after-successful-write, 429 rate limits,
 *   revoked OAuth grant, public sharing change, human row sort, header edits,
 *   foreign edits, and deleted rows.
 */
export class LocalTestSinkAdapter implements SheetAdapter {
  readonly mode = 'local_test_sink' as const;
  readonly isMock = true;

  private readonly persistPath: string | null;
  private state: SinkStoreShape;

  constructor(options: { env: string; persistDir?: string | null }) {
    if (options.env === 'production') {
      throw new Error('SECURITY BLOCK: LocalTestSinkAdapter cannot be instantiated in production.');
    }
    this.persistPath = options.persistDir ? join(options.persistDir, 'sinks.json') : null;
    this.state = { spreadsheets: {}, faults: {} };
    this.load();
  }

  private load(): void {
    if (!this.persistPath || !existsSync(this.persistPath)) return;
    try {
      const raw = readFileSync(this.persistPath, 'utf8');
      this.state = JSON.parse(raw) as SinkStoreShape;
    } catch {
      this.state = { spreadsheets: {}, faults: {} };
    }
  }

  private save(): void {
    if (!this.persistPath) return;
    const dir = dirname(this.persistPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  private getSheet(spreadsheetId: string): SinkSpreadsheet {
    const sheet = this.state.spreadsheets[spreadsheetId];
    if (!sheet) {
      throw new SheetAdapterError('NOT_FOUND', `Test spreadsheet ${spreadsheetId} not found.`, false);
    }
    if (sheet.revoked) {
      throw new SheetAdapterError('REVOKED', 'Google access was revoked for this club account.', false);
    }
    return sheet;
  }

  private getTab(sheet: SinkSpreadsheet, sheetTabId?: number, sheetTabTitle?: string): SinkTab {
    const byId = sheetTabId != null ? sheet.tabs.find((t) => t.sheetTabId === sheetTabId) : undefined;
    if (byId) return byId;
    const byTitle = sheetTabTitle ? sheet.tabs.find((t) => t.sheetTabTitle === sheetTabTitle) : undefined;
    if (byTitle) return byTitle;
    throw new SheetAdapterError('TAB_MISSING', `Managed tab "${sheetTabTitle ?? sheetTabId}" was not found.`, false);
  }

  private omitTrailingEmpty(values: readonly string[]): string[] {
    const copy = [...values];
    while (copy.length > 0 && copy[copy.length - 1] === '') {
      copy.pop();
    }
    return copy;
  }

  async inspectDestination(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId?: number;
    sheetTabTitle: string;
  }): Promise<SheetMetadata> {
    this.load();
    const sheet = this.getSheet(params.spreadsheetId);
    const tab = this.getTab(sheet, params.sheetTabId, params.sheetTabTitle);
    return {
      spreadsheetId: sheet.spreadsheetId,
      spreadsheetTitle: sheet.spreadsheetTitle,
      sheetTabId: tab.sheetTabId,
      sheetTabTitle: tab.sheetTabTitle,
      sharingStatus: sheet.sharingStatus,
      accountEmail: sheet.accountEmail,
    };
  }

  async createSpreadsheet(params: {
    credentialRef: string;
    title: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<SheetMetadata> {
    this.load();
    const spreadsheetId = `sink-${randomTokenBase64Url(8)}`;
    const sheetTabId = 1;
    const accountEmail = params.credentialRef.includes('@')
      ? params.credentialRef
      : 'club-treasurer@example.invalid';
    this.state.spreadsheets[spreadsheetId] = {
      spreadsheetId,
      spreadsheetTitle: params.title,
      accountEmail,
      sharingStatus: 'restricted',
      revoked: false,
      tabs: [
        {
          sheetTabId,
          sheetTabTitle: params.tabTitle,
          rows: { '1': [...params.headers] },
        },
      ],
    };
    this.save();
    return {
      spreadsheetId,
      spreadsheetTitle: params.title,
      sheetTabId,
      sheetTabTitle: params.tabTitle,
      sharingStatus: 'restricted',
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
    this.load();
    const sheet = this.getSheet(params.spreadsheetId);
    const tab = this.getTab(sheet, params.sheetTabId, params.sheetTabTitle);
    const out: string[][] = [];
    for (let r = params.startRow; r <= params.endRow; r += 1) {
      const stored = tab.rows[String(r)];
      out.push(stored ? this.omitTrailingEmpty(stored) : []);
    }
    return out;
  }

  async readAllManaged(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    columnCount: number;
  }): Promise<SheetReadResult> {
    this.load();
    const sheet = this.getSheet(params.spreadsheetId);
    const tab = this.getTab(sheet, params.sheetTabId, params.sheetTabTitle);
    const headers = [...(tab.rows['1'] ?? [])];
    const rowNumbers = Object.keys(tab.rows)
      .map((k) => Number(k))
      .filter((n) => n >= 2 && Number.isFinite(n))
      .sort((a, b) => a - b);
    const rows = rowNumbers.map((rowIndex) => ({
      rowIndex,
      values: this.omitTrailingEmpty(tab.rows[String(rowIndex)] ?? []),
    }));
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
    this.load();
    const faults = this.state.faults[params.spreadsheetId];
    if (faults?.rateLimitCount && faults.rateLimitCount > 0) {
      faults.rateLimitCount -= 1;
      this.save();
      throw new SheetAdapterError('RATE_LIMITED', 'Simulated Google Sheets HTTP 429 quota limit.', true, 1200);
    }
    if (faults?.transientErrorCount && faults.transientErrorCount > 0) {
      faults.transientErrorCount -= 1;
      this.save();
      throw new SheetAdapterError('TRANSIENT', 'Simulated temporary Google 503 error.', true, 800);
    }

    const sheet = this.getSheet(params.spreadsheetId);
    const tab = this.getTab(sheet, params.sheetTabId, params.sheetTabTitle);

    // Apply full write RAW (never formula-evaluated)
    tab.rows[String(params.rowIndex)] = params.values.map((v) => String(v));

    if (faults?.timeoutAfterWriteCount && faults.timeoutAfterWriteCount > 0) {
      faults.timeoutAfterWriteCount -= 1;
      this.save();
      // Crucial D01 fault: write DID succeed remotely, reply timed out!
      throw new SheetAdapterError('TIMEOUT', 'Simulated network timeout after remote write succeeded.', true, 300);
    }

    this.save();
    return {
      updatedRange: `'${tab.sheetTabTitle}'!A${params.rowIndex}:${columnLetter(params.values.length)}${params.rowIndex}`,
    };
  }

  async ensureHeadersRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    headers: readonly string[];
  }): Promise<void> {
    this.load();
    const sheet = this.getSheet(params.spreadsheetId);
    const tab = this.getTab(sheet, params.sheetTabId, params.sheetTabTitle);
    tab.rows['1'] = [...params.headers];
    this.save();
  }

  async createTabRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<{ sheetTabId: number; sheetTabTitle: string }> {
    this.load();
    const sheet = this.getSheet(params.spreadsheetId);
    const nextId = Math.max(0, ...sheet.tabs.map((t) => t.sheetTabId)) + 1;
    let finalTitle = params.tabTitle;
    let suffix = 2;
    while (sheet.tabs.some((t) => t.sheetTabTitle === finalTitle)) {
      finalTitle = `${params.tabTitle} (${suffix})`;
      suffix += 1;
    }
    sheet.tabs.push({
      sheetTabId: nextId,
      sheetTabTitle: finalTitle,
      rows: { '1': [...params.headers] },
    });
    this.save();
    return { sheetTabId: nextId, sheetTabTitle: finalTitle };
  }

  // --- Fault-injection & inspection helpers for tests and local demo ---

  setFaults(spreadsheetId: string, faults: SinkFaultConfig): void {
    this.load();
    this.state.faults[spreadsheetId] = { ...faults };
    this.save();
  }

  setRevoked(spreadsheetId: string, revoked: boolean): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    if (!s) return;
    s.revoked = revoked;
    this.save();
  }

  setSharingStatus(spreadsheetId: string, status: SheetSharingStatus): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    if (!s) return;
    s.sharingStatus = status;
    this.save();
  }

  setAccountEmail(spreadsheetId: string, email: string): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    if (!s) return;
    s.accountEmail = email;
    this.save();
  }

  /** Simulates a human sorting/moving rows in the spreadsheet (D03). */
  swapRows(spreadsheetId: string, sheetTabId: number, rowA: number, rowB: number): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    const t = s?.tabs.find((x) => x.sheetTabId === sheetTabId);
    if (!t) return;
    const tmp = t.rows[String(rowA)];
    if (t.rows[String(rowB)]) t.rows[String(rowA)] = t.rows[String(rowB)]!;
    else delete t.rows[String(rowA)];
    if (tmp) t.rows[String(rowB)] = tmp;
    else delete t.rows[String(rowB)];
    this.save();
  }

  /** Simulates a human replacing headers or swapping Branch/Bio (D09). */
  mutateHeaders(spreadsheetId: string, sheetTabId: number, newHeaders: string[]): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    const t = s?.tabs.find((x) => x.sheetTabId === sheetTabId);
    if (!t) return;
    t.rows['1'] = [...newHeaders];
    this.save();
  }

  /** Simulates a human deleting a row (clears row). */
  deleteRowContent(spreadsheetId: string, sheetTabId: number, rowIndex: number): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    const t = s?.tabs.find((x) => x.sheetTabId === sheetTabId);
    if (!t) return;
    delete t.rows[String(rowIndex)];
    this.save();
  }

  /** Simulates a human overwriting a reserved row with unrelated content. */
  writeForeignRow(spreadsheetId: string, sheetTabId: number, rowIndex: number, values: string[]): void {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    const t = s?.tabs.find((x) => x.sheetTabId === sheetTabId);
    if (!t) return;
    t.rows[String(rowIndex)] = [...values];
    this.save();
  }

  snapshotSpreadsheet(spreadsheetId: string): SinkSpreadsheet | null {
    this.load();
    const s = this.state.spreadsheets[spreadsheetId];
    return s ? structuredClone(s) : null;
  }

  listSpreadsheets(): SinkSpreadsheet[] {
    this.load();
    return Object.values(this.state.spreadsheets).map((s) => structuredClone(s));
  }
}

export function columnLetter(oneIndexedCount: number): string {
  let n = Math.max(1, oneIndexedCount);
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
