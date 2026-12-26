import type { SqlDatabase } from './types.js';

export const CURRENT_SCHEMA_VERSION = 2;

export interface SchemaMigration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Versioned additive migrations preserving pending captures across app upgrades (C11).
 * - v1: core offline_captures queue partitioned by account_uid.
 * - v2: adds safe_note & settlement_deadline_ms columns without wiping pending rows.
 */
export const OFFLINE_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    name: 'create_offline_captures_v1',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS offline_captures (
        operation_id TEXT PRIMARY KEY,
        account_uid TEXT NOT NULL,
        device_id TEXT NOT NULL,
        assignment_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        gate_id TEXT NOT NULL,
        action TEXT NOT NULL,
        qr_payload TEXT,
        local_dedup_tag TEXT NOT NULL,
        claimed_captured_at_ms INTEGER NOT NULL,
        monotonic_seq INTEGER NOT NULL,
        last_server_offset_ms INTEGER NOT NULL DEFAULT 0,
        clock_uncertain INTEGER NOT NULL DEFAULT 0,
        policy_version INTEGER NOT NULL,
        status TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        next_eligible_attempt_ms INTEGER NOT NULL DEFAULT 0,
        lease_owner TEXT,
        lease_expires_at_ms INTEGER,
        server_ref TEXT,
        safe_error_code TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_offline_account_status_next
        ON offline_captures(account_uid, status, next_eligible_attempt_ms);
      CREATE INDEX IF NOT EXISTS idx_offline_dedup
        ON offline_captures(account_uid, session_id, action, local_dedup_tag);
      CREATE TABLE IF NOT EXISTS cached_assignments (
        assignment_id TEXT PRIMARY KEY,
        account_uid TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_title TEXT NOT NULL,
        session_ids_json TEXT NOT NULL,
        gate_id TEXT NOT NULL,
        gate_label TEXT NOT NULL,
        policy_version INTEGER NOT NULL,
        offline_allowed INTEGER NOT NULL,
        offline_mode TEXT NOT NULL,
        ends_at_ms INTEGER NOT NULL,
        settlement_deadline_ms INTEGER NOT NULL,
        cached_at_ms INTEGER NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'add_settlement_meta_v2',
    sql: `
      ALTER TABLE offline_captures ADD COLUMN settlement_deadline_ms INTEGER;
      ALTER TABLE offline_captures ADD COLUMN safe_note TEXT;
    `,
  },
];

export async function runOfflineMigrations(
  db: SqlDatabase,
  options?: { failOnVersion?: number }
): Promise<{ previousVersion: number; currentVersion: number; applied: number[] }> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const row = await db.get<{ value: string }>(`SELECT value FROM schema_meta WHERE key = 'schema_version'`);
  const previousVersion = row ? Number(row.value) || 0 : 0;
  const applied: number[] = [];

  for (const m of OFFLINE_MIGRATIONS) {
    if (m.version <= previousVersion) continue;
    await db.withTransaction(async () => {
      if (options?.failOnVersion === m.version) {
        throw new Error(`Simulated migration failure at version ${m.version}`);
      }
      await db.exec(m.sql);
      await db.run(
        `INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [String(m.version)]
      );
    });
    applied.push(m.version);
  }

  return {
    previousVersion,
    currentVersion: applied.length > 0 ? applied[applied.length - 1]! : previousVersion,
    applied,
  };
}
