import { createServer } from 'node:http';
import { createServerContext } from './firebase.js';
import { createKwikApiHandler } from './router.js';
import { logOperational } from './logger.js';

// Defaults strictly to isolated local emulator configuration (never production!)
if (!process.env['KWIK_ENV']) process.env['KWIK_ENV'] = 'development';
if (!process.env['FIREBASE_PROJECT_ID']) process.env['FIREBASE_PROJECT_ID'] = 'demo-kwik-local';
if (!process.env['FIRESTORE_EMULATOR_HOST']) process.env['FIRESTORE_EMULATOR_HOST'] = '127.0.0.1:8080';
if (!process.env['FIREBASE_AUTH_EMULATOR_HOST']) process.env['FIREBASE_AUTH_EMULATOR_HOST'] = '127.0.0.1:9099';
if (!process.env['KWIK_SHEET_ADAPTER']) process.env['KWIK_SHEET_ADAPTER'] = 'local_test_sink';

const ctx = createServerContext();
const handler = createKwikApiHandler(ctx);
const port = Number(process.env['KWIK_API_PORT'] ?? 5005);
const host = process.env['KWIK_API_HOST'] ?? '127.0.0.1';

const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(port, host, () => {
  logOperational({
    level: 'info',
    event: 'server_started',
    meta: {
      host,
      port,
      env: ctx.env.env,
      projectId: ctx.env.projectId,
      sheetAdapter: ctx.sheetAdapter.mode,
      isMockAdapter: ctx.sheetAdapter.isMock,
    },
  });
  console.log(`kwik API listening on http://${host}:${port} [env=${ctx.env.env}, project=${ctx.env.projectId}, adapter=${ctx.sheetAdapter.mode}]`);
  if (ctx.sheetAdapter.isMock) {
    console.log('NOTICE: Using isolated LOCAL TEST SINK — real Google Sheets delivery is not active.');
  }
});
