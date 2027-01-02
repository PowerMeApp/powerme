/**
 * T228: harness dùng chung cho test route Admin tài khoản / trang khách hàng. Dựng `ConsoleServer`
 * THẬT với đủ dịch vụ billing như production (`topUps`, `eInvoices`, `refunds`, `loyalty` →
 * `ConsoleServer` → `createOperatorApiListener`), một Admin, một tài khoản Operator (có trạm) và
 * đăng ký tài xế qua Driver API (token có claim `ver`, như app). T233: thêm `CreditAdjustmentService`
 * (ngưỡng duyệt qua `options`) và hai Admin nữa để kiểm duyệt 4 mắt. T259: thêm
 * `SubscriptionService` và `AccountClosureService` (tài xế tự đóng tài khoản).
 */
import { registrationInbox } from './registration-inbox.js';
import { randomBytes } from 'node:crypto';
import type { BackgroundWorkRunner } from '../../src/billing/background-work.js';
import type { BackgroundWorkConfig } from '../../src/billing/background-work.config.js';
import { CreditAdjustmentService } from '../../src/billing/credit-adjustment.service.js';
import { DEFAULT_APPROVAL_THRESHOLD_VND } from '../../src/billing/credit-adjustment.config.js';
import { CreditLedgerService } from '../../src/billing/credit-ledger.service.js';
import type { EInvoiceProviderAdapter } from '../../src/billing/e-invoice-provider.js';
import { EInvoiceService } from '../../src/billing/e-invoice.service.js';
import { AccountClosureService } from '../../src/billing/account-closure.service.js';
import { LoyaltyService } from '../../src/billing/loyalty.service.js';
import { RefundService } from '../../src/billing/refund.service.js';
import { TopUpService } from '../../src/billing/top-up.service.js';
import { VnpayAdapter } from '../../src/billing/vnpay.adapter.js';
import { loadConfig, type CsmsConfig } from '../../src/config.js';
import { ConsoleCommands } from '../../src/console/console.commands.js';
import { ConsoleQueries } from '../../src/console/console.queries.js';
import { ConsoleServer } from '../../src/console/console.server.js';
import type { Db } from '../../src/db/db.module.js';
import { ConnectionRegistry } from '../../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../../src/sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../../src/sessions/charge-policy.config.js';
import { DriverChargingService } from '../../src/sessions/driver-charging.service.js';
import { hashChargePointPassword } from '../../src/stations/charge-point-credential.js';
import { SubscriptionService } from '../../src/subscriptions/subscription.service.js';

const PASSWORD = 'mat-khau-dashboard-228';
const WORK: BackgroundWorkConfig = {
  enabled: false,
  intervalMs: 60_000,
  batchSize: 20,
  leaseMs: 120_000,
};

export interface Reply {
  status: number;
  body: any;
}

export interface AdminConsole {
  server: ConsoleServer;
  ledger: CreditLedgerService;
  /** T259: gói thành viên, để test truyền `now`. */
  subscriptions: SubscriptionService;
  adminId: string;
  adminToken: string;
  staffId: string;
  staffToken: string;
  /** T233: Admin thứ hai / thứ ba (duyệt yêu cầu của Admin đầu, duyệt song song). */
  admin2Id: string;
  admin2Token: string;
  admin3Id: string;
  admin3Token: string;
  /** `path` sau `/api`, vd. `/admin/v1/users/1/close`. */
  call(
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  /** Đăng ký tài xế qua Driver API; trả id và access token. */
  registerDriver(): Promise<{ id: string; access: string }>;
  /** Một request Driver API bằng token tài xế (để kiểm token cũ sau khi đóng). */
  driverCall(path: string, token: string): Promise<Reply>;
  stop(): Promise<void>;
}

export interface AdminConsoleOptions {
  /** T233: `CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND`; mặc định như production (500.000). */
  creditAdjustmentThresholdVnd?: number;
}

export async function startAdminConsole(
  db: Db,
  tag: string,
  options: AdminConsoleOptions = {},
): Promise<AdminConsole> {
  const secret = randomBytes(32);
  const config: CsmsConfig = {
    ...loadConfig({
      DATABASE_URL: process.env['DATABASE_URL']!,
      DRIVER_API_JWT_SECRET_BASE64: secret.toString('base64'),
      DRIVER_API_JWT_ISSUER: `${tag}-app`,
      DRIVER_API_JWT_AUDIENCE: 'app',
    }),
    consolePort: 0,
    dashboardAuth: {
      secret: new Uint8Array(randomBytes(32)),
      issuer: tag,
      audience: 'dashboard',
    },
  };
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const hash = await hashChargePointPassword(PASSWORD);
  const adminId = (
    await q(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,'Admin T228','admin',$2)
       RETURNING id::text AS id`,
      [`admin@${tag}.test`, hash],
    )
  )[0].id as string;
  await q('INSERT INTO admins(user_id) VALUES($1)', [adminId]);
  const extraAdmin = async (n: number) => {
    const id = (
      await q(
        `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,'admin',$3)
         RETURNING id::text AS id`,
        [`admin${n}@${tag}.test`, `Admin ${n}`, hash],
      )
    )[0].id as string;
    await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
    return id;
  };
  const admin2Id = await extraAdmin(2);
  const admin3Id = await extraAdmin(3);
  const op = (
    await q(`INSERT INTO operators(tax_code,legal_name) VALUES($1,'T228 Operator') RETURNING id`, [
      '0400000228',
    ])
  )[0].id;
  const site = (
    await q(`INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,'S') RETURNING id`, [
      `${tag}-1`,
      op,
    ])
  )[0].id;
  const staffId = (
    await q(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,'Nhân viên','operator_staff',$2)
       RETURNING id::text AS id`,
      [`staff@${tag}.test`, hash],
    )
  )[0].id as string;
  await q(
    `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
    [staffId, op, site],
  );

  const runner = {
    register: () => undefined,
    kick: () => undefined,
  } as unknown as BackgroundWorkRunner;
  const ledger = new CreditLedgerService(db);
  const loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
  const eInvoices = new EInvoiceService(db, {} as EInvoiceProviderAdapter, runner, WORK);
  const refunds = new RefundService(db, eInvoices);
  const vnpay = new VnpayAdapter(
    {
      configured: true,
      tmnCode: 'TESTTMN1',
      hashSecret: 'TESTSECRETNOTREAL',
      payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
      returnUrl: 'http://localhost:3000/billing/vnpay/return',
    },
    { apiUrl: 'https://vnpay.test/api', serverIp: '127.0.0.1' },
    (async () => {
      throw new Error('no network in this test');
    }) as unknown as typeof fetch,
  );
  const topUps = new TopUpService(db, ledger, loyalty, vnpay, runner, WORK, eInvoices, refunds);
  const creditAdjustments = new CreditAdjustmentService(db, ledger, {
    approvalThresholdVnd: options.creditAdjustmentThresholdVnd ?? DEFAULT_APPROVAL_THRESHOLD_VND,
  });
  const subscriptions = new SubscriptionService(db, ledger);
  const registry = new ConnectionRegistry(db);
  const policy = loadChargePolicy({});
  // Driver API (đăng ký, token tài xế) cần DriverChargingService, như production.
  const charging = new DriverChargingService(
    db,
    registry,
    new ChargeSettlementService(db, ledger, loyalty, policy),
    policy,
  );
  // Thứ tự tham số như Nest tiêm (console.server.ts): loyalty, eInvoices, refunds là @Optional().
  const server = new ConsoleServer(
    config,
    new ConsoleQueries(db, config, registry),
    new ConsoleCommands(db, registry),
    db,
    charging,
    undefined,
    topUps,
    undefined,
    loyalty,
    eInvoices,
    refunds,
    new AccountClosureService(db, ledger, loyalty, refunds),
    undefined, // sessionCorrections
    undefined, // settlement
    creditAdjustments,
    undefined, // accountEmails
    subscriptions,
  );
  const mail = registrationInbox(db, config.driverApi!);
  await server.start(mail.accounts);
  const base = `http://127.0.0.1:${server.port}`;

  async function call(
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const r = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  const login = async (email: string) =>
    (await call('POST', '/auth/v1/login', undefined, { email, password: PASSWORD })).body
      .access_token as string;

  let seq = 0;
  return {
    server,
    ledger,
    subscriptions,
    adminId,
    adminToken: await login(`admin@${tag}.test`),
    staffId,
    staffToken: await login(`staff@${tag}.test`),
    admin2Id,
    admin2Token: await login(`admin2@${tag}.test`),
    admin3Id,
    admin3Token: await login(`admin3@${tag}.test`),
    call,
    async registerDriver() {
      seq += 1;
      const email = `driver-${seq}@${tag}.invalid`;
      const r = await call('POST', '/driver/v1/auth/register', undefined, {
        email,
        otp: await mail.code(email),
        password: 'mat-khau-tai-xe-228',
        full_name: `Tài Xế ${seq}`,
        phone_number: `+8492${String(1_000_000 + seq).slice(-7)}`,
        consent_version: 'tos-2026-11',
        consent: true,
      });
      if (r.status !== 201) throw new Error(`register ${r.status} ${JSON.stringify(r.body)}`);
      const id = (await q('SELECT id::text AS id FROM users WHERE email=$1', [email]))[0].id;
      return { id, access: r.body.access_token as string };
    },
    driverCall: (path, token) => call('GET', `/driver/v1${path}`, token),
    stop: () => server.stop(),
  };
}
