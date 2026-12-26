/**
 * Safe professional link validator (Section A3, K21, K22).
 * - Uses `new URL()` strictly — never regex-trusts hostnames.
 * - Rejects misleading subdomains, user-info, custom ports, non-HTTPS, lookalikes,
 *   redirect parameters, and repository URLs in the personal GitHub profile field.
 * - Strips tracking query params (`utm_*`, `trk`, `ref`, `si`, etc.) and fragments.
 * - Preserves meaningful path case.
 * - Never crawls or fetches external links.
 */

export type ProfessionalLinkKind =
  | 'github'
  | 'linkedin'
  | 'portfolio'
  | 'leetcode'
  | 'codechef'
  | 'hackerrank'
  | 'behance'
  | 'projectDemo';

export interface LinkValidationResult {
  ok: boolean;
  kind: ProfessionalLinkKind;
  normalizedUrl: string;
  host: string;
  error: string | null;
  selfReported: true;
}

const TRACKING_PARAMS = new Set([
  'trk',
  'trkinfo',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'ref_src',
  'fbclid',
  'gclid',
  'mc_eid',
  'si',
]);

const REDIRECT_PARAM_NAMES = ['redirect', 'redirect_uri', 'url', 'next', 'dest', 'destination', 'goto', 'return'];

const RESERVED_GITHUB_PATHS = new Set([
  'settings',
  'login',
  'signup',
  'join',
  'features',
  'explore',
  'marketplace',
  'topics',
  'orgs',
  'organizations',
  'sponsors',
  'about',
  'pricing',
]);

const ALLOWED_EXACT_HOSTS: Partial<Record<ProfessionalLinkKind, readonly string[]>> = {
  github: ['github.com', 'www.github.com'],
  linkedin: ['linkedin.com', 'www.linkedin.com'],
  leetcode: ['leetcode.com', 'www.leetcode.com'],
  codechef: ['codechef.com', 'www.codechef.com'],
  hackerrank: ['hackerrank.com', 'www.hackerrank.com'],
  behance: ['behance.net', 'www.behance.net'],
};

function hasBlockedChars(input: string): boolean {
  return /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(input);
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':')) return true; // IPv6 literal
  return false;
}

export function stripTrackingParams(url: URL): { cleaned: URL; hadRedirectParam: boolean } {
  const cleaned = new URL(url.toString());
  let hadRedirectParam = false;
  for (const key of Array.from(cleaned.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (REDIRECT_PARAM_NAMES.includes(lower)) {
      const val = cleaned.searchParams.get(key) ?? '';
      if (/^https?:/i.test(val) || /^\/\//.test(val)) {
        hadRedirectParam = true;
      }
    }
    if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) {
      cleaned.searchParams.delete(key);
    }
  }
  cleaned.hash = '';
  return { cleaned, hadRedirectParam };
}

export function validateProfessionalLink(kind: ProfessionalLinkKind, rawInput: string): LinkValidationResult {
  const raw = rawInput.trim();
  if (!raw) {
    return { ok: true, kind, normalizedUrl: '', host: '', error: null, selfReported: true };
  }
  if (raw.length > 300 || hasBlockedChars(raw)) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: '',
      error: 'Link contains unsupported characters or is too long.',
      selfReported: true,
    };
  }

  // GitHub convenience: allow a plain username (separate from repositories!)
  let candidate = raw;
  if (kind === 'github' && !candidate.includes('://') && !candidate.includes('/')) {
    const handle = candidate.startsWith('@') ? candidate.slice(1) : candidate;
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(handle)) {
      return {
        ok: false,
        kind,
        normalizedUrl: '',
        host: '',
        error: 'Enter a valid GitHub username or an https://github.com/username profile link.',
        selfReported: true,
      };
    }
    candidate = `https://github.com/${handle}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: '',
      error: 'Enter a full https:// web address (for example https://github.com/yourname).',
      selfReported: true,
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: parsed.hostname,
      error: 'Only HTTPS links are accepted for safety.',
      selfReported: true,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: parsed.hostname,
      error: 'Links with embedded login details (user@host) are rejected.',
      selfReported: true,
    };
  }
  if (parsed.port) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: parsed.hostname,
      error: 'Custom port numbers are not allowed in profile links.',
      selfReported: true,
    };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (isPrivateOrLocalHost(hostLower)) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: hostLower,
      error: 'Local or IP-address links cannot be added to a public profile.',
      selfReported: true,
    };
  }

  const { cleaned, hadRedirectParam } = stripTrackingParams(parsed);
  if (hadRedirectParam) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: hostLower,
      error: 'Redirect links are rejected. Paste the direct destination profile URL.',
      selfReported: true,
    };
  }

  const expectedHosts = ALLOWED_EXACT_HOSTS[kind];
  if (expectedHosts && !expectedHosts.includes(hostLower)) {
    const label = kind === 'github' ? 'github.com' : kind === 'linkedin' ? 'linkedin.com' : expectedHosts[0];
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: hostLower,
      error: `Expected a direct ${label} profile URL — "${hostLower}" does not match.`,
      selfReported: true,
    };
  }

  const segments = cleaned.pathname.split('/').filter(Boolean);

  if (kind === 'github') {
    if (segments.length !== 1) {
      return {
        ok: false,
        kind,
        normalizedUrl: '',
        host: hostLower,
        error: 'Enter your personal GitHub profile URL (https://github.com/username). Put repositories under Projects.',
        selfReported: true,
      };
    }
    const handle = segments[0]!;
    if (RESERVED_GITHUB_PATHS.has(handle.toLowerCase()) || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(handle)) {
      return {
        ok: false,
        kind,
        normalizedUrl: '',
        host: hostLower,
        error: 'That GitHub path is not a valid personal username.',
        selfReported: true,
      };
    }
    return {
      ok: true,
      kind,
      normalizedUrl: `https://github.com/${handle}`, // preserves meaningful path case
      host: 'github.com',
      error: null,
      selfReported: true,
    };
  }

  if (kind === 'linkedin') {
    if (segments.length !== 2 || segments[0]!.toLowerCase() !== 'in' || !/^[A-Za-z0-9-_%]{2,120}$/.test(segments[1]!)) {
      return {
        ok: false,
        kind,
        normalizedUrl: '',
        host: hostLower,
        error: 'Use a personal LinkedIn profile link starting with https://www.linkedin.com/in/.',
        selfReported: true,
      };
    }
    return {
      ok: true,
      kind,
      normalizedUrl: `https://www.linkedin.com/in/${segments[1]}`,
      host: 'www.linkedin.com',
      error: null,
      selfReported: true,
    };
  }

  if (expectedHosts) {
    cleaned.search = '';
    const path = segments.length > 0 ? `/${segments.join('/')}` : '/';
    return {
      ok: true,
      kind,
      normalizedUrl: `https://${hostLower}${path}`,
      host: hostLower,
      error: null,
      selfReported: true,
    };
  }

  // Portfolio / project demo: must have a real dotted domain name
  if (!hostLower.includes('.') || hostLower.endsWith('.') || hostLower.startsWith('.')) {
    return {
      ok: false,
      kind,
      normalizedUrl: '',
      host: hostLower,
      error: 'Enter a valid public website domain.',
      selfReported: true,
    };
  }

  return {
    ok: true,
    kind,
    normalizedUrl: cleaned.toString().replace(/\/$/, ''),
    host: hostLower,
    error: null,
    selfReported: true,
  };
}
