// Native ESM boundary for the production seed module, using only the isolated test cluster.
import pg from 'pg';
import { seedOnlineStation } from '../../scripts/seed-demo.mjs';
import { hashChargePointPassword } from '../../src/stations/charge-point-credential.ts';
const url = new URL(process.env.DATABASE_URL);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/powerme_test')
  throw new Error('T235 seed helper requires its local test database');
const client = new pg.Client({ connectionString: url.href });
await client.connect();
try {
  // CI runs Jest before building dist. Use the actual hasher from source.
  await seedOnlineStation(
    client,
    process.env.T235_TEST_CP_PASSWORD,
    undefined,
    hashChargePointPassword,
  );
} finally {
  await client.end();
}
