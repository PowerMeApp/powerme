/**
 * T271-A — đăng ký / thu hồi thiết bị nhận push qua HTTP thật (`createDriverListener`) + Postgres.
 * `PUT|DELETE /api/driver/v1/me/push-device`, `POST /auth/logout`, `POST /me/logout-all`.
 * Hàng đợi gửi và "thiết bị đã thu hồi thì dòng đang chờ thành cancelled" ở
 * `t271-notification-queue.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { createDb, type Db } from '../src/db/db.module.js';
import type { DriverApiConfig } from '../src/driver/driver-auth.js';
import { createDriverListener } from '../src/driver/driver.http.js';
import { MAX_ACTIVE_DEVICES } from '../src/notifications/push-devices.js';
import type { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { notificationFixture, type NotificationFixture } from './helpers/notification-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const secret = randomBytes(32);
const API: DriverApiConfig = {
  secret,
  issuer: 'powerme-t271-test',
  audience: 'powerme-driver-test',
  devAuth: false,
};
const PATH = '/api/driver/v1/me/push-device';

interface Login {
  driver: number;
  sid: string;
  ver: number;
}

describeDb('T271-A: thiết bị nhận push của tài xế', () => {
  let db: Db;
  let server: Server;
  let base: string;
  let f: NotificationFixture;
  let n = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const code = () => `fid-${++n}-${randomBytes(6).toString('hex')}`;

  async function access(l: Login): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ role: 'driver', ver: l.ver, sid: l.sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(l.driver))
      .setIssuer(API.issuer!)
      .setAudience(API.audience!)
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(secret);
  }
  async function refresh(l: Login): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ token_use: 'refresh', ver: l.ver })
      .setProtectedHeader({ alg: 'HS256', typ: 'refresh+jwt' })
      .setSubject(String(l.driver))
      .setIssuer(API.issuer!)
      .setAudience(API.audience!)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .setJti(l.sid)
      .sign(secret);
  }
  const login = (driver: number): Login => ({ driver, sid: randomUUID(), ver: 0 });

  async function call(
    l: Login | null,
    method: string,
    body?: unknown,
    o: { path?: string; type?: string | null } = {},
  ) {
    const headers: Record<string, string> = {};
    if (l) headers['authorization'] = `Bearer ${await access(l)}`;
    if (body !== undefined && o.type !== null)
      headers['content-type'] = o.type ?? 'application/json';
    const r = await fetch(`${base}${o.path ?? PATH}`, {
      method,
      headers,
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: r.status, allow: r.headers.get('allow'), text: await r.text() };
  }
  const put = (l: Login, registrationId: string, kind = 'fid') =>
    call(l, 'PUT', {
      registration_kind: kind,
      registration_id: registrationId,
      platform: 'android',
    });
  const devices = (driver: number) =>
    q(
      `SELECT id::int, login_session_id::text AS sid, registration_id, registration_kind,
         token_version, revoked_reason, last_seen_at
       FROM driver_push_devices WHERE driver_id=$1 ORDER BY id`,
      [driver],
    );
  const active = async (driver: number) =>
    (await devices(driver)).filter((d) => d['registration_id'] !== null);

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    f = notificationFixture(db.$client, 'T271D');
    server = createServer(createDriverListener(db, {} as DriverChargingService, API));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await db?.$client.end();
  });

  it('PUT lặp lại cùng mã, cùng sid → một dòng, chỉ cập nhật last_seen_at', async () => {
    const l = login(await f.driver());
    const c = code();
    expect((await put(l, c)).status).toBe(204);
    const [first] = await devices(l.driver);
    expect(first).toMatchObject({ sid: l.sid, registration_id: c, token_version: 0 });
    await new Promise((r) => setTimeout(r, 20));
    expect((await put(l, c)).status).toBe(204);
    const rows = await devices(l.driver);
    expect(rows).toHaveLength(1);
    expect((rows[0]!['last_seen_at'] as Date).getTime()).toBeGreaterThan(
      (first!['last_seen_at'] as Date).getTime(),
    );
  });

  it('mã mới của cùng sid thay mã cũ (replaced); token cũ dùng trường token', async () => {
    const l = login(await f.driver());
    const [a, b] = [code(), code()];
    await put(l, a);
    expect((await put(l, b, 'token')).status).toBe(204);
    expect(await devices(l.driver)).toMatchObject([
      { registration_id: null, revoked_reason: 'replaced' },
      { registration_id: b, registration_kind: 'token', revoked_reason: null },
    ]);
  });

  it('hai phiên đăng nhập của cùng tài xế giữ hai thiết bị', async () => {
    const driver = await f.driver();
    await put(login(driver), code());
    await put(login(driver), code());
    expect(await active(driver)).toHaveLength(2);
  });

  it('đổi tài khoản trên cùng máy: mã chuyển sang người mới, push của người cũ bị cắt', async () => {
    const a = login(await f.driver('a'));
    const b = login(await f.driver('b'));
    const c = code();
    await put(a, c);
    expect((await put(b, c)).status).toBe(204);
    expect(await active(a.driver)).toEqual([]);
    expect((await devices(a.driver))[0]).toMatchObject({ revoked_reason: 'replaced' });
    expect(await active(b.driver)).toMatchObject([{ registration_id: c, sid: b.sid }]);
    // Đăng nhập lại cùng tài khoản trên máy đó (sid mới) cũng tạo dòng mới.
    const b2 = { ...b, sid: randomUUID() };
    await put(b2, c);
    expect(await active(b.driver)).toMatchObject([{ registration_id: c, sid: b2.sid }]);
  });

  it('hai PUT song song không tạo trùng và không trả 500', async () => {
    const l = login(await f.driver());
    const c = code();
    const same = await Promise.all([put(l, c), put(l, c), put(l, c)]);
    expect(same.map((r) => r.status)).toEqual([204, 204, 204]);
    expect(await devices(l.driver)).toHaveLength(1);
    const diff = await Promise.all([put(l, code()), put(l, code()), put(l, code())]);
    expect(diff.map((r) => r.status)).toEqual([204, 204, 204]);
    expect(await active(l.driver)).toHaveLength(1);
    // Hai tài xế tranh cùng mã: mã chỉ còn ở một người.
    const a = login(await f.driver('a'));
    const b = login(await f.driver('b'));
    const x = code();
    const race = await Promise.all([put(a, x), put(b, x), put(a, x), put(b, x)]);
    expect(race.map((r) => r.status)).toEqual([204, 204, 204, 204]);
    const owners = (
      await q(`SELECT driver_id::int FROM driver_push_devices WHERE registration_id=$1`, [x])
    ).map((r) => r['driver_id']);
    expect(owners).toHaveLength(1);
  });

  it(`thiết bị thứ ${MAX_ACTIVE_DEVICES + 1} thu hồi dòng cũ nhất`, async () => {
    const driver = await f.driver();
    for (let i = 0; i <= MAX_ACTIVE_DEVICES; i++)
      expect((await put(login(driver), code())).status).toBe(204);
    const rows = await devices(driver);
    expect(rows.filter((d) => d['registration_id'] !== null)).toHaveLength(MAX_ACTIVE_DEVICES);
    expect(rows[0]).toMatchObject({ registration_id: null, revoked_reason: 'replaced' });
  });

  it('mã Firebase dài tối đa 1024 ký tự: 1024 ký tự ngẫu nhiên → 204, 1025 → 400', async () => {
    // Ngẫu nhiên để btree không nén được: UNIQUE chỉ chứa khoảng 2704 byte mỗi khoá.
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_:.-';
    const random = (len: number) =>
      Array.from(randomBytes(len), (b) => ALPHABET[b % ALPHABET.length]).join('');
    const l = login(await f.driver());
    const long = random(1024);
    expect((await put(l, long)).status).toBe(204);
    expect((await active(l.driver)).map((d) => d['registration_id'])).toEqual([long]);
    expect((await put(l, random(1025))).status).toBe(400);
    expect((await active(l.driver)).map((d) => d['registration_id'])).toEqual([long]);
  });

  it('body sai, method sai, query lạ, không đăng nhập', async () => {
    const l = login(await f.driver());
    const ok = { registration_kind: 'fid', registration_id: code(), platform: 'android' };
    const bad = [
      { ...ok, registration_kind: 'apns' },
      { ...ok, platform: 'ios' },
      { ...ok, registration_id: 'short' },
      { ...ok, registration_id: 'has space here' },
      { ...ok, registration_id: 12345678901 },
      { ...ok, extra: 1 },
      { registration_id: ok.registration_id, platform: 'android' },
    ];
    for (const body of bad) expect((await call(l, 'PUT', body)).status).toBe(400);
    expect((await call(l, 'PUT', '[1]')).status).toBe(400);
    expect((await call(l, 'PUT', '{')).status).toBe(400);
    expect((await call(l, 'PUT', ok, { type: 'text/plain' })).status).toBe(415);
    expect((await call(l, 'PUT', ok, { path: `${PATH}?x=1` })).status).toBe(400);
    const post = await call(l, 'POST', ok);
    expect(post).toMatchObject({ status: 405, allow: 'PUT, DELETE, OPTIONS' });
    expect((await call(l, 'GET')).status).toBe(405);
    expect((await call(null, 'PUT', ok)).status).toBe(401);
    expect((await call(null, 'DELETE')).status).toBe(401);
    expect(await devices(l.driver)).toEqual([]);
  });

  it('preflight OPTIONS cho phép PUT, DELETE kèm Content-Type', async () => {
    const r = await fetch(`${base}${PATH}`, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-methods')).toBe('PUT, DELETE, OPTIONS');
    expect(r.headers.get('access-control-allow-headers')).toContain('Content-Type');
  });

  it('DELETE thu hồi thiết bị của sid hiện tại; gọi lại vẫn 204; tài xế B không đụng được A', async () => {
    const a = login(await f.driver('a'));
    const a2 = login(a.driver);
    const b = { ...login(await f.driver('b')), sid: a.sid };
    await put(a, code());
    await put(a2, code());
    // B dùng đúng sid của A (giả mạo claim): chỉ đụng dòng của B, không có dòng nào.
    expect((await call(b, 'DELETE')).status).toBe(204);
    expect(await active(a.driver)).toHaveLength(2);
    expect((await call(a, 'DELETE')).status).toBe(204);
    expect((await call(a, 'DELETE')).status).toBe(204);
    const rows = await devices(a.driver);
    expect(rows.find((d) => d['sid'] === a.sid)).toMatchObject({
      registration_id: null,
      revoked_reason: 'app_request',
    });
    expect(rows.find((d) => d['sid'] === a2.sid)).toMatchObject({ revoked_reason: null });
  });

  it('logout chỉ thu hồi máy đó; logoutAll thu hồi hết', async () => {
    const driver = await f.driver();
    const [l1, l2, l3] = [login(driver), login(driver), login(driver)];
    for (const l of [l1, l2, l3]) await put(l, code());
    const r = await call(
      null,
      'POST',
      { refresh_token: await refresh(l1) },
      { path: '/api/driver/v1/auth/logout' },
    );
    expect(r.status).toBe(204);
    const after = await devices(driver);
    expect(after.find((d) => d['sid'] === l1.sid)).toMatchObject({ revoked_reason: 'logout' });
    expect(after.filter((d) => d['registration_id'] !== null)).toHaveLength(2);
    expect(
      (await call(l2, 'POST', undefined, { path: '/api/driver/v1/me/logout-all' })).status,
    ).toBe(204);
    const all = await devices(driver);
    expect(all.filter((d) => d['registration_id'] !== null)).toEqual([]);
    expect(all.filter((d) => d['revoked_reason'] === 'logout_all')).toHaveLength(2);
    // Token cũ (ver 0) đã chết: PUT lại bị từ chối.
    expect((await put(l3, code())).status).toBe(401);
  });
});
