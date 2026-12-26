import { FIELD_CATALOGUE, type DisclosableFieldId } from './fields.js';

/**
 * Exact 7-column compatible header order (Section 12), followed by optional
 * agreed extensions and minimal disclosed reconciliation columns.
 */
export const COMPAT_SEVEN_HEADERS = [
  'Timestamp',
  'Name',
  'Email',
  'Phone',
  'Roll No',
  'Branch',
  'Bio',
] as const;

export const EXTENDED_HEADERS = [
  'Year',
  'College',
  'Session',
  'Attendance Status',
  'Local Ref',
  'Revision',
] as const;

export const FULL_MANAGED_HEADERS = [...COMPAT_SEVEN_HEADERS, ...EXTENDED_HEADERS] as const;

export const V2_EXTRA_SCHEMA_FIELD_IDS: readonly DisclosableFieldId[] = [
  'certificate_name',
  'academic.department',
  'academic.programme',
  'academic.classLabel',
  'academic.section',
  'academic.year',
  'academic.semester',
  'academic.batch',
  'academic.labGroup',
  'professional.github',
  'professional.linkedin',
  'professional.portfolio',
] as const;

/**
 * Builds deterministic headers for either the compatibility 13-column schema or
 * an explicitly agreed extended event schema (B4). Adding a column never grants
 * consent to populate it!
 */
export function buildManagedHeaders(extraFields?: readonly DisclosableFieldId[]): string[] {
  const base: string[] = [...FULL_MANAGED_HEADERS];
  if (!extraFields || extraFields.length === 0) return base;
  for (const id of V2_EXTRA_SCHEMA_FIELD_IDS) {
    if (extraFields.includes(id)) {
      base.push(FIELD_CATALOGUE[id].sheetColumnHeader);
    }
  }
  return base;
}

export const HEADER_SCHEMA_VERSION = 2;

export interface SheetColumnProjectionInput {
  timestampIsoWithOffset: string;
  approvedValues: Partial<Record<DisclosableFieldId, string>>;
  approvedFields: readonly DisclosableFieldId[];
  sessionName: string;
  attendanceStatus: 'confirmed' | 'corrected' | 'provisional' | 'redacted' | 'cleared';
  localRowRef: string;
  revision: number;
  includeExtended?: boolean;
  extraSchemaFields?: readonly DisclosableFieldId[];
  /** Optional claimed arrival timestamp for delayed offline captures */
  claimedCapturedIsoWithOffset?: string;
}

/**
 * Projects a single attendance record into a deterministic positional array.
 * - Missing, unapproved, or cleared fields ALWAYS become explicit `""`.
 * - Never shifts columns left!
 * - Never substitutes account login email, roster email, or prior profile values.
 */
export function projectRowValues(input: SheetColumnProjectionInput): string[] {
  const allowed = new Set<DisclosableFieldId>(input.approvedFields);
  const pick = (id: DisclosableFieldId): string => {
    if (input.attendanceStatus === 'cleared' || input.attendanceStatus === 'redacted') {
      return '';
    }
    if (!allowed.has(id)) return '';
    const v = input.approvedValues[id];
    return typeof v === 'string' ? v : '';
  };

  const seven = [
    input.attendanceStatus === 'cleared' ? '' : input.timestampIsoWithOffset,
    pick('name'),
    pick('email'),
    pick('phone'),
    pick('roll_number'),
    pick('branch'),
    pick('bio'),
  ];

  if (input.includeExtended === false) {
    return seven;
  }

  const base = [
    ...seven,
    pick('year'),
    pick('college'),
    input.attendanceStatus === 'cleared' ? '' : input.sessionName,
    input.attendanceStatus,
    input.localRowRef,
    String(input.revision),
  ];

  if (!input.extraSchemaFields || input.extraSchemaFields.length === 0) {
    return base;
  }

  for (const id of V2_EXTRA_SCHEMA_FIELD_IDS) {
    if (input.extraSchemaFields.includes(id)) {
      base.push(pick(id));
    }
  }
  return base;
}

/**
 * Google Sheets omits trailing empty cells on readback. Normalise before comparing!
 */
export function normaliseReadbackRow(row: readonly (string | undefined | null)[], expectedLength: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < expectedLength; i += 1) {
    const val = row[i];
    out.push(val == null ? '' : String(val));
  }
  return out;
}

export function rowsEqual(a: readonly string[], b: readonly string[], expectedLength: number): boolean {
  const na = normaliseReadbackRow(a, expectedLength);
  const nb = normaliseReadbackRow(b, expectedLength);
  for (let i = 0; i < expectedLength; i += 1) {
    if (na[i] !== nb[i]) return false;
  }
  return true;
}

export type SheetSharingStatus = 'restricted' | 'public_warning' | 'unknown';

export interface SheetMetadata {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetTabId: number;
  sheetTabTitle: string;
  sharingStatus: SheetSharingStatus;
  accountEmail: string;
}

export interface SheetReadResult {
  headers: string[];
  rows: { rowIndex: number; values: string[] }[];
}

/**
 * Unified adapter boundary implemented by BOTH `GoogleSheetsAdapter` (real API)
 * and `LocalTestSinkAdapter` (isolated local dev/test sink with fault injection).
 */
export interface SheetAdapter {
  readonly mode: 'google_sheets' | 'local_test_sink';
  readonly isMock: boolean;

  inspectDestination(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId?: number;
    sheetTabTitle: string;
  }): Promise<SheetMetadata>;

  createSpreadsheet(params: {
    credentialRef: string;
    title: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<SheetMetadata>;

  readRange(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    startRow: number; // 1-indexed
    endRow: number;   // 1-indexed inclusive
    columnCount: number;
  }): Promise<string[][]>;

  readAllManaged(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    columnCount: number;
  }): Promise<SheetReadResult>;

  writeRowRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    rowIndex: number; // 1-indexed; row 1 is header
    values: readonly string[];
  }): Promise<{ updatedRange: string }>;

  ensureHeadersRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    sheetTabId: number;
    sheetTabTitle: string;
    headers: readonly string[];
  }): Promise<void>;

  createTabRaw(params: {
    credentialRef: string;
    spreadsheetId: string;
    tabTitle: string;
    headers: readonly string[];
  }): Promise<{ sheetTabId: number; sheetTabTitle: string }>;
}

export interface ReconciliationSummary {
  destinationKey: string;
  checkedAtIso: string;
  sharingStatus: SheetSharingStatus;
  headersValid: boolean;
  headerMismatchDetails: string[];
  expectedCount: number;
  matchedCount: number;
  missingRefs: string[];
  staleRefs: { localRowRef: string; expectedRevision: number; actualRevision: number | null; rowIndex: number }[];
  movedRefs: { localRowRef: string; expectedRow: number; actualRow: number }[];
  duplicatedRefs: { localRowRef: string; rows: number[] }[];
  foreignRows: { rowIndex: number; actualRef: string }[];
  clearedRefs: string[];
  publicRisk: boolean;
}
