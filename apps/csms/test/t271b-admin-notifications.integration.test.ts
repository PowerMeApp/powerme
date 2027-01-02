/**
 * T271-B — `GET /api/admin/v1/sessions/{id}/notifications` qua HTTP thật (ConsoleServer + RolesGuard):
 * đủ dòng, theo thời gian, 401/403/404/405/400, không lộ email / mã Firebase / provider_message_id.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const databaseUrl = process.env['DATABASE_URL'];
const describeDb = databaseUrl ? describe : describe.skip;

describeDb('T271-B: Admin tra cứu thông báo của phiên', () => {
  let db: Db;
  let api: Awaited<ReturnType<typeof startAdminConsole>>;
  let session = '';
  let empty = '';
  let device = '';
  const email = 'tai-xe-271b@mail.powerme-test-domain.vn';
  const fid = `fid-${randomUUID()}`;
  const providerId = 'projects/powerme/messages/0:secret-271b';
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];
  const path = (id: string) => `/admin/v1/sessions/${id}/notifications`;

  beforeAll(async () => {
    db = createDb(databaseUrl!);
    await resetAndMigrate(db.$client);
    api = await startAdminConsole(db, 't271b');
    const [site] = await q('SELECT id::text FROM sites WHERE site_code=$1', ['t271b-1']);
    const [driver] = await q(
      "INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id::text",
      [email],
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      driver!.id,
    ]);
    const [made] = await q(
      `WITH p AS (
         INSERT INTO charge_points(serial_number,site_id,lifecycle) VALUES('T271B-CP',$1,'in_service')
         RETURNING id
       ), c AS (
         INSERT INTO connectors(charge_point_id,connector_no)
         SELECT id,n FROM p, generate_series(1,2) n RETURNING id,charge_point_id,connector_no
       ), s AS (
         INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,
           payment_mode,status,meter_start_wh,cp_started_at,received_started_at,received_stopped_at,
           driver_id)
         SELECT 271000 + connector_no,charge_point_id,id,connector_no,'CARD271B','rfid',
           'csms_billed','closed',0,now() - interval '1 hour',now() - interval '1 hour',
           now() - interval '30 minutes',$2
         FROM c RETURNING id::text,connector_no
       )
       SELECT (SELECT id FROM s WHERE connector_no=1) AS own,
              (SELECT id FROM s WHERE connector_no=2) AS empty`,
      [site!.id, driver!.id],
    );
    session = made!.own;
    empty = made!.empty;
    const [d] = await q(
      `INSERT INTO driver_push_devices(driver_id,login_session_id,token_version,registration_kind,
         registration_id,platform) VALUES($1,$2,0,'fid',$3,'android') RETURNING id::text`,
      [driver!.id, randomUUID(), fid],
    );
    device = d!.id;
    const episode = new Date(Date.now() - 3_600_000);
    const row = (o: {
      kind: string;
      channel: 'push' | 'email';
      created: number;
      status: string;
      reason?: string | null;
      notice: number;
    }) =>
      q(
        `INSERT INTO session_notifications(session_id,driver_id,kind,episode_at,notice_at,channel,
           device_id,title,body,status,status_reason,expires_at,attempt_count,sent_at,
           provider_message_id,created_at)
         VALUES($1,$2,$3,$4,now() - $5 * interval '1 minute',$6,$7,'Tiêu đề','Nội dung',$8,$9,
           now() + interval '1 hour',$10,$11,$12,now() - $13 * interval '1 minute')`,
        [
          session,
          driver!.id,
          o.kind,
          episode,
          o.notice,
          o.channel,
          o.channel === 'push' ? device : null,
          o.status,
          o.reason ?? null,
          o.status === 'pending' ? 0 : 1,
          o.status === 'sent' ? new Date() : null,
          o.status === 'sent' ? providerId : null,
          o.created,
        ],
      );
    // Chèn lệch thứ tự để kiểm sắp theo created_at.
    await row({
      kind: 'idle_fee_started',
      channel: 'push',
      created: 10,
      status: 'cancelled',
      reason: 'connector_released',
      notice: 10,
    });
    await row({ kind: 'charging_ended', channel: 'push', created: 30, status: 'sent', notice: 30 });
    await row({
      kind: 'charging_ended',
      channel: 'email',
      created: 29,
      status: 'failed',
      reason: 'mail_unavailable',
      notice: 30,
    });
    await row({
      kind: 'idle_grace_ending',
      channel: 'push',
      created: 20,
      status: 'pending',
      reason: 'fcm_unavailable',
      notice: 12,
    });
  });
  afterAll(async () => {
    await api?.stop();
    await db?.$client.end();
  });

  it('Admin: đủ dòng theo thời gian, đủ trường, không lộ email / mã Firebase / provider id', async () => {
    const r = await api.call('GET', path(session), api.adminToken);
    expect(r.status).toBe(200);
    expect(r.body.items.map((x: any) => [x.kind, x.channel, x.status, x.status_reason])).toEqual([
      ['charging_ended', 'push', 'sent', null],
      ['charging_ended', 'email', 'failed', 'mail_unavailable'],
      ['idle_grace_ending', 'push', 'pending', 'fcm_unavailable'],
      ['idle_fee_started', 'push', 'cancelled', 'connector_released'],
    ]);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(
      [
        'id',
        'kind',
        'channel',
        'title',
        'body',
        'notice_at',
        'episode_at',
        'status',
        'status_reason',
        'attempt_count',
        'sent_at',
        'created_at',
        'device_id',
        'platform',
      ].sort(),
    );
    expect(r.body.items[0]).toMatchObject({
      device_id: device,
      platform: 'android',
      attempt_count: 1,
      title: 'Tiêu đề',
    });
    expect(r.body.items[0].sent_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(r.body.items[0].notice_at).toMatch(/Z$/);
    expect(r.body.items[1]).toMatchObject({ device_id: null, platform: null, sent_at: null });
    const text = JSON.stringify(r.body);
    for (const secret of [email, fid, providerId, 'registration_id', 'provider_message_id'])
      expect(text).not.toContain(secret);
  });

  it('phiên không có thông báo → 200 rỗng; phiên không có → 404', async () => {
    expect(await api.call('GET', path(empty), api.adminToken)).toEqual({
      status: 200,
      body: { items: [] },
    });
    const missing = await api.call('GET', path('999999999'), api.adminToken);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('not_found');
  });

  it('401 không token, 403 Operator, 405 sai phương thức, 400 có query', async () => {
    expect((await api.call('GET', path(session))).status).toBe(401);
    const staff = await api.call('GET', path(session), api.staffToken);
    expect(staff.status).toBe(403);
    expect(JSON.stringify(staff.body)).not.toContain('Tiêu đề');
    const post = await api.call('POST', path(session), api.adminToken, {});
    expect(post.status).toBe(405);
    expect((await api.call('GET', `${path(session)}?page=2`, api.adminToken)).status).toBe(400);
    // Không có route Operator tương ứng.
    expect(
      (await api.call('GET', `/operator/v1/sessions/${session}/notifications`, api.staffToken))
        .status,
    ).toBe(404);
  });
});
