/**
 * Opaque QR presentation envelope: `kwik:v1:<mode>:<handle>`
 * - Never carries PII, emails, phone numbers, roll numbers, or URLs.
 * - Distinct from event discovery links (`/e/<eventCode>` or `kwik-event:<code>`).
 * - Distinct from volunteer invite tokens (`kwik-invite:<code>`).
 */
export const PRESENTATION_PREFIX = 'kwik:v1:';
export const MAX_QR_PAYLOAD_LENGTH = 160;
export const MIN_HANDLE_LENGTH = 22;
export const MAX_HANDLE_LENGTH = 96;

export type PresentationMode = 'general' | 'prepared' | 'offline' | 'practice';

const MODE_TO_CHAR: Record<PresentationMode, string> = {
  general: 'g',
  prepared: 'p',
  offline: 'o',
  practice: 'x',
};

const CHAR_TO_MODE: Record<string, PresentationMode> = {
  g: 'general',
  p: 'prepared',
  o: 'offline',
  x: 'practice',
};

const SAFE_HANDLE_REGEX = /^[A-Za-z0-9_-]+$/;

export interface ParsedPresentationEnvelope {
  ok: true;
  version: 'v1';
  mode: PresentationMode;
  handle: string;
  raw: string;
}

export interface InvalidPresentationEnvelope {
  ok: false;
  reason:
    | 'empty'
    | 'too_long'
    | 'url_rejected'
    | 'discovery_code'
    | 'invite_code'
    | 'unknown_format'
    | 'unsupported_version'
    | 'invalid_mode'
    | 'invalid_handle';
}

export function formatPresentationEnvelope(mode: PresentationMode, handle: string): string {
  if (!SAFE_HANDLE_REGEX.test(handle) || handle.length < MIN_HANDLE_LENGTH || handle.length > MAX_HANDLE_LENGTH) {
    throw new Error('Presentation handle must be a URL-safe random token between 22 and 96 characters.');
  }
  return `${PRESENTATION_PREFIX}${MODE_TO_CHAR[mode]}:${handle}`;
}

/**
 * Strictly validates a scanned string locally before sending anything to the API.
 * Rejects URLs, event discovery codes, volunteer invites, oversized strings,
 * and malformed encodings without ever navigating or rendering raw decoded text.
 */
export function parsePresentationEnvelope(
  input: string
): ParsedPresentationEnvelope | InvalidPresentationEnvelope {
  if (typeof input !== 'string') return { ok: false, reason: 'empty' };
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length > MAX_QR_PAYLOAD_LENGTH) return { ok: false, reason: 'too_long' };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) || /^mailto:|^tel:|^javascript:|^data:/i.test(trimmed)) {
    return { ok: false, reason: 'url_rejected' };
  }
  if (trimmed.startsWith('kwik-event:')) return { ok: false, reason: 'discovery_code' };
  if (trimmed.startsWith('kwik-invite:')) return { ok: false, reason: 'invite_code' };
  if (trimmed.startsWith('kwik:') && !trimmed.startsWith(PRESENTATION_PREFIX)) {
    return { ok: false, reason: 'unsupported_version' };
  }
  if (!trimmed.startsWith(PRESENTATION_PREFIX)) {
    return { ok: false, reason: 'unknown_format' };
  }

  const rest = trimmed.slice(PRESENTATION_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 2) return { ok: false, reason: 'unknown_format' };

  const modeChar = parts[0] ?? '';
  const handle = parts[1] ?? '';
  const mode = CHAR_TO_MODE[modeChar];
  if (!mode) return { ok: false, reason: 'invalid_mode' };
  if (handle.length < MIN_HANDLE_LENGTH || handle.length > MAX_HANDLE_LENGTH || !SAFE_HANDLE_REGEX.test(handle)) {
    return { ok: false, reason: 'invalid_handle' };
  }

  return {
    ok: true,
    version: 'v1',
    mode,
    handle,
    raw: trimmed,
  };
}

/**
 * Validates that a scanned string is a legitimate public event discovery code
 * (distinct from an attendance pass!).
 */
export function parseEventDiscoveryCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('kwik-event:')) {
    const code = trimmed.slice('kwik-event:'.length).trim().toUpperCase();
    return /^[A-Z0-9]{6,12}$/.test(code) ? code : null;
  }
  return /^[A-Z0-9]{6,12}$/.test(trimmed.toUpperCase()) ? trimmed.toUpperCase() : null;
}

/**
 * Validates a short 6-character volunteer invite code (unambiguous alphabet, no 0/O/1/I/L).
 */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function isValidShortInviteCode(raw: string): boolean {
  const code = raw.trim().toUpperCase();
  if (code.length !== 6) return false;
  for (const ch of code) {
    if (!INVITE_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/**
 * Formats an event-specific discovery QR payload — never an attendance token.
 */
export function formatEventDiscoveryPayload(eventCode: string): string {
  return `kwik-event:${eventCode.trim().toUpperCase()}`;
}
