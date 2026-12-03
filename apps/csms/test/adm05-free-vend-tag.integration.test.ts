/**
 * T196 — UC-ADM-05 Admin sets the free-vend tag (FR-15, BR-P08 / BR-P09, ADR-0012).
 * `PUT /api/admin/v1/charge-points/{id}/free-vend-tag` over real HTTP (ConsoleServer + Postgres):
 * set, clear (`null`), validation, 404, 409 `charge_point_not_onboarded` / `tag_conflicts_with_card`,
 * the reverse check on card registration (409 `card_conflicts_with_free_vend_tag`), admin only, and
 * the tag set through the route turning the next StartTransaction into a free-vend session
 * (origin `free_vend`, `unattributed`, no `unknown_id_tag` record) while a cleared tag does not.
 * Needs DATABASE_URL; resets its schema.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { reconciliationRecords, sessions } from '../src/db/schema/index.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-adm05-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'adm05', audience: 'dashboard' };

describeDb('T196 UC-ADM-05 — Admin đặt thẻ free vend của trụ', () => {
  let db: Db;
  let server: ConsoleServer;
  let config: CsmsConfig;
  let base = '';
  const tokens: Record<'admin' | 'staff', string> = { admin: '', staff: '' };
  const cp: Record<'live' | 'registered' | 'retired', string> = {
    live: '',
    registered: '',
    retired: '',
  };
  let meter = 0;
  let logId = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function put(id: string, body: unknown, token = tokens.admin) {
    const r = await fetch(`${base}/api/admin/v1/charge-points/${id}/free-vend-tag`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json()) as any };
  }
  async function createCard(identifier: string) {
    const r = await fetch(`${base}/api/admin/v1/rfid-cards`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.admin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ card_identifier: identifier, card_kind: 'free_vend' }),
    });
    return { status: r.status, body: (await r.json()) as any };
  }
  const tagOf = async (id: string) =>
    (await q('SELECT free_vend_tag FROM charge_points WHERE id=$1', [id]))[0].free_vend_tag;

  /** One start per connector (1, then 2), so no session has to be closed in between. */
  async function start(idTag: string, connectorId: number) {
    const svc = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
    );
    const at = new Date();
    meter += 1000;
    const ctx: InboundContext = {
      identity: 'ADM05-00001',
      chargePointId: Number(cp.live),
      epoch: 1,
      epochOpenedAt: new Date(at.getTime() - 60_000),
      receivedAt: at,
      cpTimestamp: at,
      messageId: `m${++logId}`,
      messageLogId: logId,
      replay: { replayed: false, reason: null, skewS: 0 },
    };
    const r = await svc.onStartTransaction(
      { connectorId, idTag, meterStart: meter, timestamp: at.toISOString() },
      ctx,
    );
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.transactionNo, r.transactionId));
    const records = await db
      .select()
      .from(reconciliationRecords)
      .where(eq(reconciliationRecords.sessionId, row!.id))
      .orderBy(asc(reconciliationRecords.recordNo));
    return { session: row!, records };
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const operatorId = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0100000196','Operator ADM-05') RETURNING id::text AS id`,
      )
    )[0].id;
    const siteId = (
      await q(
        `INSERT INTO sites(operator_id,site_code,site_name) VALUES($1,'ADM05','Trạm ADM-05') RETURNING id::text AS id`,
        [operatorId],
      )
    )[0].id;
    for (const [key, serial, lifecycle] of [
      ['live', 'ADM05-00001', 'in_service'],
      ['registered', 'ADM05-00002', 'registered'],
      ['retired', 'ADM05-00003', 'decommissioned'],
    ] as const) {
      cp[key] = (
        await q(
          `INSERT INTO charge_points(serial_number,lifecycle,site_id) VALUES($1,$2,$3) RETURNING id::text AS id`,
          [serial, lifecycle, siteId],
        )
      )[0].id;
    }
    await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1),($1,2)', [cp.live]);
    await q(
      `INSERT INTO rfid_cards(card_identifier,card_kind,status) VALUES('CARD-TAKEN','online','unlinked')`,
    );

    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
    ] as const) {
      const id = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [`${key}@adm05.test`, `User ${key}`, role, hash],
        )
      )[0].id;
      if (role === 'admin') await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
      else
        await q(
          "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')",
          [id, operatorId],
        );
    }

    config = { ...loadConfig({ DATABASE_URL }), consolePort: 0, dashboardAuth: DASH };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff'] as const) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@adm05.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-F14-14 sets the tag and answers the registry row', async () => {
    const r = await put(cp.live, { free_vend_tag: 'HMI-FREEVEND' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      id: cp.live,
      serial_number: 'ADM05-00001',
      lifecycle: 'in_service',
      free_vend_tag: 'HMI-FREEVEND',
      site: { site_code: 'ADM05' },
    });
    expect(await tagOf(cp.live)).toBe('HMI-FREEVEND');
    // Same value again: no change, still 200.
    expect((await put(cp.live, { free_vend_tag: 'HMI-FREEVEND' })).status).toBe(200);
  });

  it('TC-F14-14 a session started with the tag is free vend: unattributed, no unknown_id_tag record', async () => {
    const { session, records } = await start('HMI-FREEVEND', 1);
    expect(session).toMatchObject({ origin: 'free_vend', paymentMode: 'unattributed' });
    expect(session.driverId).toBeNull();
    expect(records).toHaveLength(0);
  });

  it('TC-F14-14 null turns free vend off; the old tag is then an unknown idTag', async () => {
    const r = await put(cp.live, { free_vend_tag: null });
    expect([r.status, r.body.free_vend_tag]).toEqual([200, null]);
    expect(await tagOf(cp.live)).toBeNull();
    const { session, records } = await start('HMI-FREEVEND', 2);
    expect(session.origin).not.toBe('free_vend');
    expect(records.map((x) => x.recordType)).toContain('unknown_id_tag');
  });

  it.each([
    ['empty body', {}],
    ['extra key', { free_vend_tag: 'A', x: 1 }],
    ['empty string', { free_vend_tag: '' }],
    ['spaces only', { free_vend_tag: '   ' }],
    ['edge spaces', { free_vend_tag: ' TAG ' }],
    ['over 20 chars', { free_vend_tag: 'X'.repeat(21) }],
    ['not ASCII', { free_vend_tag: 'THẺ-MIỄN-PHÍ' }],
    ['number', { free_vend_tag: 12 }],
  ])('400 invalid_input: %s', async (_name, body) => {
    const r = await put(cp.live, body);
    expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
  });

  it('400 for a malformed id, 404 for an unknown charge point', async () => {
    expect((await put('abc', { free_vend_tag: 'A' })).status).toBe(400);
    const r = await put('987654321', { free_vend_tag: 'A' });
    expect([r.status, r.body.error]).toEqual([404, 'charge_point_not_found']);
  });

  it('TC-F14-15 409 charge_point_not_onboarded for a registered or decommissioned charge point', async () => {
    for (const id of [cp.registered, cp.retired]) {
      const r = await put(id, { free_vend_tag: 'HMI-FREEVEND' });
      expect([r.status, r.body.error]).toEqual([409, 'charge_point_not_onboarded']);
      expect(await tagOf(id)).toBeNull();
    }
  });

  it('TC-F14-15 409 tag_conflicts_with_card when the tag is a registered card', async () => {
    const r = await put(cp.live, { free_vend_tag: 'CARD-TAKEN' });
    expect([r.status, r.body.error]).toEqual([409, 'tag_conflicts_with_card']);
    expect(await tagOf(cp.live)).toBeNull();
  });

  it('TC-F14-15 reverse: a new card equal to a charge point tag → 409 card_conflicts_with_free_vend_tag', async () => {
    expect((await put(cp.live, { free_vend_tag: 'HMI-TAG-2' })).status).toBe(200);
    const r = await createCard('HMI-TAG-2');
    expect([r.status, r.body.error]).toEqual([409, 'card_conflicts_with_free_vend_tag']);
    expect(await q(`SELECT 1 FROM rfid_cards WHERE card_identifier='HMI-TAG-2'`)).toHaveLength(0);
    expect((await createCard('OTHER-CARD')).status).toBe(201);
  });

  it('TC-F14-15 admin only: operator staff 403, no token 401; only PUT', async () => {
    expect((await put(cp.live, { free_vend_tag: 'X' }, tokens.staff)).status).toBe(403);
    const none = await fetch(`${base}/api/admin/v1/charge-points/${cp.live}/free-vend-tag`, {
      method: 'PUT',
    });
    expect(none.status).toBe(401);
    const get = await fetch(`${base}/api/admin/v1/charge-points/${cp.live}/free-vend-tag`, {
      headers: { Authorization: `Bearer ${tokens.admin}` },
    });
    expect(get.status).toBe(405);
    expect(await tagOf(cp.live)).toBe('HMI-TAG-2');
  });
});
