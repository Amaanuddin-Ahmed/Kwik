export interface Clock {
  nowMs(): number;
}

export const SystemClock: Clock = {
  nowMs: () => Date.now(),
};

export class FakeClock implements Clock {
  private currentMs: number;
  constructor(initialMs: number) {
    this.currentMs = initialMs;
  }
  nowMs(): number {
    return this.currentMs;
  }
  advanceMs(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
  setMs(nextMs: number): void {
    this.currentMs = nextMs;
  }
}

/**
 * Formats an instant as e.g. `29 Dec 2026, 10:15 am IST` with explicit timezone.
 */
export function formatEventTime(instantMs: number, timeZone: string = 'Asia/Kolkata'): string {
  try {
    const dtf = new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone,
      timeZoneName: 'short',
    });
    return dtf.format(new Date(instantMs));
  } catch {
    return new Date(instantMs).toISOString();
  }
}

/**
 * Formats ISO-8601 string with local numeric offset, e.g. `2026-12-29T10:15:00+05:30`.
 * Required for unambiguous spreadsheet export timestamps (Section 12).
 */
export function formatIsoWithOffset(instantMs: number, timeZone: string = 'Asia/Kolkata'): string {
  const date = new Date(instantMs);
  if (timeZone === 'Asia/Kolkata') {
    const shifted = new Date(instantMs + 330 * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}+05:30`;
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const offsetRaw = get('timeZoneName').replace('GMT', '') || '+00:00';
    const offset = offsetRaw === '' || offsetRaw === 'Z' ? '+00:00' : offsetRaw;
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`;
  } catch {
    return date.toISOString();
  }
}

/**
 * Half-open window `[startMs, endMs)`: start included, end excluded (Section 10).
 */
export function isWithinHalfOpenWindow(nowMs: number, startMs: number, endMs: number): boolean {
  return nowMs >= startMs && nowMs < endMs;
}

export const MAX_CLOCK_DRIFT_MS = 5 * 60_000; // 5 minutes threshold

export interface ClockAssessment {
  uncertain: boolean;
  driftMs: number;
  reason: 'ok' | 'large_offset' | 'device_restarted' | 'no_sample';
}

export function assessClockDrift(params: {
  lastServerSampleMs: number | null;
  lastDeviceWallMs: number | null;
  currentDeviceWallMs: number;
  lastMonotonicSeq: number | null;
  currentMonotonicSeq: number | null;
}): ClockAssessment {
  if (params.lastServerSampleMs == null || params.lastDeviceWallMs == null) {
    return { uncertain: true, driftMs: 0, reason: 'no_sample' };
  }
  if (
    params.lastMonotonicSeq != null &&
    params.currentMonotonicSeq != null &&
    params.currentMonotonicSeq < params.lastMonotonicSeq
  ) {
    return {
      uncertain: true,
      driftMs: params.currentDeviceWallMs - params.lastDeviceWallMs,
      reason: 'device_restarted',
    };
  }
  const offsetAtSample = params.lastDeviceWallMs - params.lastServerSampleMs;
  if (Math.abs(offsetAtSample) > MAX_CLOCK_DRIFT_MS) {
    return { uncertain: true, driftMs: offsetAtSample, reason: 'large_offset' };
  }
  if (params.currentDeviceWallMs < params.lastDeviceWallMs - 30_000) {
    return {
      uncertain: true,
      driftMs: params.currentDeviceWallMs - params.lastDeviceWallMs,
      reason: 'large_offset',
    };
  }
  return { uncertain: false, driftMs: offsetAtSample, reason: 'ok' };
}

export function computeHumanDateRange(startMs: number, endMs: number, timeZone: string): string {
  const start = formatEventTime(startMs, timeZone);
  const end = formatEventTime(endMs, timeZone);
  return `${start} to ${end}`;
}
