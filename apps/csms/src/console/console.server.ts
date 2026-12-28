/**
 * ConsoleServer — provider Nest mở cổng HTTP của bảng điều khiển bằng `node:http` thuần
 * (không @nestjs/platform-express, không thêm dependency), cùng kiểu vòng đời với OcppServer:
 * mở ở onModuleInit, đóng ở onModuleDestroy.
 *
 * CHƯA CÓ XÁC THỰC — xem console.http.ts. Vì vậy chỉ bind `config.consoleHost`
 * (mặc định 127.0.0.1). Tắt hẳn bằng CONSOLE_ENABLED=false. Nếu cổng bận, CSMS vẫn chạy và
 * chỉ log lỗi (console là phần phụ, không được kéo sập gateway OCPP).
 */
import type { DriverAccounts } from '../driver/driver-account.js';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { createServer, Server } from 'node:http';
import { createPublicPricingListener, PUBLIC_PRICING_PATH } from '../public-api/pricing.http.js';
import type { AddressInfo } from 'node:net';
import { CONFIG, CsmsConfig } from '../config.js';
import { ConsoleCommands } from './console.commands.js';
import { ConsoleError, createConsoleListener } from './console.http.js';
import { ConsoleQueries } from './console.queries.js';
import { AccountClosureService } from '../billing/account-closure.service.js';
import { CreditAdjustmentService } from '../billing/credit-adjustment.service.js';
import { LoyaltyService } from '../billing/loyalty.service.js';
import { EInvoiceService } from '../billing/e-invoice.service.js';
import { RefundService } from '../billing/refund.service.js';
import { SessionCorrectionService } from '../billing/session-correction.service.js';
import { TopUpService } from '../billing/top-up.service.js';
import { createVnpayListener, isVnpayPath } from '../billing/vnpay-ipn.http.js';
import { createDriverListener } from '../driver/driver.http.js';
import { AccountEmailService } from '../accounts/account-email.service.js';
import { createOperatorApiListener, OPERATOR_API_PATH } from '../operator-api/operator-api.http.js';
import { DB, Db } from '../db/db.module.js';
import { loadChargePolicy } from '../sessions/charge-policy.config.js';
import { ChargeSettlementService } from '../sessions/charge-settlement.service.js';
import { DriverChargingService } from '../sessions/driver-charging.service.js';
import { ChargePointOnboardingService } from '../stations/charge-point-onboarding.service.js';
import { FaultService } from '../stations/faults/fault.service.js';
import { attachTelemetry } from './telemetry.js';

@Injectable()
export class ConsoleServer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConsoleServer.name);
  private server: Server | null = null;
  private stopTelemetry?: () => void;

  constructor(
    @Inject(CONFIG) private readonly config: CsmsConfig,
    private readonly queries: ConsoleQueries,
    private readonly commands: ConsoleCommands,
    @Optional() @Inject(DB) private readonly db?: Db,
    @Optional() private readonly driver?: DriverChargingService,
    @Optional() private readonly onboarding?: ChargePointOnboardingService,
    /** T32 Phần 5: route top-up của tài xế (BillingModule). */
    @Optional() private readonly topUps?: TopUpService,
    /** FE-17: driver fault reports (UC-CHG-05) on the Driver API. */
    @Optional() private readonly faults?: FaultService,
    /** T149: điểm thưởng của tài xế (BillingModule). */
    @Optional() private readonly loyalty?: LoyaltyService,
    /** T32 Phần 10a: route Admin billing (retry hoá đơn) trên operator-api. */
    @Optional() private readonly eInvoices?: EInvoiceService,
    /** T32 hoàn tiền thủ công: route Admin ghi nhận hoàn (confirm / fail / redo). */
    @Optional() private readonly refunds?: RefundService,
    /** T162: tài xế đóng tài khoản (BillingModule). */
    @Optional() private readonly accountClosure?: AccountClosureService,
    /** T151: Admin sửa số tiền phiên (BillingModule). */
    @Optional() private readonly sessionCorrections?: SessionCorrectionService,
    /** T234: Price Simulator (OcppGatewayModule) — cùng đường tính giá của quyết toán. */
    @Optional() private readonly settlement?: ChargeSettlementService,
    /** T233: Admin điều chỉnh credit thủ công (BillingModule). */
    @Optional() private readonly creditAdjustments?: CreditAdjustmentService,
    /** ADR-0034 (AccountsModule): hàng đợi email tài khoản dashboard. */
    @Optional() private readonly accountEmails?: AccountEmailService,
  ) {}

  /** WF-05 (T119): the onboarding service, or 503 when this server was built without it (tests). */
  private onboardingService(): ChargePointOnboardingService {
    if (!this.onboarding) {
      throw new ConsoleError(503, 'onboarding_unavailable', 'Onboarding service not wired');
    }
    return this.onboarding;
  }

  /** Cổng thực tế đang nghe (khác config khi consolePort = 0); null nếu chưa mở. */
  get port(): number | null {
    const addr = this.server?.address();
    return addr && typeof addr === 'object' ? (addr as AddressInfo).port : null;
  }

  async onModuleInit(): Promise<void> {
    if (!this.config.consoleEnabled) {
      this.logger.log('Bảng điều khiển tắt (CONSOLE_ENABLED=false)');
      return;
    }
    await this.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  /** Public để test tích hợp bật console trên cổng ngẫu nhiên. Lỗi nghe cổng → log, không ném. */
  async start(accounts?: DriverAccounts): Promise<void> {
    // WP3: the shared port still hosts unauthenticated admin operations.
    if (
      !['127.0.0.1', '::1'].includes(this.config.consoleHost) &&
      !this.config.consoleAllowNonLoopback
    )
      throw new Error(
        'Console and Driver shared listener requires a loopback bind (or CONSOLE_ALLOW_NON_LOOPBACK=true behind a closed network)',
      );
    const admin = createConsoleListener(
      {
        health: () => this.queries.health(),
        stations: () => this.queries.stations(),
        sessions: (limit) => this.queries.sessions(limit),
        session: (id) => this.queries.session(id),
        reconciliation: (limit) => this.queries.reconciliation(limit),
        messages: (limit, after) => this.queries.messages(limit, after),
        summary: () => this.queries.summary(),
        disconnect: (serial) => this.commands.disconnect(serial),
        remoteStop: (id) => this.commands.remoteStop(id),
        faults: (filter, limit) => this.commands.faults(filter, limit),
        acknowledgeFault: (id) => this.commands.acknowledgeFault(id),
        resetFault: (id, type, force) => this.commands.resetFault(id, type, force),
        closeFault: (id) => this.commands.closeFault(id),
        unattributedQueue: (limit) => this.commands.unattributedQueue(limit),
        reviewQueue: (limit) => this.commands.reviewQueue(limit),
        assignUnattributed: (id, input) => this.commands.assignUnattributed(id, input),
        closeUnattributed: (id, input) => this.commands.closeUnattributed(id, input),
        resolveReview: (id, input) => this.commands.resolveReview(id, input),
        registerChargePoint: async (adminId, input) => {
          const r = await this.onboardingService().registerDevice(adminId, input);
          return {
            charge_point_id: r.chargePointId,
            serial_number: r.serialNumber,
            lifecycle: r.lifecycle,
          };
        },
        activateChargePoint: async (staffId, id) => {
          const r = await this.onboardingService().activate(staffId, id);
          return {
            charge_point_id: r.chargePointId,
            display_code: r.displayCode,
            lifecycle: r.lifecycle,
            ocpp_url: r.ocppUrl,
            identity: r.identity,
            password: r.password,
          };
        },
      },
      {
        adminUserId: this.config.consoleActorAdminId ?? null,
        staffUserId: this.config.consoleActorStaffId ?? null,
      },
    );
    const driver =
      this.db && this.driver
        ? createDriverListener(
            this.db,
            this.driver,
            this.config.driverApi ?? { devAuth: false },
            undefined,
            accounts,
            {
              topUps: this.topUps,
              faults: this.faults,
              loyalty: this.loyalty,
              eInvoices: this.eInvoices,
              accountClosure: this.accountClosure,
            },
          )
        : null;
    // FE-01a: /api/{auth,operator,admin}/v1 → operator-api (JWT, ADR-0018). Matched before the
    // console so `/api/admin/v1/*` never reaches the unauthenticated `/api/admin/*` routes.
    const chargePolicy = loadChargePolicy(process.env);
    const operatorApi = this.db
      ? createOperatorApiListener(
          this.db,
          this.config.dashboardAuth ?? {},
          this.config.driverApi ?? { devAuth: false },
          undefined,
          this.commands.faultActions,
          {
            thresholds: {
              staleAfterMs: chargePolicy.stationStaleAfterMs,
              offlineAfterMs: chargePolicy.stationOfflineAfterMs ?? 900_000,
            },
            registry: this.queries.registry,
            onboarding: this.onboarding,
            charging: this.driver,
            pricing: this.settlement,
          },
          // FE-12 (screen 23): the same service instances the console uses.
          { review: this.commands.review, unattributed: this.commands.unattributed },
          this.topUps && this.eInvoices && this.refunds
            ? {
                topUps: this.topUps,
                eInvoices: this.eInvoices,
                refunds: this.refunds,
                sessionCorrections: this.sessionCorrections,
                // T228: điểm của khách ở trang khách hàng Admin (admin-customers.ts).
                loyalty: this.loyalty,
                creditAdjustments: this.creditAdjustments,
              }
            : undefined,
          // ADR-0034: email tài khoản (chào mừng, đặt lại mật khẩu) gửi ngay sau COMMIT.
          this.accountEmails,
        )
      : null;
    // T32 Phần 6: /billing/vnpay/{ipn,return} công khai (chỉ dựa chữ ký VNPay). Mọi URL /billing…
    // khác trả 404 ở listener này, không bao giờ rơi vào console chưa xác thực.
    const vnpay = createVnpayListener(this.topUps);
    const publicPricing = createPublicPricingListener(this.config.driverApi?.trustProxy ?? false);
    const server = createServer((req, res) => {
      if (PUBLIC_PRICING_PATH.test(req.url ?? '')) {
        publicPricing(req, res);
        return;
      }
      if (isVnpayPath(req.url ?? '')) {
        vnpay(req, res);
        return;
      }
      if (OPERATOR_API_PATH.test(req.url ?? '')) {
        if (operatorApi) operatorApi(req, res);
        else {
          res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(
            JSON.stringify({ error: 'auth_unavailable', detail: 'Operator API unavailable' }),
          );
        }
      } else if (/^\/api\/driver(?:\/|\?|$)/.test(req.url ?? '')) {
        if (driver) driver(req, res);
        else {
          res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'auth_unavailable', detail: 'Driver API unavailable' }));
        }
      } else admin(req, res);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.config.consolePort, this.config.consoleHost, () => {
          server.off('error', reject);
          resolve();
        });
      });
    } catch (err) {
      this.logger.error(
        `không mở được bảng điều khiển ${this.config.consoleHost}:${this.config.consolePort}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    this.server = server;
    if (this.db) this.stopTelemetry = attachTelemetry(server, this.db, this.config);
    this.logger.log(
      `Bảng điều khiển http://${this.config.consoleHost}:${this.port} (demo, CHƯA có xác thực)`,
    );
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.stopTelemetry?.();
    this.stopTelemetry = undefined;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
