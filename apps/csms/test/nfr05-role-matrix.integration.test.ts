/**
 * NFR-05 (NFR-SEC-01, TC-NFR-05, T195) — endpoint × role matrix, 100 %. Every operation in
 * `docs/api/operator-admin-api.openapi.yaml` is called over real HTTP (ConsoleServer + Postgres)
 * with no token and with a driver, operator_staff and admin token; `x-roles` decides the expected
 * answer (contract §9):
 *   - public (login, refresh): never refused by the guard (business 4xx allowed);
 *   - no token → 401;
 *   - valid token of another role (driver included) → 403;
 *   - the role in `x-roles` → neither 401 nor 403 (2xx, or a business 400/404/409…; a route not
 *     written yet answers 404 after the guard).
 * The YAML is the source of truth, so a new operation is covered without touching this file.
 * Calls go without a query string; path parameters get an id that does not exist.
 * Needs DATABASE_URL; resets its schema.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = randomBytes(12).toString('hex');
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'nfr05', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const ROLES = ['driver', 'operator_staff', 'admin'] as const;
type Role = (typeof ROLES)[number];

type Operation = { method: string; path: string; roles: string[]; status: string };

/**
 * The operations of the contract, read line by line: a path key at two spaces, a method at four,
 * and its `x-roles` / `x-status` at six. The file is hand-written in exactly that shape; a parser
 * dependency is not needed for three keys.
 */
export function readOperations(yaml: string): Operation[] {
  const ops: Operation[] = [];
  let inPaths = false;
  let path = '';
  let op: Operation | null = null;
  for (const line of yaml.split('\n')) {
    if (/^\S/.test(line)) {
      inPaths = line.startsWith('paths:');
      continue;
    }
    if (!inPaths) continue;
    const p = /^ {2}(\/\S*):\s*$/.exec(line);
    if (p) {
      path = p[1]!;
      op = null;
      continue;
    }
    const m = /^ {4}(get|post|put|patch|delete):\s*$/.exec(line);
    if (m) {
      op = { method: m[1]!.toUpperCase(), path, roles: [], status: '' };
      ops.push(op);
      continue;
    }
    if (!op) continue;
    const r = /^ {6}x-roles:\s*\[(.*)\]\s*$/.exec(line);
    if (r) op.roles = r[1]!.split(',').map((s) => s.trim());
    const s = /^ {6}x-status:\s*(\S+)\s*$/.exec(line);
    if (s) op.status = s[1]!;
  }
  return ops;
}

const YAML = readFileSync(
  resolve(__dirname, '../../../docs/api/operator-admin-api.openapi.yaml'),
  'utf8',
);
const CONTRACT = readOperations(YAML);
/**
 * Routes served on main (`admin-billing.ts`, T32 Phần 10a) that the YAML does not list yet (T189
 * adds them). Covered here until then; a route that reaches the YAML is dropped from this list.
 */
const NOT_IN_CONTRACT_YET: Operation[] = [
  ['GET', '/admin/v1/billing/exceptions'],
  ['POST', '/admin/v1/billing/top-ups/{topUpId}/recheck'],
  ['POST', '/admin/v1/billing/top-ups/{topUpId}/exception-reviewed'],
  ['POST', '/admin/v1/billing/payment-conflicts/{conflictId}/review'],
].map(([method, path]) => ({ method: method!, path: path!, roles: ['admin'], status: 'code' }));
const OPERATIONS = [
  ...CONTRACT,
  ...NOT_IN_CONTRACT_YET.filter(
    (x) => !CONTRACT.some((o) => o.method === x.method && o.path === x.path),
  ),
];
/** An id no seeded row has: numeric ids are bigint, a few path ids are uuid / codes. */
const fill = (path: string) => `/api${path.replace(/\{[^}]+\}/g, '987654321')}`;

describeDb('NFR-05 endpoint × role matrix (TC-NFR-05, NFR-SEC-01)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const tokens = {} as Record<Role, string>;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function call(op: Operation, token?: string) {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const hasBody = op.method !== 'GET' && op.method !== 'DELETE';
    if (hasBody) headers['Content-Type'] = 'application/json';
    const r = await fetch(`${base}${fill(op.path)}`, {
      method: op.method,
      headers,
      ...(hasBody ? { body: '{}' } : {}),
    });
    await r.arrayBuffer();
    return r.status;
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const operatorId = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0100000005','Operator NFR-05') RETURNING id::text AS id`,
      )
    )[0].id;
    const hash = await hashChargePointPassword(PASSWORD);
    const ids = {} as Record<Role, string>;
    for (const role of ROLES) {
      ids[role] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [`${role}@nfr05.test`, `User ${role}`, role, hash],
        )
      )[0].id;
    }
    // ADR-0035: a master Admin, the widest admin role (as the manager is for staff).
    await q('INSERT INTO admins(user_id,is_master) VALUES($1,true)', [ids.admin]);
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      ids.driver,
    ]);
    // Manager: the widest staff role, so a manager-only route still shows the role, not 403.
    // T209 (BR-P58): with a site, else every operator route is 403 site_not_assigned.
    const siteId = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES('NFR05-1',$1,'NFR-05') RETURNING id`,
        [operatorId],
      )
    )[0].id;
    await q(
      `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
      [ids.operator_staff, operatorId, siteId],
    );

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;

    // Dashboard tokens come from the real login; the driver token is what the Driver API signs.
    for (const role of ['operator_staff', 'admin'] as const) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${role}@nfr05.test`, password: PASSWORD }),
      });
      expect(r.status).toBe(200);
      tokens[role] = ((await r.json()) as { access_token: string }).access_token;
    }
    const now = Math.floor(Date.now() / 1000);
    tokens.driver = await new SignJWT({ role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(ids.driver)
      .setIssuer(DRIVER.issuer)
      .setAudience(DRIVER.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + 900)
      .sign(DRIVER.secret);
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('reads every operation of the contract, each with x-roles', () => {
    // 99 operations on 01/12/2026 (2 auth + operator + admin). Fewer means the reader broke.
    expect(CONTRACT.length).toBeGreaterThanOrEqual(99);
    const dashboard = ['operator_staff', 'admin'];
    const bad = OPERATIONS.filter(
      (o) =>
        o.roles.length === 0 ||
        (o.roles.includes('public') && o.roles.length !== 1) ||
        o.roles.some((r) => !['public', ...dashboard].includes(r)),
    );
    expect(bad).toEqual([]);
    // Role matches the surface (ADR-0018: the URL prefix decides the role). ADR-0035: `/auth/v1`
    // also has the signed-in user's own routes, open to both dashboard roles.
    for (const o of OPERATIONS) {
      const surface = o.path.split('/')[1];
      const ok =
        surface === 'auth'
          ? o.roles[0] === 'public' || o.roles.every((r) => dashboard.includes(r))
          : o.roles.length === 1 &&
            o.roles[0] === { operator: 'operator_staff', admin: 'admin' }[surface!];
      expect([o.method, o.path, o.roles, ok]).toEqual([o.method, o.path, o.roles, true]);
    }
  });

  it.each(OPERATIONS.map((o) => [`${o.method} ${o.path}`, o] as const))(
    'TC-NFR-05 %s',
    async (_name, op) => {
      const role = op.roles[0]!;
      const allowed = op.roles;
      const seen: Record<string, number> = { none: await call(op) };
      for (const r of ROLES) seen[r] = await call(op, tokens[r]);

      if (role === 'public') {
        // Login / refresh with an empty body: a business 400/401, never the guard's 403.
        for (const k of Object.keys(seen)) expect([k, seen[k] === 403]).toEqual([k, false]);
        return;
      }
      const expected: Record<string, string> = { none: '401' };
      const actual: Record<string, string> = { none: String(seen['none']) };
      for (const r of ROLES) {
        expected[r] = allowed.includes(r) ? 'allowed' : '403';
        actual[r] = allowed.includes(r)
          ? seen[r] === 401 || seen[r] === 403
            ? String(seen[r])
            : 'allowed'
          : String(seen[r]);
      }
      expect(actual).toEqual(expected);
    },
  );
});
