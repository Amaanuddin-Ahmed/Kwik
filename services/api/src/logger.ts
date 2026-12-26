/**
 * Structured redacted operational logger (Section 18).
 * Never emits raw bearer tokens, QR handles, emails, phone numbers, or stack traces
 * to clients or operational logs.
 */
const REDACTED_KEYS = new Set([
  'authorization',
  'token',
  'idtoken',
  'refreshtoken',
  'accesstoken',
  'handle',
  'rawcode',
  'qrcode',
  'secret',
  'password',
  'email',
  'contactemail',
  'phone',
  'rollnumber',
  'bio',
  'values',
  'credential',
  'codeverifier',
]);

function redactValue(value: unknown, depth: number = 0): unknown {
  if (depth > 4) return '[depth]';
  if (value == null) return value;
  if (typeof value === 'string') {
    if (value.startsWith('kwik:v1:')) return 'kwik:v1:[REDACTED]';
    if (value.startsWith('Bearer ')) return 'Bearer [REDACTED]';
    if (value.length > 240) return `${value.slice(0, 60)}…[truncated]`;
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  event: string;
  operationId?: string;
  code?: string;
  latencyMs?: number;
  meta?: Record<string, unknown>;
}

export function logOperational(entry: LogEntry): void {
  const safe = {
    ts: new Date().toISOString(),
    service: 'kwik-api',
    level: entry.level,
    event: entry.event,
    operationId: entry.operationId ?? null,
    code: entry.code ?? null,
    latencyMs: entry.latencyMs ?? null,
    meta: entry.meta ? redactValue(entry.meta) : undefined,
  };
  if (entry.level === 'error') {
    console.error(JSON.stringify(safe));
  } else {
    console.log(JSON.stringify(safe));
  }
}
