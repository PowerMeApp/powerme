/**
 * T236 — che thông tin cá nhân tài xế theo role (phương án b), qua HTTP thật (ConsoleServer →
 * operator-api) + Postgres:
 *   T236-10 Operator (FR-10 "Bắt đầu sạc hộ") chỉ nhận bản che. Assignment-options: fe12-operator-
 *           sessions (ca T236-10), idTag hàng đợi: cùng file.
 *   T236-11 Admin: danh sách / chi tiết khách hàng, xe, thẻ, phiên, điều chỉnh credit, billing,
 *           vehicle-models → bản che; tài khoản staff / admin và thẻ chưa gán không che.
 *   T236-12 tìm: email / SĐT / biển số / UID chính xác ra, một phần email không ra, một phần họ tên ra.
 *   T236-20…23 pii-reveal và pii-access-log.
 * Cần DATABASE_URL.
 */
import { Logger } from '@nestjs/common';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const NAME = 'Nguyễn Văn An';
const EMAIL = 'an.nguyen@t236.test';
const PHONE = '+84901234512';
const PLATE = '51A-123.45';
const UID = 'T236-UID-0001';
const FREE_UID = 'T236-FREE-0009';
const REASON = 'Khiếu nại #42: xác minh chủ thẻ với tổng đài';

describeDb('T236 che PII tài xế theo role', () => {
  let db: Db;
  let h: AdminConsole;
  let driver: { id: string; access: string };
  let other: { id: string; access: string };
  let model = '';
  let vehicleId = '';
  let cardId = '';
  let session = '';
  let cpA = '';
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const admin = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    h.call(method, path, h.adminToken, body, headers);
  const reveal = (body: unknown, id = driver.id, token = h.adminToken) =>
    h.call('POST', `/admin/v1/users/${id}/pii-reveal`, token, body);
  const logCount = async () =>
    Number((await q('SELECT count(*)::int AS n FROM pii_access_log'))[0].n);
  /** Body không được chứa giá trị đầy đủ nào của tài xế. */
  const noFullPii = (body: unknown) => {
    const text = JSON.stringify(body);
    for (const v of [NAME, EMAIL, PHONE, PLATE, UID]) expect(text).not.toContain(v);
  };

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't236');
    driver = await h.registerDriver();
    other = await h.registerDriver();
    await q(
      `UPDATE users SET full_name=$2, email=$3, phone_number=$4, updated_at=now() WHERE id=$1`,
      [driver.id, NAME, EMAIL, PHONE],
    );
    await h.ledger.ensureAccounts(Number(driver.id));
    model = (
      await q(
        "INSERT INTO vehicle_models(brand,model_name) VALUES('VF','e34') RETURNING id::text AS id",
      )
    )[0].id;
    vehicleId = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,is_default)
         VALUES($1,$2,$3,true) RETURNING id::text AS id`,
        [driver.id, model, PLATE],
      )
    )[0].id;
    cardId = (
      await q(
        `INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status)
         VALUES($1,'online',$2,'active') RETURNING id::text AS id`,
        [UID, driver.id],
      )
    )[0].id;
    await q(
      `INSERT INTO rfid_cards(card_identifier,card_kind,status) VALUES($1,'online','unlinked')`,
      [FREE_UID],
    );
    const site = (await q('SELECT site_id FROM operator_staff WHERE user_id=$1', [h.staffId]))[0]
      .site_id;
    cpA = (
      await q(
        `INSERT INTO charge_points(serial_number,display_code,site_id) VALUES('T236-CP','PM-T236',$1)
         RETURNING id::text AS id`,
        [site],
      )
    )[0].id;
    const conn = (
      await q(
        'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id::text AS id',
        [cpA],
      )
    )[0].id;
    session = (
      await q(
        `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
           status, cp_started_at, received_started_at, meter_start_wh, driver_id,
           received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh)
         VALUES ($1, $2, 1, $3, 'rfid', 'csms_billed', 'reconciled', now() - interval '2 hours',
           now() - interval '2 hours', 0, $4, now() - interval '1 hour', now() - interval '1 hour',
           15000, 15000) RETURNING id::text AS id`,
        [conn, cpA, UID, driver.id],
      )
    )[0].id;
    const account = (await q('SELECT id FROM credit_accounts WHERE driver_id=$1', [driver.id]))[0]
      .id;
    await q(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
         status, gateway_transaction_no, idempotency_key, expires_at, completed_at)
       VALUES ('T236TU1', $1, 100000, 100000, 'credited', '23600001', 't236-1',
         now() + interval '15 minutes', now())`,
      [account],
    );
    // Admin khoá → một dòng status-events có actor là Admin (không che).
    await admin('POST', `/admin/v1/users/${driver.id}/lock`, { note: 'Tra soát T236' });
    await admin('POST', `/admin/v1/users/${driver.id}/unlock`, { note: 'Xong tra soát' });
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('T236-10 Operator: tìm tài xế cho "Bắt đầu sạc hộ" chỉ trả bản che', async () => {
    const path = `/operator/v1/charge-points/${cpA}/commands/driver`;
    for (const query of [EMAIL.toUpperCase(), '0901 234 512', '51a12345', 'Văn An']) {
      const r = await h.call('POST', path, h.staffToken, { query });
      expect(r.status).toBe(200);
      expect(r.body.items).toEqual([
        {
          driver_id: driver.id,
          full_name: 'N*** V*** A***',
          email: 'a***@t236.test',
          vehicles: [
            { vehicle_id: vehicleId, plate_number: '***.45', model_name: 'e34', is_default: true },
          ],
        },
      ]);
      noFullPii(r.body);
    }
    // Một phần email không ra.
    expect((await h.call('POST', path, h.staffToken, { query: 'an.nguyen' })).body.items).toEqual(
      [],
    );
    const legacy = await h.call('POST', path, h.staffToken, { email: EMAIL });
    expect(legacy.body.vehicles).toEqual([
      expect.objectContaining({ full_name: 'N*** V*** A***', plate_number: '***.45' }),
    ]);
    noFullPii(legacy.body);
  });

  it('T236-11 Admin: khách hàng, xe, thẻ, phiên, điều chỉnh credit, billing → bản che', async () => {
    const user = await admin('GET', `/admin/v1/users/${driver.id}`);
    expect(user.status).toBe(200);
    expect(user.body).toMatchObject({
      id: driver.id,
      full_name: 'N*** V*** A***',
      email: 'a***@t236.test',
      phone_number: '***512',
    });
    const list = await admin('GET', '/admin/v1/users?role=driver');
    expect(list.body.items.find((u: any) => u.id === driver.id)).toMatchObject({
      email: 'a***@t236.test',
    });
    noFullPii(list.body);
    const vehicles = await admin('GET', `/admin/v1/users/${driver.id}/vehicles`);
    expect(vehicles.body.items.map((v: any) => [v.vehicle_id, v.plate_number])).toEqual([
      [vehicleId, '***.45'],
    ]);
    const cards = await admin('GET', `/admin/v1/users/${driver.id}/rfid-cards`);
    expect(cards.body.items).toEqual([
      expect.objectContaining({
        id: cardId,
        card_identifier: '***0001',
        driver: { id: driver.id, email: 'a***@t236.test', full_name: 'N*** V*** A***' },
      }),
    ]);
    const sessions = await admin('GET', `/admin/v1/sessions?driver_id=${driver.id}`);
    expect(sessions.body.items).toEqual([
      expect.objectContaining({
        id: session,
        id_tag: '***0001',
        driver: { id: driver.id, email: 'a***@t236.test' },
      }),
    ]);
    const detail = await admin('GET', `/admin/v1/sessions/${session}`);
    expect(detail.body).toMatchObject({ id_tag: '***0001', driver: { email: 'a***@t236.test' } });
    noFullPii(detail.body);
    const adj = await admin(
      'POST',
      `/admin/v1/users/${driver.id}/credit-adjustments`,
      { amount_vnd: 1000, reason_code: 'compensation', note: 'Bồi thường phiên lỗi T236' },
      { 'Idempotency-Key': 't236-adj-1' },
    );
    expect(adj.status).toBe(201);
    expect(adj.body.driver).toEqual({
      id: driver.id,
      full_name: 'N*** V*** A***',
      email: 'a***@t236.test',
    });
    // Người tạo là Admin: không che.
    expect(adj.body.created_by.email).toBe('admin@t236.test');
    for (const path of ['/admin/v1/credit-adjustments', '/admin/v1/billing/top-ups']) {
      const r = await admin('GET', path);
      expect(r.status).toBe(200);
      noFullPii(r.body);
    }
    const topUps = await admin('GET', '/admin/v1/billing/top-ups');
    expect(topUps.body.items[0].driver).toEqual({
      driver_id: driver.id,
      full_name: 'N*** V*** A***',
      phone_number: '***512',
    });
    const detailTopUp = await admin(
      'GET',
      `/admin/v1/billing/top-ups/${topUps.body.items[0].top_up_id}`,
    );
    expect(detailTopUp.body.top_up.driver).toMatchObject({ email: 'a***@t236.test' });
    noFullPii(detailTopUp.body);
    noFullPii((await admin('GET', '/admin/v1/billing/ledger')).body);
    noFullPii((await admin('GET', '/admin/v1/billing/exceptions')).body);
    const byModel = await admin('GET', `/admin/v1/vehicle-models/${model}/vehicles?q=51a%2012345`);
    expect(byModel.body.items.map((v: any) => v.plate_number)).toEqual(['***.45']);
  });

  it('T236-11 tài khoản staff / admin, actor Admin và thẻ chưa gán không che', async () => {
    const staff = await admin('GET', '/admin/v1/users?role=staff_all');
    expect(staff.body.items.map((u: any) => u.email)).toEqual(
      expect.arrayContaining(['admin@t236.test', 'staff@t236.test']),
    );
    expect((await admin('GET', `/admin/v1/users/${h.staffId}`)).body.full_name).toBe('Nhân viên');
    const events = await admin('GET', `/admin/v1/users/${driver.id}/status-events`);
    expect(events.body.items[0].actor).toEqual({
      id: h.adminId,
      email: 'admin@t236.test',
      full_name: 'Admin T228',
    });
    const free = await admin('GET', `/admin/v1/rfid-cards?q=${FREE_UID}`);
    expect(free.body.items.map((c: any) => [c.card_identifier, c.driver])).toEqual([
      [FREE_UID, null],
    ]);
  });

  it('T236-12 tìm: chính xác với email / SĐT / biển số / UID, một phần với họ tên', async () => {
    const find = async (q: string) =>
      (await admin('GET', `/admin/v1/users?role=driver&q=${encodeURIComponent(q)}`)).body.items.map(
        (u: any) => u.id,
      );
    expect(await find(` ${EMAIL.toUpperCase()} `)).toEqual([driver.id]);
    expect(await find('an.nguyen@')).toEqual([]);
    expect(await find('t236.test')).toEqual([]);
    expect(await find('0901.234.512')).toEqual([driver.id]);
    expect(await find('51a 123 45')).toEqual([driver.id]);
    expect(await find(UID)).toEqual([driver.id]);
    expect(await find(UID.toLowerCase())).toEqual([]);
    expect(await find('Văn A')).toEqual([driver.id]);
    expect(await find('Tài Xế')).toEqual([other.id]);
    const sessions = async (q: string) =>
      (await admin('GET', `/admin/v1/sessions?q=${encodeURIComponent(q)}`)).body.total;
    expect(await sessions(EMAIL)).toBe(1);
    expect(await sessions('an.nguyen')).toBe(0);
    expect(await sessions(UID)).toBe(1);
    expect(await sessions(PLATE)).toBe(1);
    const cards = async (q: string) =>
      (await admin('GET', `/admin/v1/rfid-cards?q=${encodeURIComponent(q)}`)).body.total;
    expect(await cards(UID)).toBe(1);
    expect(await cards('T236-UID')).toBe(0);
  });

  it('T236-20 reveal trả đủ các trường xin, ghi đúng một dòng nhật ký, no-store', async () => {
    const before = await logCount();
    const r = await fetch(
      `http://127.0.0.1:${h.server.port}/api/admin/v1/users/${driver.id}/pii-reveal`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${h.adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: ['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids'],
          reason: `  ${REASON}  `,
        }),
      },
    );
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const body = (await r.json()) as any;
    expect(body).toEqual({
      driver_id: driver.id,
      full_name: NAME,
      email: EMAIL,
      phone_number: PHONE,
      plate_numbers: [{ vehicle_id: vehicleId, plate_number: PLATE, removed_at: null }],
      rfid_uids: [{ card_id: cardId, card_identifier: UID }],
      access_log: { id: expect.any(String), created_at: expect.any(String) },
    });
    expect(await logCount()).toBe(before + 1);
    expect(
      await q(
        'SELECT admin_user_id::text AS a, driver_user_id::text AS d, fields, reason FROM pii_access_log WHERE id=$1',
        [body.access_log.id],
      ),
    ).toEqual([
      {
        a: h.adminId,
        d: driver.id,
        fields: ['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids'],
        reason: REASON,
      },
    ]);
    // Chỉ trả đúng trường được xin.
    const one = await reveal({ fields: ['email'], reason: REASON });
    expect(Object.keys(one.body).sort()).toEqual(['access_log', 'driver_id', 'email']);
  });

  it('T236-21 lý do thiếu / ngắn, fields rỗng / lạ / lặp → 400 và không ghi nhật ký', async () => {
    const before = await logCount();
    for (const body of [
      { fields: ['email'] },
      { fields: ['email'], reason: '   ngắn quá   ' },
      { fields: ['email'], reason: 'x'.repeat(501) },
      { fields: ['email'], reason: 42 },
      { fields: [], reason: REASON },
      { fields: ['address'], reason: REASON },
      { fields: ['email', 'email'], reason: REASON },
      { fields: 'email', reason: REASON },
      { fields: ['email'], reason: REASON, extra: 1 },
      {},
    ]) {
      const r = await reveal(body);
      expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
    }
    expect(
      (
        await h.call('POST', `/admin/v1/users/${driver.id}/pii-reveal?x=1`, h.adminToken, {
          fields: ['email'],
          reason: REASON,
        })
      ).status,
    ).toBe(400);
    expect(await logCount()).toBe(before);
  });

  it('T236-22 role: Operator / tài xế → 403, không token → 401, không phải tài xế → 404', async () => {
    const before = await logCount();
    const body = { fields: ['email'], reason: REASON };
    const log = `/admin/v1/users/${driver.id}/pii-access-log`;
    expect((await reveal(body, driver.id, h.staffToken)).status).toBe(403);
    expect((await h.call('GET', log, h.staffToken)).status).toBe(403);
    expect((await reveal(body, driver.id, driver.access)).status).toBe(403);
    expect((await h.call('GET', log, driver.access)).status).toBe(403);
    expect(
      (await h.call('POST', `/admin/v1/users/${driver.id}/pii-reveal`, undefined, body)).status,
    ).toBe(401);
    expect((await h.call('GET', log)).status).toBe(401);
    for (const id of [h.staffId, h.adminId, '999999']) {
      expect((await reveal(body, id)).status).toBe(404);
      expect((await admin('GET', `/admin/v1/users/${id}/pii-access-log`)).status).toBe(404);
    }
    expect((await admin('GET', `/admin/v1/users/${driver.id}/pii-reveal`)).status).toBe(405);
    expect(await logCount()).toBe(before);
  });

  it('T236-23 nhật ký xem: mới nhất trước, phân trang, admin / fields / reason', async () => {
    await reveal({ fields: ['rfid_uids'], reason: 'Lần xem thứ ba của T236' }, other.id);
    await reveal(
      { fields: ['phone_number'], reason: 'Lần xem mới nhất T236' },
      other.id,
      h.admin2Token,
    );
    const p1 = await admin('GET', `/admin/v1/users/${other.id}/pii-access-log?page_size=1`);
    expect(p1.status).toBe(200);
    expect(p1.body).toMatchObject({ total: 2, page: 1, page_size: 1 });
    expect(p1.body.items).toEqual([
      {
        id: expect.any(String),
        admin: { id: h.admin2Id, email: 'admin2@t236.test' },
        fields: ['phone_number'],
        reason: 'Lần xem mới nhất T236',
        created_at: expect.any(String),
      },
    ]);
    const p2 = await admin('GET', `/admin/v1/users/${other.id}/pii-access-log?page=2&page_size=1`);
    expect(p2.body.items.map((i: any) => i.fields)).toEqual([['rfid_uids']]);
    const mine = await admin('GET', `/admin/v1/users/${driver.id}/pii-access-log`);
    expect(mine.body.total).toBe(2);
    expect(mine.body.items.map((i: any) => i.fields)).toEqual([
      ['email'],
      ['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids'],
    ]);
    for (const qs of ['?page=0', '?page_size=101', '?x=1', '?page=1&page=2'])
      expect((await admin('GET', `/admin/v1/users/${other.id}/pii-access-log${qs}`)).status).toBe(
        400,
      );
  });
});
