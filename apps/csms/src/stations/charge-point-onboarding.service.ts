/**
 * ChargePointOnboardingService — WF-05 "Onboard a charge point and bring it into service", back-end half.
 *
 * Why it exists: FR-09 / UC-OPS-01 (operator onboards a charge point and receives its credential) and
 * the registry part of FR-15 / UC-ADM-03 (Admin registers the serial first). Build spec: CD-5 and
 * SD-5a in Report 4 §3.6; AD-8 v2.0; STM-3 #1–#2.
 *
 *   registerDevice  Admin adds a serial to the device registry          → lifecycle `registered`
 *   onboard         Operator staff links it to one of THEIR sites,     → `awaiting_connection`
 *                   creates 1–2 connectors (`Unavailable`), gets the
 *                   Basic-auth credential once
 *
 * The actor is passed as a user id and resolved from the DB (role, operator), never trusted from
 * the request body: an operator can only onboard onto its own sites (FR-09 scoping, NFR security
 * "operators see only their own data"). Interim HTTP entry (T119): the console routes
 * `POST /api/admin/charge-points` and `POST /api/operator/charge-points/onboard`, acting as the
 * users in CONSOLE_ACTOR_*; the real controller + guard come with RolesGuard (T103).
 *
 * Not here (declared in the PR): audit-log table (rejections are logged with Logger.warn),
 * display-code province rules beyond the site-code prefix, disable/enable/decommission endpoints
 * (STM-3 #4–#6 exist in ChargePointLifecyclePolicy and are unit-tested).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, like, sql } from 'drizzle-orm';
import { CONFIG, CsmsConfig } from '../config.js';
import { DB, Db } from '../db/db.module.js';
import {
  chargePointModels,
  chargePoints,
  connectors,
  operatorStaff,
  sites,
  users,
} from '../db/schema/index.js';
import { generateChargePointPassword, hashChargePointPassword } from './charge-point-credential.js';
import {
  ChargePointLifecycle,
  ChargePointLifecyclePolicy,
} from './charge-point-lifecycle-policy.js';

export type OnboardingErrorCode =
  | 'invalid_input'
  | 'forbidden_role'
  | 'site_not_found'
  | 'site_of_other_operator'
  | 'serial_already_registered'
  | 'serial_not_registered'
  | 'already_onboarded'
  | 'unknown_model'
  | 'charge_point_not_found'
  | 'not_awaiting_connection';

/** HTTP status for each error (SD-5a: 403 / 409); used by the console routes (T119). */
export const ONBOARDING_ERROR_STATUS: Record<OnboardingErrorCode, 400 | 403 | 404 | 409> = {
  invalid_input: 400,
  forbidden_role: 403,
  site_not_found: 404,
  site_of_other_operator: 403,
  serial_already_registered: 409,
  serial_not_registered: 409,
  already_onboarded: 409,
  unknown_model: 400,
  charge_point_not_found: 404,
  not_awaiting_connection: 409,
};

export class OnboardingError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(
    readonly code: OnboardingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OnboardingError';
    this.status = ONBOARDING_ERROR_STATUS[code];
  }
}

export interface RegisterDeviceInput {
  serialNumber: string;
  model?: string | null;
  ratedPowerKw?: number | null;
  /**
   * QA-17: mã model trong `charge_point_models`. Có thì `model` = mã này, công suất lấy từ danh mục,
   * và onboard sinh súng theo model.
   */
  modelCode?: string;
}

/** Một dòng danh mục model (QA-17) — phần onboard cần. */
interface CatalogModel {
  id: number;
  code: string;
  displayPrefix: string;
  ratedPowerKw: string;
  connectorType: 'ccs2' | 'chademo' | 'gbt' | 'type2';
  connectorCount: number;
}

export interface ConnectorInput {
  connectorNo: number;
  connectorType?: 'ccs2' | 'chademo' | 'gbt' | 'type2';
  maxPowerKw?: number | null;
}

export interface OnboardInput {
  serialNumber: string;
  siteId: number;
  connectors: ConnectorInput[];
}

export interface OnboardResult {
  chargePointId: number;
  displayCode: string;
  lifecycle: ChargePointLifecycle;
  /** Where the charge point must connect: `{ocppBaseUrl}/{serialNumber}`. */
  ocppUrl: string;
  /** Basic-auth user name = OCPP identity = serial number. */
  identity: string;
  /** Basic-auth password, shown ONCE (only the hash is stored). */
  password: string;
}

/** OCPP identity rules: printable ASCII without ':' (it is also the Basic-auth user name). */
const SERIAL_RE = /^[A-Za-z0-9._-]{3,25}$/;

@Injectable()
export class ChargePointOnboardingService {
  private readonly logger = new Logger(ChargePointOnboardingService.name);
  private readonly policy = new ChargePointLifecyclePolicy();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: CsmsConfig,
  ) {}

  /** UC-ADM-03: Admin adds a serial to the registry (STM-3 #1). */
  async registerDevice(adminUserId: number, input: RegisterDeviceInput) {
    await this.requireRole(adminUserId, 'admin');
    const serialNumber = input.serialNumber?.trim() ?? '';
    if (!SERIAL_RE.test(serialNumber)) {
      throw new OnboardingError('invalid_input', 'serialNumber must be 3–25 chars [A-Za-z0-9._-]');
    }
    const lifecycle = this.policy.transition(null, 'REGISTER');
    let catalog: { id: number; code: string; ratedPowerKw: string } | undefined;
    if (input.modelCode !== undefined) {
      [catalog] = await this.db
        .select({
          id: chargePointModels.id,
          code: chargePointModels.code,
          ratedPowerKw: chargePointModels.ratedPowerKw,
        })
        .from(chargePointModels)
        .where(eq(chargePointModels.code, input.modelCode))
        .limit(1);
      if (!catalog)
        throw new OnboardingError(
          'unknown_model',
          `model ${input.modelCode} is not in the catalog`,
        );
    }
    const [row] = await this.db
      .insert(chargePoints)
      .values(
        catalog
          ? {
              serialNumber,
              model: catalog.code,
              modelId: catalog.id,
              ratedPowerKw: catalog.ratedPowerKw,
              lifecycle,
            }
          : {
              serialNumber,
              model: input.model ?? null,
              ratedPowerKw: input.ratedPowerKw == null ? null : String(input.ratedPowerKw),
              lifecycle,
            },
      )
      .onConflictDoNothing({ target: chargePoints.serialNumber })
      .returning({ id: chargePoints.id, lifecycle: chargePoints.lifecycle });
    if (!row) {
      throw new OnboardingError(
        'serial_already_registered',
        `${serialNumber} is already registered`,
      );
    }
    this.logger.log(`registry: ${serialNumber} registered by admin ${adminUserId}`);
    return { chargePointId: row.id, serialNumber, lifecycle: row.lifecycle };
  }

  /** UC-OPS-01 / SD-5a: operator staff onboard a registered charge point (STM-3 #2). */
  async onboard(staffUserId: number, input: OnboardInput): Promise<OnboardResult> {
    const operatorId = await this.operatorOf(staffUserId);
    const serialNumber = input.serialNumber?.trim() ?? '';
    // QA-17: danh sách rỗng chỉ hợp lệ với trụ đăng ký theo model (kiểm trong transaction).
    if (!Array.isArray(input.connectors)) this.validateConnectors(input.connectors);
    else if (input.connectors.length > 0) this.validateConnectors(input.connectors);

    const [site] = await this.db
      .select({ id: sites.id, operatorId: sites.operatorId, siteCode: sites.siteCode })
      .from(sites)
      .where(eq(sites.id, input.siteId))
      .limit(1);
    if (!site) {
      this.reject(staffUserId, serialNumber, 'site_not_found');
      throw new OnboardingError('site_not_found', `site ${input.siteId} does not exist`);
    }
    if (site.operatorId !== operatorId) {
      this.reject(staffUserId, serialNumber, 'site_of_other_operator');
      throw new OnboardingError('site_of_other_operator', 'site belongs to another operator');
    }

    const password = generateChargePointPassword();
    const passwordHash = await hashChargePointPassword(password);

    const result = await this.db
      .transaction(async (tx) => {
        // Row lock: two staff onboarding the same serial at once → the second sees awaiting_connection.
        const [cp] = await tx
          .select({
            id: chargePoints.id,
            lifecycle: chargePoints.lifecycle,
            model: chargePoints.model,
            modelId: chargePoints.modelId,
          })
          .from(chargePoints)
          .where(eq(chargePoints.serialNumber, serialNumber))
          .for('update')
          .limit(1);
        if (!cp) {
          throw new OnboardingError(
            'serial_not_registered',
            `${serialNumber} is not in the registry`,
          );
        }
        if (!this.policy.canApply(cp.lifecycle, 'ONBOARD')) {
          throw new OnboardingError(
            'already_onboarded',
            `${serialNumber} is ${cp.lifecycle}, only a registered charge point can be onboarded`,
          );
        }
        const catalog = cp.modelId === null ? null : await this.catalogModel(tx, cp.modelId);
        const list = catalog
          ? this.connectorsFromModel(catalog, input.connectors)
          : (this.validateConnectors(input.connectors), input.connectors);
        const lifecycle = this.policy.transition(cp.lifecycle, 'ONBOARD');
        const displayCode = await this.nextDisplayCode(
          tx,
          catalog ? catalog.displayPrefix : cp.model,
          site.siteCode,
        );
        await tx
          .update(chargePoints)
          .set({
            siteId: site.id,
            lifecycle,
            displayCode,
            basicAuthPasswordHash: passwordHash,
            updatedAt: new Date(),
          })
          .where(eq(chargePoints.id, cp.id));
        await tx.insert(connectors).values(
          list.map((c) => ({
            chargePointId: cp.id,
            connectorNo: c.connectorNo,
            connectorType: c.connectorType ?? 'ccs2',
            maxPowerKw: c.maxPowerKw == null ? null : String(c.maxPowerKw),
            status: 'Unavailable' as const,
          })),
        );
        return { chargePointId: cp.id, displayCode, lifecycle };
      })
      .catch((err: unknown) => {
        if (err instanceof OnboardingError) this.reject(staffUserId, serialNumber, err.code);
        throw err;
      });

    this.logger.log(
      `onboard: ${serialNumber} → site ${site.siteCode} (${result.displayCode}) by staff ${staffUserId}`,
    );
    return {
      ...result,
      ocppUrl: `${this.ocppBaseUrl()}/${serialNumber}`,
      identity: serialNumber,
      password,
    };
  }

  /**
   * A new Basic-auth password for an onboarded charge point that has not connected yet (the one
   * shown at onboarding was lost, or the demo needs to start it again). Only the caller's own
   * Operator, only `awaiting_connection`: a charge point in service keeps its credential.
   */
  async reissueCredential(staffUserId: number, chargePointId: number): Promise<OnboardResult> {
    const operatorId = await this.operatorOf(staffUserId);
    const password = generateChargePointPassword();
    const passwordHash = await hashChargePointPassword(password);
    const cp = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: chargePoints.id,
          serialNumber: chargePoints.serialNumber,
          displayCode: chargePoints.displayCode,
          lifecycle: chargePoints.lifecycle,
          operatorId: sites.operatorId,
        })
        .from(chargePoints)
        .innerJoin(sites, eq(sites.id, chargePoints.siteId))
        .where(eq(chargePoints.id, chargePointId))
        .for('update', { of: chargePoints })
        .limit(1);
      // Another Operator's charge point looks the same as a missing one.
      if (!row || row.operatorId !== operatorId)
        throw new OnboardingError(
          'charge_point_not_found',
          `charge point ${chargePointId} not found`,
        );
      if (row.lifecycle !== 'awaiting_connection')
        throw new OnboardingError(
          'not_awaiting_connection',
          `charge point ${chargePointId} is ${row.lifecycle}, not awaiting_connection`,
        );
      await tx
        .update(chargePoints)
        .set({ basicAuthPasswordHash: passwordHash, updatedAt: new Date() })
        .where(eq(chargePoints.id, row.id));
      return row;
    });
    this.logger.log(
      `credential reissued: ${cp.serialNumber} (charge point ${cp.id}) by staff ${staffUserId}`,
    );
    return {
      chargePointId: cp.id,
      displayCode: cp.displayCode ?? cp.serialNumber,
      lifecycle: cp.lifecycle,
      ocppUrl: `${this.ocppBaseUrl()}/${cp.serialNumber}`,
      identity: cp.serialNumber,
      password,
    };
  }

  private ocppBaseUrl(): string {
    const base = this.config.ocppPublicUrl ?? `ws://localhost:${this.config.ocppPort}/ocpp`;
    return base.replace(/\/+$/, '');
  }

  private async catalogModel(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    modelId: number,
  ): Promise<CatalogModel> {
    const [m] = await tx
      .select({
        id: chargePointModels.id,
        code: chargePointModels.code,
        displayPrefix: chargePointModels.displayPrefix,
        ratedPowerKw: chargePointModels.ratedPowerKw,
        connectorType: chargePointModels.connectorType,
        connectorCount: chargePointModels.connectorCount,
      })
      .from(chargePointModels)
      .where(eq(chargePointModels.id, modelId))
      .limit(1);
    if (!m) throw new Error(`charge_point_models ${modelId} missing`);
    return m;
  }

  /**
   * QA-17: súng của trụ có model = theo danh mục. Không gửi `connectors` → sinh đủ `connector_count`
   * súng, mỗi súng tối đa `rated_power_kw` (hai súng dùng chung công suất trụ). Có gửi thì phải khớp
   * model: đúng số súng, đúng loại đầu nối, kW không vượt công suất trụ (để màn 19 cũ vẫn chạy).
   */
  private connectorsFromModel(m: CatalogModel, list: ConnectorInput[]): ConnectorInput[] {
    const rated = Number(m.ratedPowerKw);
    if (list.length === 0)
      return Array.from({ length: m.connectorCount }, (_, i) => ({
        connectorNo: i + 1,
        connectorType: m.connectorType,
        maxPowerKw: rated,
      }));
    this.validateConnectors(list);
    const mismatch =
      list.length !== m.connectorCount ||
      list.some(
        (c) =>
          (c.connectorType !== undefined && c.connectorType !== m.connectorType) ||
          (c.maxPowerKw != null && c.maxPowerKw > rated),
      );
    if (mismatch)
      throw new OnboardingError(
        'invalid_input',
        `model ${m.code} has ${m.connectorCount} ${m.connectorType} connector(s) up to ${rated} kW`,
      );
    return list.map((c) => ({
      connectorNo: c.connectorNo,
      connectorType: m.connectorType,
      maxPowerKw: c.maxPowerKw ?? rated,
    }));
  }

  private validateConnectors(list: ConnectorInput[] | undefined): void {
    if (!Array.isArray(list) || list.length < 1 || list.length > 2) {
      throw new OnboardingError('invalid_input', 'a charge point has 1 or 2 connectors');
    }
    const nos = list.map((c) => c.connectorNo);
    if (nos.some((n) => n !== 1 && n !== 2) || new Set(nos).size !== nos.length) {
      throw new OnboardingError('invalid_input', 'connectorNo must be 1 or 2, without duplicates');
    }
  }

  /**
   * `PM-{model}-{province}-{nnnn}` (ADR-0009). Model = text before the first '-' of the model
   * (D1-120 → D1), or the catalog `display_prefix` when registered by model (QA-17: RHDC120K-YJ-EU →
   * YJ); province = text before the first '-' of the site code (HCM-DEMO-01 → HCM).
   *
   * The sequence is per province and `display_code` is UNIQUE, so two onboardings in the same
   * province would otherwise read the same number. A transaction-scoped advisory lock keyed on the
   * province serialises them; the next number is the highest existing suffix + 1 (not a count, so
   * a gap never makes it reuse a code).
   */
  private async nextDisplayCode(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    model: string | null,
    siteCode: string,
  ): Promise<string> {
    const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const m = clean((model ?? '').split('-')[0] ?? '') || 'XX';
    const prov = clean(siteCode.split('-')[0] ?? '') || 'VN';
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`display_code:${prov}`}))`);
    const [agg] = await tx
      .select({
        n: sql<number>`coalesce(max(substring(${chargePoints.displayCode} from '([0-9]+)$')::int), 0)`,
      })
      .from(chargePoints)
      .where(like(chargePoints.displayCode, `PM-%-${prov}-%`));
    const seq = String(Number(agg?.n ?? 0) + 1).padStart(4, '0');
    return `PM-${m}-${prov}-${seq}`;
  }

  private async requireRole(userId: number, role: 'admin' | 'operator_staff'): Promise<void> {
    const [u] = await this.db
      .select({ role: users.role, status: users.accountStatus })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u || u.role !== role || u.status !== 'active') {
      throw new OnboardingError('forbidden_role', `user ${userId} is not an active ${role}`);
    }
  }

  private async operatorOf(staffUserId: number): Promise<number> {
    const [row] = await this.db
      .select({ operatorId: operatorStaff.operatorId })
      .from(operatorStaff)
      .innerJoin(users, eq(users.id, operatorStaff.userId))
      .where(and(eq(operatorStaff.userId, staffUserId), eq(users.accountStatus, 'active')))
      .limit(1);
    if (!row) {
      throw new OnboardingError(
        'forbidden_role',
        `user ${staffUserId} is not active operator staff`,
      );
    }
    return row.operatorId;
  }

  private reject(userId: number, serial: string, code: OnboardingErrorCode): void {
    this.logger.warn(`onboard rejected: ${code} (staff ${userId}, serial "${serial}")`);
  }
}
