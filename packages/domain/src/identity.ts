/**
 * Identity email & roll-number canonicalization helpers (Section A4, A5, K01–K04).
 * Note: actual keyed HMAC-SHA256 digests live server-side in `services/api` with
 * a versioned server secret — clients never compute or store claim digests.
 */

const HIDDEN_OR_CONTROL_REGEX = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

export interface EmailNormaliseResult {
  ok: boolean;
  display: string;
  canonical: string;
  error: string | null;
}

/**
 * Normalises an email conservatively without stripping Gmail dots or plus tags globally.
 * Trims outer spaces, lowercases local & domain consistently with Firebase Auth email matching.
 */
export function normaliseEmailForIdentity(raw: string): EmailNormaliseResult {
  const display = raw.trim();
  if (!display || HIDDEN_OR_CONTROL_REGEX.test(raw)) {
    return {
      ok: false,
      display,
      canonical: '',
      error: 'Enter a valid email address without hidden or control characters.',
    };
  }
  const atIndex = display.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === display.length - 1 || display.includes(' ')) {
    return {
      ok: false,
      display,
      canonical: '',
      error: 'Enter a valid email address.',
    };
  }
  const local = display.slice(0, atIndex);
  const domain = display.slice(atIndex + 1).toLowerCase();
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || display.length > 254) {
    return {
      ok: false,
      display,
      canonical: '',
      error: 'Enter a valid email address.',
    };
  }
  return {
    ok: true,
    display,
    canonical: `${local.toLowerCase()}@${domain}`,
    error: null,
  };
}

export interface RollCanonicalResult {
  ok: boolean;
  rawText: string;
  canonical: string;
  namespaceKey: string;
  error: string | null;
}

/**
 * Builds an institution-scoped canonical roll value (Section A4, K03, K04).
 * - Preserves leading zeros (e.g. `0042`, `0017/CS`) and meaningful separators (`/`, `-`).
 * - NEVER silently strips invisible characters — rejects with guidance instead!
 * - Namespace is `${institutionKey}:${rollSchemeKey}` — department, section, and year
 *   do NOT create separate claim namespaces.
 */
export function canonicaliseRollForNamespace(params: {
  institutionKey: string;
  rollSchemeKey?: string;
  rollNumber: string;
}): RollCanonicalResult {
  const rawText = params.rollNumber;
  if (HIDDEN_OR_CONTROL_REGEX.test(rawText)) {
    return {
      ok: false,
      rawText,
      canonical: '',
      namespaceKey: '',
      error:
        'Your roll number contains invisible or control characters (for example from a copy-paste). Delete and retype it plainly.',
    };
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      rawText,
      canonical: '',
      namespaceKey: '',
      error: 'Enter your roll number or choose "I don’t have one yet".',
    };
  }
  if (trimmed.length > 48) {
    return {
      ok: false,
      rawText,
      canonical: '',
      namespaceKey: '',
      error: 'Keep your roll number within 48 characters.',
    };
  }
  const inst = params.institutionKey.trim().toLowerCase();
  const scheme = (params.rollSchemeKey ?? `${inst}-inst-wide-v1`).trim().toLowerCase();
  if (!inst || inst === 'visitor') {
    return {
      ok: false,
      rawText,
      canonical: '',
      namespaceKey: '',
      error: 'Select a college before submitting a roll number for verification.',
    };
  }
  const canonical = trimmed.replace(/\s+/g, ' ').toUpperCase();
  return {
    ok: true,
    rawText: trimmed,
    canonical,
    namespaceKey: `${inst}:${scheme}:${canonical}`,
    error: null,
  };
}

export function maskEmailAddress(email: string | null | undefined): string {
  if (!email) return 'unknown';
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}${'•'.repeat(Math.max(2, local.length - prefix.length))}@${domain}`;
}

export function maskRollNumber(roll: string | null | undefined): string {
  if (!roll) return 'Not added';
  const t = roll.trim();
  if (t.length <= 4) return '•'.repeat(Math.max(2, t.length - 1)) + t.slice(-1);
  return `${'•'.repeat(t.length - 4)}${t.slice(-4)}`;
}
