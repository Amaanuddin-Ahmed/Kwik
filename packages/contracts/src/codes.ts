/**
 * Unified command, scanner, offline, and export outcome codes shared across
 * mobile, web, API, worker, and automated tests.
 */
export const OUTCOME_CODES = {
  // Successes
  OK: 'OK',
  CHECKED_IN: 'CHECKED_IN',
  CHECKED_IN_PROVISIONAL: 'CHECKED_IN_PROVISIONAL',
  RE_ENTERED: 'RE_ENTERED',
  EXITED: 'EXITED',
  WAIT_FOR_APPROVAL: 'WAIT_FOR_APPROVAL',
  SAVED_OFFLINE: 'SAVED_OFFLINE',
  ALREADY_CHECKED_IN: 'ALREADY_CHECKED_IN',
  ALREADY_EXITED: 'ALREADY_EXITED',
  REQUEST_PENDING: 'REQUEST_PENDING',
  DECLINED: 'DECLINED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
  ASSISTED_RECORDED: 'ASSISTED_RECORDED',

  // Recoverable / policy blocks
  NEEDS_ATTENDEE_ACTION: 'NEEDS_ATTENDEE_ACTION',
  NEEDS_REVIEW: 'NEEDS_REVIEW',
  POLICY_CHANGED: 'POLICY_CHANGED',
  PROFILE_STALE: 'PROFILE_STALE',
  REQUIRED_FIELD_MISSING: 'REQUIRED_FIELD_MISSING',
  SESSION_FULL: 'SESSION_FULL',
  WAITLISTED: 'WAITLISTED',
  SCHEDULE_CONFLICT: 'SCHEDULE_CONFLICT',
  WRONG_SESSION: 'WRONG_SESSION',
  WRONG_GATE: 'WRONG_GATE',
  SESSION_CANCELLED: 'SESSION_CANCELLED',
  OUTSIDE_ENTRY_WINDOW: 'OUTSIDE_ENTRY_WINDOW',
  SETTLEMENT_EXPIRED: 'SETTLEMENT_EXPIRED',
  EXIT_WITHOUT_ENTRY: 'EXIT_WITHOUT_ENTRY',
  REENTRY_NOT_ALLOWED: 'REENTRY_NOT_ALLOWED',
  REGISTRATION_REQUIRED: 'REGISTRATION_REQUIRED',
  DUPLICATE_REGISTRATION: 'DUPLICATE_REGISTRATION',
  CLOCK_UNCERTAIN: 'CLOCK_UNCERTAIN',
  SCANNING_PAUSED: 'SCANNING_PAUSED',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN',
  COOLDOWN_ACTIVE: 'COOLDOWN_ACTIVE',

  // Security / invalid / conflict
  INVALID_CODE: 'INVALID_CODE',
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_POLICY: 'INVALID_POLICY',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  RECENT_AUTH_REQUIRED: 'RECENT_AUTH_REQUIRED',
  FORBIDDEN: 'FORBIDDEN',
  SHIFT_REVOKED: 'SHIFT_REVOKED',
  INVITE_INVALID: 'INVITE_INVALID',
  INVITE_ALREADY_USED: 'INVITE_ALREADY_USED',
  RATE_LIMITED: 'RATE_LIMITED',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  OPERATION_CONFLICT: 'OPERATION_CONFLICT',
  UNREQUESTED_FIELD: 'UNREQUESTED_FIELD',
  UNSAFE_ENV: 'UNSAFE_ENV',

  // v2 MGIT edition: identity, verification, directory, links, handover, waitlist
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  EMAIL_CLAIM_CONFLICT: 'EMAIL_CLAIM_CONFLICT',
  ROLL_CLAIM_CONFLICT: 'ROLL_CLAIM_CONFLICT',
  ACADEMIC_CLAIM_REQUIRED: 'ACADEMIC_CLAIM_REQUIRED',
  INVALID_LINK: 'INVALID_LINK',
  ACCOUNT_RESTRICTED: 'ACCOUNT_RESTRICTED',
  ACCOUNT_DELETION_BLOCKED: 'ACCOUNT_DELETION_BLOCKED',
  LAST_OWNER_REQUIRED: 'LAST_OWNER_REQUIRED',
  OFFER_EXPIRED: 'OFFER_EXPIRED',
  ALREADY_APPLIED: 'ALREADY_APPLIED',
  OFFICER_TERM_EXPIRED: 'OFFICER_TERM_EXPIRED',

  // Export / provider
  EXPORT_DELIVERED: 'EXPORT_DELIVERED',
  EXPORT_PAUSED: 'EXPORT_PAUSED',
  RECONNECT_NEEDED: 'RECONNECT_NEEDED',
  PUBLIC_SHARING_BLOCKED: 'PUBLIC_SHARING_BLOCKED',
  HEADER_MISMATCH: 'HEADER_MISMATCH',
  ROW_CONFLICT: 'ROW_CONFLICT',
  ROW_MOVED: 'ROW_MOVED',
  SUPPRESSED_DELETED: 'SUPPRESSED_DELETED',
  PROVIDER_TIMEOUT: 'PROVIDER_TIMEOUT',
  PROVIDER_RATE_LIMITED: 'PROVIDER_RATE_LIMITED',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
} as const;

export type OutcomeCode = (typeof OUTCOME_CODES)[keyof typeof OUTCOME_CODES];

export interface ScannerPresentationHint {
  tone: 'success' | 'waiting' | 'blocked' | 'neutral';
  icon: 'tick' | 'clock' | 'stop' | 'help';
  heading: string;
  guidance: string;
  latch: boolean; // keep visible until volunteer explicitly acknowledges
}

/**
 * Maps every scanner outcome code to accessible, non-color-only state cues.
 */
export function getScannerPresentationHint(
  code: OutcomeCode,
  offlineMode: 'none' | 'provisional' | 'review_only' = 'provisional'
): ScannerPresentationHint {
  switch (code) {
    case OUTCOME_CODES.CHECKED_IN:
    case OUTCOME_CODES.RE_ENTERED:
      return {
        tone: 'success',
        icon: 'tick',
        heading: code === OUTCOME_CODES.RE_ENTERED ? 'Re-entered' : 'Checked in',
        guidance: 'Confirmed by server. Attendee may proceed.',
        latch: false,
      };
    case OUTCOME_CODES.EXITED:
      return {
        tone: 'success',
        icon: 'tick',
        heading: 'Exit recorded',
        guidance: 'Confirmed by server.',
        latch: false,
      };
    case OUTCOME_CODES.SAVED_OFFLINE:
    case OUTCOME_CODES.CHECKED_IN_PROVISIONAL:
      return {
        tone: 'waiting',
        icon: 'clock',
        heading: 'Saved on this phone, awaiting verification',
        guidance:
          offlineMode === 'provisional'
            ? 'Your scan is saved. The club will confirm it when connected. Attendee may enter if venue allows provisional entry.'
            : 'Please wait at the help desk for confirmation. Do not admit into a restricted seat yet.',
        latch: true,
      };
    case OUTCOME_CODES.WAIT_FOR_APPROVAL:
    case OUTCOME_CODES.REQUEST_PENDING:
      return {
        tone: 'waiting',
        icon: 'clock',
        heading: 'Waiting for approval',
        guidance: 'Ask the attendee to check their phone. You can move them to pending and keep the line moving.',
        latch: true,
      };
    case OUTCOME_CODES.OUTCOME_UNKNOWN:
      return {
        tone: 'waiting',
        icon: 'clock',
        heading: 'Checking previous scan',
        guidance: 'Connection interrupted. Do not assume rejection — retry looks up the same operation.',
        latch: true,
      };
    case OUTCOME_CODES.ALREADY_CHECKED_IN:
      return {
        tone: 'waiting',
        icon: 'clock',
        heading: 'Already checked in',
        guidance: 'This pass was already accepted for this session. Direct any dispute to the lead.',
        latch: true,
      };
    case OUTCOME_CODES.ALREADY_EXITED:
      return {
        tone: 'neutral',
        icon: 'help',
        heading: 'Already exited',
        guidance: 'No second exit was recorded.',
        latch: true,
      };
    case OUTCOME_CODES.DECLINED:
      return {
        tone: 'neutral',
        icon: 'stop',
        heading: 'Not approved',
        guidance: 'Ask the attendee to check their phone. No details were shared.',
        latch: true,
      };
    case OUTCOME_CODES.NEEDS_ATTENDEE_ACTION:
    case OUTCOME_CODES.POLICY_CHANGED:
    case OUTCOME_CODES.PROFILE_STALE:
    case OUTCOME_CODES.REQUIRED_FIELD_MISSING:
      return {
        tone: 'waiting',
        icon: 'help',
        heading: 'Needs attendee action',
        guidance: 'Ask the attendee to review and update their approval on their phone, or visit the help desk.',
        latch: true,
      };
    case OUTCOME_CODES.SESSION_FULL:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Session full, see lead',
        guidance: 'No seats remain for this attendance unit.',
        latch: true,
      };
    case OUTCOME_CODES.EXPIRED:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Ask for a fresh pass',
        guidance: 'This code has expired. Refreshing the pass takes a few seconds online.',
        latch: true,
      };
    case OUTCOME_CODES.WRONG_SESSION:
    case OUTCOME_CODES.WRONG_GATE:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Wrong session for this lane',
        guidance: 'Their pass is preserved. Direct them to the right session or door.',
        latch: true,
      };
    case OUTCOME_CODES.SESSION_CANCELLED:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Session cancelled',
        guidance: 'This session is no longer accepting check-ins.',
        latch: true,
      };
    case OUTCOME_CODES.SHIFT_REVOKED:
    case OUTCOME_CODES.FORBIDDEN:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Scanner access ended',
        guidance: 'Stop scanning on this device and check with the event lead.',
        latch: true,
      };
    case OUTCOME_CODES.STORAGE_UNAVAILABLE:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Scan was not saved',
        guidance: 'Protected storage is full or locked. Stop taking captures and hand over to a spare phone.',
        latch: true,
      };
    case OUTCOME_CODES.SCANNING_PAUSED:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Scanning paused',
        guidance: 'Check-in is temporarily paused. Direct arrivals to the staffed help desk.',
        latch: true,
      };
    case OUTCOME_CODES.SCHEDULE_CONFLICT:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'Already enrolled in overlapping session',
        guidance: 'Ask the lead before admitting to two exclusive tracks.',
        latch: true,
      };
    case OUTCOME_CODES.INVALID_CODE:
    default:
      return {
        tone: 'blocked',
        icon: 'stop',
        heading: 'This code cannot be used here',
        guidance: 'Make sure you are scanning a kwik pass for this event, or direct the student to the help desk.',
        latch: true,
      };
  }
}
