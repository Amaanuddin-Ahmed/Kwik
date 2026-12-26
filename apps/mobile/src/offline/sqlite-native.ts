import { getRandomBytesAsync } from 'expo-crypto';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { runOfflineMigrations } from './migrations.js';
import type { SqlDatabase } from './types.js';

const DB_KEY_STORAGE = 'kwik.offline.sqlcipher.key.v1';
const DB_FILE = 'kwik_offline_protected.db';

/**
 * Opens an encrypted SQLCipher database via `expo-sqlite` on native development builds (R8).
 * - Verifies `PRAGMA cipher_version` at runtime before marking storage encrypted!
 * - Stores the random database key in platform hardware-backed SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
 * - NEVER silently falls back to plaintext SQLite or AsyncStorage!
 */
export async function openProtectedNativeDatabase(): Promise<SqlDatabase> {
  if (Platform.OS === 'web') {
    throw new Error('Encrypted offline scanner storage is native-only (development build required).');
  }

  let key = await SecureStore.getItemAsync(DB_KEY_STORAGE, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (!key) {
    const bytes = await getRandomBytesAsync(32);
    key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(DB_KEY_STORAGE, key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }

  const rawDb = await SQLite.openDatabaseAsync(DB_FILE);
  await rawDb.execAsync(`PRAGMA key = "x'${key}'";`);
  const cipherRow = await rawDb.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version;');
  const encrypted = Boolean(cipherRow?.cipher_version);

  if (!encrypted) {await rawDb.closeAsync(); throw new Error('SQLCipher is unavailable.');}
  const wrapper: SqlDatabase = {
    async exec(sql) {
      await rawDb.execAsync(sql);
    },
    async run(sql, params = []) {
      const res = await rawDb.runAsync(sql, params);
      return { changes: res.changes };
    },
    async all<T>(sql: string, params: (string | number | null)[] = []) {
      return rawDb.getAllAsync<T>(sql, params);
    },
    async get<T>(sql: string, params: (string | number | null)[] = []) {
      const row = await rawDb.getFirstAsync<T>(sql, params);
      return row ?? null;
    },
    async withTransaction<T>(fn: () => Promise<T>) {
      let result!: T;
      await rawDb.withTransactionAsync(async () => {
        result = await fn();
      });
      return result;
    },
    isEncrypted() {
      return encrypted;
    },
  };

  if (encrypted) {
    await runOfflineMigrations(wrapper);
  }
  return wrapper;
}
