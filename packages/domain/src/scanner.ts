import { parsePresentationEnvelope, type ParsedPresentationEnvelope } from '@kwik/contracts';

/**
 * Distinguishes camera-frame debounce from server deduplication (B08, E02).
 * - Holds the last scanned code until explicitly removed or rearmed.
 * - Rejects multiple simultaneous codes in a busy frame without creating requests.
 */
export interface FrameEvaluationResult {
  action: 'ignore' | 'multi_code_warning' | 'reject_invalid' | 'accept';
  envelope?: ParsedPresentationEnvelope;
  reason?: string;
}

export class ScannerDebounceController {
  private locked = false;
  private lastCode: string | null = null;
  private lastCodeClearedAtMs: number | null = null;
  private requireRemoval = false;

  evaluateFrame(decodedCodes: readonly string[], nowMs: number, rearmGapMs: number = 900): FrameEvaluationResult {
    if (decodedCodes.length === 0) {
      if (this.requireRemoval && this.lastCodeClearedAtMs == null) {
        this.lastCodeClearedAtMs = nowMs;
      }
      return { action: 'ignore' };
    }

    if (this.locked) {
      return { action: 'ignore' };
    }

    // Deduplicate identical strings read in the same frame buffer
    const unique = Array.from(new Set(decodedCodes.map((c) => c.trim()).filter(Boolean)));
    if (unique.length > 1) {
      return {
        action: 'multi_code_warning',
        reason: 'Multiple codes detected. Centre one kwik pass in the frame.',
      };
    }

    const raw = unique[0] ?? '';
    if (this.requireRemoval) {
      if (raw === this.lastCode && (this.lastCodeClearedAtMs == null || nowMs - this.lastCodeClearedAtMs < rearmGapMs)) {
        return { action: 'ignore' };
      }
      this.requireRemoval = false;
      this.lastCodeClearedAtMs = null;
    }

    const parsed = parsePresentationEnvelope(raw);
    if (!parsed.ok) {
      this.locked = true;
      this.lastCode = raw;
      return {
        action: 'reject_invalid',
        reason:
          parsed.reason === 'discovery_code'
            ? 'This is an event link code, not a student pass.'
            : parsed.reason === 'invite_code'
              ? 'This is a volunteer invite code, not a student pass.'
              : parsed.reason === 'url_rejected'
                ? 'External links are never opened by the scanner.'
                : 'This code cannot be used here.',
      };
    }

    this.locked = true;
    this.lastCode = raw;
    return { action: 'accept', envelope: parsed };
  }

  /**
   * Called after volunteer taps "Scan next" or after a confirmed low-risk success auto-rearms.
   */
  rearm(requireRemovalOfLastCode: boolean = true): void {
    this.locked = false;
    this.requireRemoval = requireRemovalOfLastCode;
    this.lastCodeClearedAtMs = null;
  }

  reset(): void {
    this.locked = false;
    this.lastCode = null;
    this.lastCodeClearedAtMs = null;
    this.requireRemoval = false;
  }

  isLocked(): boolean {
    return this.locked;
  }
}

export interface ConnectivityProbeResult {
  reachable: boolean;
  classification: 'online' | 'captive_portal' | 'timeout' | 'backend_error' | 'offline';
  latencyMs: number;
  serverTimeMs: number | null;
}

/**
 * Probes the actual kwik backend health endpoint rather than trusting Wi-Fi status (C01, C02).
 * Detects captive portals (HTML/redirect mismatch), timeouts, and offline state without sending credentials.
 */
export async function probeBackendConnectivity(
  apiBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = 3500
): Promise<ConnectivityProbeResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/$/, '')}/health`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (res.status >= 300 && res.status < 400) {
      return { reachable: false, classification: 'captive_portal', latencyMs, serverTimeMs: null };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return { reachable: false, classification: 'captive_portal', latencyMs, serverTimeMs: null };
    }
    if (!res.ok) {
      return { reachable: false, classification: 'backend_error', latencyMs, serverTimeMs: null };
    }
    const body = (await res.json()) as { service?: string; serverTimeMs?: number };
    if (body?.service !== 'kwik-api') {
      return { reachable: false, classification: 'captive_portal', latencyMs, serverTimeMs: null };
    }
    return {
      reachable: true,
      classification: 'online',
      latencyMs,
      serverTimeMs: typeof body.serverTimeMs === 'number' ? body.serverTimeMs : null,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const name = err instanceof Error ? err.name : '';
    return {
      reachable: false,
      classification: name === 'AbortError' ? 'timeout' : 'offline',
      latencyMs,
      serverTimeMs: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
