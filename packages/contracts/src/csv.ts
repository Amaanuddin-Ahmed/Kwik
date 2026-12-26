/**
 * Safe CSV parsing & OWASP formula-injection defense [R15].
 * - Parser preserves leading zeros, UTF-8 (including Telugu/Devanagari), quoted commas & newlines.
 * - Parser enforces explicit byte & row limits and never evaluates formulas.
 * - Writer prefixes formula-leading payloads (including after whitespace/control chars)
 *   so Excel/Sheets/Calc do not execute them, and documents the prefix rule.
 */

export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_ROWS = 2000;

const FORMULA_LEAD_CHARS = new Set(['=', '+', '-', '@', '\t', '\r', '\n']);

/**
 * Detects whether a cell value could be interpreted as a spreadsheet formula,
 * including values with leading whitespace or control characters.
 */
export function isFormulaRisk(value: string): boolean {
  if (!value) return false;
  const first = value[0] ?? '';
  if (FORMULA_LEAD_CHARS.has(first)) return true;
  // Check after stripping leading ASCII whitespace or C0 control chars
  const trimmedLeading = value.replace(/^[\u0000-\u0020\u00A0]+/, '');
  if (!trimmedLeading) return false;
  const afterTrim = trimmedLeading[0] ?? '';
  return afterTrim === '=' || afterTrim === '+' || afterTrim === '-' || afterTrim === '@';
}

export interface SanitizedCsvCell {
  text: string;
  neutralized: boolean;
}

/**
 * Neutralizes spreadsheet formula triggers while preserving text readability.
 * Note: For Google Sheets API writes, use RAW ValueInputOption so original
 * values stay untouched without needing an apostrophe prefix!
 * For CSV downloads, prefixing with `'` mitigates formula execution in Excel,
 * LibreOffice Calc, and Sheets import — though consumers can still opt to strip
 * a leading apostrophe, so this transformation is documented clearly in DATA-MAP.md.
 */
export function sanitizeCsvCell(raw: string | null | undefined): SanitizedCsvCell {
  const value = raw == null ? '' : String(raw);
  if (!value) return { text: '', neutralized: false };
  const neutralized = isFormulaRisk(value);
  const safe = neutralized ? `'${value}` : value;
  const needsQuotes = /[",\r\n]/.test(safe);
  if (needsQuotes) {
    return {
      text: `"${safe.replaceAll('"', '""')}"`,
      neutralized,
    };
  }
  return { text: safe, neutralized };
}

export interface CsvBuildResult {
  csv: string;
  neutralizedCount: number;
  rowCount: number;
}

export function buildSafeCsv(headers: readonly string[], rows: readonly (readonly (string | null | undefined)[])[]): CsvBuildResult {
  let neutralizedCount = 0;
  const lines: string[] = [];

  const headerLine = headers
    .map((h) => {
      const cell = sanitizeCsvCell(h);
      if (cell.neutralized) neutralizedCount += 1;
      return cell.text;
    })
    .join(',');
  lines.push(headerLine);

  for (const row of rows) {
    const line = headers
      .map((_, idx) => {
        const cell = sanitizeCsvCell(row[idx] ?? '');
        if (cell.neutralized) neutralizedCount += 1;
        return cell.text;
      })
      .join(',');
    lines.push(line);
  }

  return {
    csv: '\uFEFF' + lines.join('\r\n') + '\r\n', // UTF-8 BOM helps Excel open Telugu/Devanagari cleanly
    neutralizedCount,
    rowCount: rows.length,
  };
}

export interface ParsedCsvResult {
  headers: string[];
  rows: string[][];
  rejectedReasons: string[];
}

/**
 * RFC-4180 CSV parser preserving leading zeros, quoted commas, and multiline cells.
 */
export function parseSafeCsv(content: string, maxRows: number = MAX_CSV_ROWS, maxBytes: number = MAX_CSV_BYTES): ParsedCsvResult {
  const rejectedReasons: string[] = [];
  const byteLen = new TextEncoder().encode(content).byteLength;
  if (byteLen > maxBytes) {
    return {
      headers: [],
      rows: [],
      rejectedReasons: [`CSV file exceeds ${Math.round(maxBytes / 1024)} KB limit.`],
    };
  }

  // Strip UTF-8 BOM if present
  const input = content.startsWith('\uFEFF') ? content.slice(1) : content;
  if (!input.trim()) {
    return { headers: [], rows: [], rejectedReasons: ['CSV file is empty.'] };
  }

  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        rejectedReasons.push(`Malformed quote in CSV row ${records.length + 1}.`);
        return { headers: [], rows: [], rejectedReasons };
      }
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      field = '';
      records.push(row);
      row = [];
      if (next === '\n') i += 1;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    rejectedReasons.push('Unclosed quoted field in CSV.');
    return { headers: [], rows: [], rejectedReasons };
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  // Drop trailing blank lines
  const nonEmpty = records.filter((r) => !(r.length === 1 && (r[0] ?? '').trim() === ''));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [], rejectedReasons: ['CSV contains no usable rows.'] };
  }

  const headers = (nonEmpty[0] ?? []).map((h) => h.trim());
  const dataRows = nonEmpty.slice(1);
  if (dataRows.length > maxRows) {
    rejectedReasons.push(`CSV has ${dataRows.length} rows, exceeding the limit of ${maxRows}.`);
    return { headers, rows: [], rejectedReasons };
  }

  return {
    headers,
    rows: dataRows,
    rejectedReasons,
  };
}
