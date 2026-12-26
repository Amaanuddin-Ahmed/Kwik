/**
 * Clears ONLY isolated local emulator & local test sink data (`demo-*` only!).
 */
import { existsSync, rmSync } from 'node:fs';

async function main() {
  const projectId = process.env['FIREBASE_PROJECT_ID'] ?? 'demo-kwik-local';
  if (!projectId.startsWith('demo-')) {
    console.error(`REFUSED: scripts/reset.ts only resets demo-* emulator projects. Got "${projectId}".`);
    process.exit(1);
  }
  const firestoreHost = process.env['FIRESTORE_EMULATOR_HOST'] ?? '127.0.0.1:8080';
  const authHost = process.env['FIREBASE_AUTH_EMULATOR_HOST'] ?? '127.0.0.1:9099';

  await fetch(`http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`, {
    method: 'DELETE',
  }).catch(() => {});
  await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/accounts`, {
    method: 'DELETE',
  }).catch(() => {});

  if (existsSync('.local-sink-data')) {
    rmSync('.local-sink-data', { recursive: true, force: true });
  }
  console.log(`Cleared isolated emulator and local sink data for ${projectId}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
