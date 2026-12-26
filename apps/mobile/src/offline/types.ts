/**
 * Minimal async SQLite abstraction so the exact offline queue, migrations,
 * and drain coordinator run identically against native `expo-sqlite` (SQLCipher)
 * AND deterministic unit tests (crash/rollback/disk-full simulation).
 */
export interface SqlParam {
  [key: string]: string | number | null;
}

export interface SqlDatabase {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: (string | number | null)[]): Promise<{ changes: number }>;
  all<T = Record<string, unknown>>(sql: string, params?: (string | number | null)[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: (string | number | null)[]): Promise<T | null>;
  withTransaction<T>(fn: () => Promise<T>): Promise<T>;
  isEncrypted(): boolean;
}

export type LocalQueueStatus =
  | 'saved'
  | 'uploading'
  | 'awaiting_attendee'
  | 'needs_review'
  | 'confirmed'
  | 'duplicate'
  | 'declined'
  | 'expired'
  | 'rejected';

export interface OfflineCaptureRow {
  operation_id: string;
  account_uid: string;
  device_id: string;
  assignment_id: string;
  event_id: string;
  session_id: string;
  gate_id: string;
  action: 'entry' | 'exit';
  qr_payload: string | null; // Cleared immediately after server ack!
  local_dedup_tag: string;   // SHA-256 tag scoped to (device, session, action, handle)
  claimed_captured_at_ms: number;
  monotonic_seq: number;
  last_server_offset_ms: number;
  clock_uncertain: number;   // 0 or 1
  policy_version: number;
  status: LocalQueueStatus;
  retry_count: number;
  next_eligible_attempt_ms: number;
  lease_owner: string | null;
  lease_expires_at_ms: number | null;
  server_ref: string | null;
  safe_error_code: string | null;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface GateReadinessReport {
  eventId: string;
  assignmentId: string;
  assignmentExpiresAtMs: number;
  lastServerHandshakeMs: number | null;
  policyVersion: number;
  offlineMode: 'none' | 'provisional' | 'review_only';
  encryptedStorageActive: boolean;
  syntheticRoundTripOk: boolean;
  estimatedClockDriftMs: number;
  clockUncertain: boolean;
  shiftReference: string;
  ready: boolean;
  warnings: string[];
}
