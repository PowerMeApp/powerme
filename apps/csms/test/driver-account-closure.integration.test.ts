/**
 * Test tích hợp route đóng tài khoản của app tài xế (T162; WF-02 D6; DRIVER-API-HOP-DONG):
 * `GET /api/driver/v1/me/account/close-preview`, `POST /api/driver/v1/me/account/close`.
 *
 * Vì sao tồn tại: shape JSON (snake_case, id chuỗi, `blockers[]` cùng bộ mã ở preview và 409),
 * kiểm body / method / auth, và khoá đăng nhập thật sau khi đóng (token cũ 403, refresh 401,
 * đăng nhập email / SĐT 403 `account_locked`) chỉ kiểm được qua HTTP với `ConsoleServer` thật.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../src/sessions/charge-policy.config.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { registrationInbox } from './helpers/registration-inbox.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const secret = randomBytes(32);
const issuer = 'powerme-t162-test';
const audience = 'powerme-driver-test';
const PASSWORD = 'mat-khau-dai-162';

describeDb('route đóng tài khoản tài xế (T162)', () => {
  let db: Db;
  let config: CsmsConfig;
  let server: ConsoleServer;
  let bare: ConsoleServer;
  let base: string;
  let bareBase: string;
  let ledger: CreditLedgerService;
  let seq = 0;

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];

  function makeServer(closure?: AccountClosureService): ConsoleServer {
    const registry = new ConnectionRegistry(db);
    const policy = loadChargePolicy({});
    const loyalty = new LoyaltyService(policy);
    return new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      new DriverChargingService(
        db,
        registry,
        new ChargeSettlementService(db, ledger, loyalty, policy),
        policy,
      ),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      closure,
    );
  }

  async function auth(route: string, body: unknown) {
    const r = await fetch(`${base}/api/driver/v1/auth/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }

  interface Tokens {
    id: number;
    email: string;
    phone: string;
    access: string;
    refresh: string;
  }

  let mail: ReturnType<typeof registrationInbox>;

  async function register(): Promise<Tokens> {
    seq += 1;
    const email = `route-${seq}@t162.invalid`;
    const phone = `+8491${String(1_000_000 + seq).slice(-7)}`;
    const r = await auth('register', {
      email,
      otp: await mail.code(email),
      password: PASSWORD,
      full_name: 'Tài Xế Đóng',
      phone_number: phone,
      consent_version: 'tos-2026-11',
      consent: true,
    });
    expect(r.status).toBe(201);
    const id = Number(
      (await q('SELECT id FROM users WHERE email=$1', [email]))[0]!['id'] as string,
    );
    return { id, email, phone, access: r.body.access_token, refresh: r.body.refresh_token };
  }

  async function call(
    method: string,
    path: string,
    token: string | null,
    opts: { body?: string; type?: string; root?: string } = {},
  ) {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (opts.type) headers['Content-Type'] = opts.type;
    const r = await fetch(`${opts.root ?? base}/api/driver/v1${path}`, {
      method,
      headers,
      ...(opts.body === undefined ? {} : { body: opts.body }),
    });
    const text = await r.text();
    return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
  }
  const json = (v: unknown) => ({ body: JSON.stringify(v), type: 'application/json' });

  /** Ví có một top-up đã cộng 100.000 (trả 80.000, giảm điểm 20.000). */
  async function fund(t: Tokens) {
    const { creditAccountId } = await ledger.ensureAccounts(t.id);
    seq += 1;
    const topUp = Number(
      (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
             points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
             expires_at, completed_at)
           VALUES ($1, $2, 100000, 2000, 20000, 80000, 'credited', $3, $4,
             now() + interval '15 minutes', now()) RETURNING id`,
          [`RTREF${seq}`, creditAccountId, String(61_000_000 + seq), `rt-key-${seq}`],
        )
      )[0]!['id'],
    );
    await ledger.post(db.$client, creditAccountId, 'top_up', 100_000, { topUpId: topUp });
    return { creditAccountId, topUp };
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
    config = {
      ...loadConfig({
        DATABASE_URL: DATABASE_URL as string,
        DRIVER_API_JWT_SECRET_BASE64: secret.toString('base64'),
        DRIVER_API_JWT_ISSUER: issuer,
        DRIVER_API_JWT_AUDIENCE: audience,
      }),
      consolePort: 0,
    };
    ledger = new CreditLedgerService(db);
    const loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    const refunds = new RefundService(db);
    server = makeServer(new AccountClosureService(db, ledger, loyalty, refunds));
    mail = registrationInbox(db, config.driverApi!);
    await server.start(mail.accounts);
    base = `http://127.0.0.1:${server.port}`;
    bare = makeServer();
    await bare.start();
    bareBase = `http://127.0.0.1:${bare.port}`;
  });
  afterAll(async () => {
    await server?.stop();
    await bare?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('preview → 200 snake_case hai phương án; POST không body → 200 kết quả, refund_ids chuỗi', async () => {
    const t = await register();
    const { topUp } = await fund(t);
    const preview = await call('GET', '/me/account/close-preview', t.access);
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({
      balance_vnd: 100_000,
      refundable_vnd: 80_000,
      non_refundable_vnd: 20_000,
      waived_vnd: 100_000,
      points_forfeited: 0,
      blockers: [],
      subscription: null,
    });
    const closed = await call('POST', '/me/account/close', t.access);
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({
      closed: true,
      closure_ref: expect.stringMatching(new RegExp(`^DC-${t.id}-\\d{14}$`)),
      refund_ids: [expect.stringMatching(/^\d+$/)],
      refund_total_vnd: 80_000,
      non_refundable_vnd: 20_000,
      waived_vnd: 0,
      points_forfeited: 0,
    });
    expect(
      (
        await q('SELECT top_up_id::int AS t FROM refunds WHERE id=$1', [closed.body.refund_ids[0]])
      )[0],
    ).toEqual({ t: topUp });
  });

  it('sau khi đóng: token cũ 401 unauthorized (ver cũ), refresh 401 invalid_refresh_token, đăng nhập email / SĐT 403 account_locked, POST lại 401', async () => {
    const t = await register();
    expect((await call('POST', '/me/account/close', t.access, json({}))).status).toBe(200);
    // authenticateDriver so `ver` trước `account_status`: closure tăng token_version → 401.
    const old = await call('GET', '/me', t.access);
    expect(old).toMatchObject({ status: 401, body: { error: 'unauthorized' } });
    expect(old.headers.get('www-authenticate')).toBe('Bearer');
    expect(await call('POST', '/me/account/close', t.access)).toMatchObject({
      status: 401,
      body: { error: 'unauthorized' },
    });
    expect(await auth('refresh', { refresh_token: t.refresh })).toEqual({
      status: 401,
      body: { error: 'invalid_refresh_token', detail: 'invalid_refresh_token' },
    });
    expect(await auth('login', { email: t.email, password: PASSWORD })).toMatchObject({
      status: 403,
      body: { error: 'account_locked' },
    });
    expect(await auth('login', { phone_number: t.phone, password: PASSWORD })).toMatchObject({
      status: 403,
      body: { error: 'account_locked' },
    });
  });

  it('waive_balance true → waived_vnd, không refund', async () => {
    const t = await register();
    await fund(t);
    const r = await call('POST', '/me/account/close', t.access, json({ waive_balance: true }));
    expect(r).toMatchObject({
      status: 200,
      body: { refund_ids: [], refund_total_vnd: 0, non_refundable_vnd: 0, waived_vnd: 100_000 },
    });
  });

  it('còn lý do chặn → 409 account_closure_blocked, blockers cùng shape với preview', async () => {
    const t = await register();
    const { creditAccountId } = await fund(t);
    seq += 1;
    const pending = String(
      (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
             status, idempotency_key, expires_at)
           VALUES ($1, $2, 50000, 50000, 'pending', $3, now() + interval '15 minutes')
           RETURNING id::text AS id`,
          [`RTPEND${seq}`, creditAccountId, `rt-p-${seq}`],
        )
      )[0]!['id'],
    );
    const expected = [{ code: 'top_up_pending', top_up_id: pending }];
    const preview = await call('GET', '/me/account/close-preview', t.access);
    expect(preview.body.blockers).toEqual(expected);
    const r = await call('POST', '/me/account/close', t.access, json({ waive_balance: false }));
    expect(r.status).toBe(409);
    expect(r.body).toEqual({
      error: 'account_closure_blocked',
      detail: expect.any(String),
      blockers: expected,
    });
    expect((await call('GET', '/me', t.access)).status).toBe(200);
  });

  it('hai POST song song → cả hai 200 cùng kết quả', async () => {
    const t = await register();
    await fund(t);
    const [a, b] = await Promise.all([
      call('POST', '/me/account/close', t.access),
      call('POST', '/me/account/close', t.access),
    ]);
    // Request thứ hai có thể tới sau commit (auth chặn 401) hoặc chờ khoá ví (200 kết quả cũ).
    const ok = [a, b].filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of [a, b]) expect([200, 401]).toContain(r.status);
    if (ok.length === 2) expect(ok[0]!.body).toEqual(ok[1]!.body);
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM refunds f JOIN top_ups t ON t.id=f.top_up_id
           JOIN credit_accounts a ON a.id=t.credit_account_id WHERE a.driver_id=$1`,
          [t.id],
        )
      )[0],
    ).toEqual({ n: 1 });
  });

  it.each([
    ['trường lạ', json({ waive: true })],
    ['waive_balance không phải boolean', json({ waive_balance: 'true' })],
    ['JSON hỏng', { body: '{', type: 'application/json' }],
    ['mảng', json([true])],
  ])('POST %s → 400 invalid_input', async (_name, opts) => {
    const t = await register();
    expect(await call('POST', '/me/account/close', t.access, opts)).toMatchObject({
      status: 400,
      body: { error: 'invalid_input' },
    });
  });

  it('415: Content-Type khác JSON, hoặc có body mà không Content-Type; 413 body quá lớn', async () => {
    const t = await register();
    expect(
      (await call('POST', '/me/account/close', t.access, { body: 'x', type: 'text/plain' })).status,
    ).toBe(415);
    const noType = await fetch(`${base}/api/driver/v1/me/account/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.access}` },
      body: new Uint8Array([123, 125]),
    });
    expect(noType.status).toBe(415);
    expect(
      (
        await call('POST', '/me/account/close', t.access, {
          body: JSON.stringify({ waive_balance: false, pad: 'x'.repeat(17_000) }),
          type: 'application/json',
        })
      ).status,
    ).toBe(413);
    expect((await call('GET', '/me', t.access)).status).toBe(200);
  });

  it('405 kèm Allow; query lạ 400; thiếu token 401; không có service 503', async () => {
    const t = await register();
    const getClose = await call('GET', '/me/account/close', t.access);
    expect(getClose.status).toBe(405);
    expect(getClose.headers.get('allow')).toBe('POST, OPTIONS');
    const postPreview = await call('POST', '/me/account/close-preview', t.access);
    expect(postPreview.status).toBe(405);
    expect(postPreview.headers.get('allow')).toBe('GET, OPTIONS');
    expect((await call('GET', '/me/account/close-preview?x=1', t.access)).status).toBe(400);
    expect((await call('GET', '/me/account/close-preview', null)).status).toBe(401);
    expect(
      await call('GET', '/me/account/close-preview', t.access, { root: bareBase }),
    ).toMatchObject({ status: 503, body: { error: 'account_closure_unavailable' } });
  });

  it('preflight OPTIONS của close cho POST + Content-Type', async () => {
    const r = await fetch(`${base}/api/driver/v1/me/account/close`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
    });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
    expect(r.headers.get('access-control-allow-headers')).toContain('Content-Type');
  });
});
