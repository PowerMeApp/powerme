// Own embedded cluster, random port and unique directory; never consumes DATABASE_URL or .env.
import { startEmbeddedDb, connectDemoDb } from '../demo/db-embedded.mjs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const base = path.join(root, '.demo-data');
await mkdir(base, { recursive: true });
const dir = await mkdtemp(path.join(base, 't235-test-'));
await mkdir(path.join(dir, 'tmp'));
const listener = createServer();
await new Promise((r) => listener.listen(0, '127.0.0.1', r));
const port = listener.address().port;
await new Promise((r) => listener.close(r));
const log = createWriteStream(path.join(dir, 'results.log'));
console.log(`T235 isolated test cluster: ${dir}, port ${port}`);
let pg;
try {
  pg = await startEmbeddedDb({ port, database: 't235_isolated', dataDir: path.join(dir, 'pg') });
  const discoveryName = `powerme_mb03_driver_test_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const admin = await connectDemoDb(pg.url);
  try {
    await admin.query(`CREATE DATABASE ${discoveryName}`);
  } finally {
    await admin.end();
  }
  const discoveryUrl = new URL(pg.testUrl);
  discoveryUrl.pathname = `/${discoveryName}`;
  const args = process.argv.slice(2);
  const child = spawn(
    process.execPath,
    [
      '--experimental-vm-modules',
      require.resolve('jest/bin/jest'),
      '--runInBand',
      ...(args.length
        ? args
        : [
            '--runTestsByPath',
            'src/stations/connector-policy.spec.ts',
            'test/t235-multi-connectors.integration.test.ts',
            'test/t173-charge-point-models.integration.test.ts',
            'test/qa23-charge-point-specs.integration.test.ts',
            'test/wf05-onboarding.integration.test.ts',
          ]),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: pg.testUrl,
        MB03_TEST_DATABASE_URL: discoveryUrl.href,
        MB03_TEST_ALLOW_EMPTY_DATABASE: 'true',
        TMP: path.join(dir, 'tmp'),
        TEMP: path.join(dir, 'tmp'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      process.stdout.write(data);
      log.write(data);
    });
  process.exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
} finally {
  pg?.stopSync();
  log.end();
}
