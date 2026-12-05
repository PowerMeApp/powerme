import { MAX_CONNECTORS_PER_CP, isConnectorNo } from './connector-policy.js';
/**
 * ChargePointOnboardingService — WF-05 "Onboard a charge point and bring it into service", back-end half.
 *
 * Why it exists: FR-09 / UC-OPS-01 (operator onboards a charge point and receives its credential) and
 * the registry part of FR-15 / UC-ADM-03 (Admin registers the serial first). Build spec: CD-5 and
 * SD-5a in Report 4 §3.6; AD-8 v2.0; STM-3 #1–#2.
 *
 *   registerDevice  Admin adds a serial to the device registry          → lifecycle `registered`
 *   onboard         Operator staff links it to one of THEIR sites,     → `awaiting_connection`
 *                   creates 1–8 connectors (`Unavailable`), gets the
 *                   Basic-auth credential once
 *
 * The actor is passed as a user id and resolved from the DB (role, operator), never trusted from
 * the request body: an operator can only onboard onto its own sites (FR-09 scoping, NFR security
 * "operators see only their own data"). Interim HTTP entry (T119): the console routes
 * `POST /api/admin/charge-points` and `POST /api/operator/charge-points/onboard`, acting as the
 * users in CONSOLE_ACTOR_*; the real controller + guard come with RolesGuard (T103).
 *
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, like, sql } from 'drizzle-orm';
import { CONFIG, CsmsConfig } from '../config.js';
import { DB, Db } from '../db/db.module.js';
import {
  type CatalogConnector,
  chargePointModels,
  chargePoints,
  connectors,
  operators,
  operatorStaff,
  sites,
  users,
} from '../db/schema/index.js';
import { generateChargePointPassword, hashChargePointPassword } from './charge-point-credential.js';
import { recordChargePointLifecycle } from './charge-point-lifecycle-history.js';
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
  | 'model_inactive'
  | 'charge_point_not_found'
  | 'not_registered'
  | 'not_awaiting_connection'
  | 'operator_not_found'
  | 'operator_not_active'
  | 'site_code_exists'
  | 'invalid_transition'
  | 'session_running'
  | 'site_suspended';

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
  model_inactive: 409,
  charge_point_not_found: 404,
  not_registered: 409,
  not_awaiting_connection: 409,
  operator_not_found: 404,
  operator_not_active: 409,
  site_code_exists: 409,
  invalid_transition: 409,
  session_running: 409,
  site_suspended: 409,
};

/** T177: answer of disable / enable (contract LifecycleResult). */
export interface LifecycleResult {
  chargePointId: number;
  lifecycle: ChargePointLifecycle;
}

/** QA-25: site Admin tạo mới cho một đơn vị vận hành. */
export interface NewSiteInput {
  operatorId: number;
  siteCode: string;
  siteName: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** QA-25: tạo site mới (`newSite`) hoặc thêm trụ vào site có sẵn (`siteId`). */
export interface ProvisionSiteInput {
  siteId?: number;
  newSite?: NewSiteInput;
  /** Model trong danh mục + số trụ; tổng 0–20 khi tạo site, 1–20 khi thêm vào site có sẵn. */
  chargePoints: { modelCode: string; count: number }[];
}

export interface ProvisionedChargePoint extends OnboardResult {
  serialNumber: string;
  modelCode: string;
}

export interface ProvisionSiteResult {
  siteId: number;
  siteCode: string;
  siteName: string;
  operatorId: number;
  created: boolean;
  chargePoints: ProvisionedChargePoint[];
}

/** QA-25: tối đa số trụ một lần tạo (giới hạn số lần băm scrypt trong một request). */
export const MAX_PROVISION_CHARGE_POINTS = 20;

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
  siteId?: number;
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
  /** T173 (0039): guns in order; activation creates one connector per entry. */
  connectors: CatalogConnector[];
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

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** T224: trụ chỉ dùng được khi trạm `active` — không đăng ký / kích hoạt / thêm trụ vào trạm tạm ngừng. */
function assertSiteActive(site: { status: string }): void {
  if (site.status !== 'active')
    throw new OnboardingError(
      'site_suspended',
      'Trạm đang tạm ngừng: mở lại trạm trước khi thêm hoặc kích hoạt trụ.',
    );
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

  async changeSite(adminId: number, cpId: number, siteId: number) {
    await this.requireRole(adminId, 'admin');
    const changed = await this.db.transaction(async (tx) => {
      const [cp] = await tx
        .select()
        .from(chargePoints)
        .where(eq(chargePoints.id, cpId))
        .for('update');
      if (!cp) throw new OnboardingError('charge_point_not_found', 'Unknown charge point');
      if (cp.lifecycle !== 'registered')
        throw new OnboardingError(
          'not_registered',
          'Chỉ đổi được site trước khi trụ được kích hoạt.',
        );
      if (cp.siteId === siteId) return;
      // T224: FOR SHARE chờ / chặn suspend (FOR UPDATE) đang chạy trên cùng site.
      const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for('share');
      if (!site) throw new OnboardingError('site_not_found', 'Unknown destination site');
      assertSiteActive(site);
      const displayCode = cp.displayCode
        ? await this.nextDisplayCode(tx, cp.displayCode.split('-')[1] ?? cp.model, site.siteCode)
        : null;
      await tx
        .update(chargePoints)
        .set({ siteId, displayCode, updatedAt: new Date() })
        .where(eq(chargePoints.id, cpId));
      return cp;
    });
    if (changed)
      this.logger.log(
        `site changed: ${changed.serialNumber} site ${changed.siteId} -> ${siteId} by admin ${adminId}`,
      );
  }

  /** UC-ADM-03: Admin adds a serial to the registry (STM-3 #1). */
  async registerDevice(adminUserId: number, input: RegisterDeviceInput) {
    await this.requireRole(adminUserId, 'admin');
    const serialNumber = input.serialNumber?.trim() ?? '';
    if (!SERIAL_RE.test(serialNumber)) {
      throw new OnboardingError('invalid_input', 'serialNumber must be 3–25 chars [A-Za-z0-9._-]');
    }
    const lifecycle = this.policy.transition(null, 'REGISTER');
    let catalog: { id: number; code: string; ratedPowerKw: string; isActive: boolean } | undefined;
    if (input.modelCode !== undefined) {
      [catalog] = await this.db
        .select({
          id: chargePointModels.id,
          code: chargePointModels.code,
          ratedPowerKw: chargePointModels.ratedPowerKw,
          isActive: chargePointModels.isActive,
        })
        .from(chargePointModels)
        .where(eq(chargePointModels.code, input.modelCode))
        .limit(1);
      if (!catalog)
        throw new OnboardingError(
          'unknown_model',
          `model ${input.modelCode} is not in the catalog`,
        );
      // T173: a hidden model stays on charge points already registered, but takes no new ones.
      if (!catalog.isActive)
        throw new OnboardingError('model_inactive', `model ${input.modelCode} is hidden`);
    }
    const row = await this.db.transaction(async (tx) => {
      if (input.siteId !== undefined) {
        // T224: trụ mới chỉ gắn vào trạm đang hoạt động; FOR SHARE giữ trạng thái tới khi commit.
        const [site] = await tx
          .select({ id: sites.id, status: sites.status })
          .from(sites)
          .where(eq(sites.id, input.siteId))
          .for('share');
        if (!site) throw new OnboardingError('site_not_found', 'Unknown assigned site');
        assertSiteActive(site);
      }
      let [row] = await tx
        .insert(chargePoints)
        .values(
          catalog
            ? {
                serialNumber,
                model: catalog.code,
                modelId: catalog.id,
                siteId: input.siteId,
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
      if (row) {
        await recordChargePointLifecycle(tx, {
          chargePointId: row.id,
          from: null,
          to: lifecycle,
          event: 'REGISTER',
          actorUserId: adminUserId,
        });
        return row;
      }
      // A legacy unassigned registration can be completed once by an admin.
      if (!row && catalog && input.siteId) {
        [row] = await tx
          .update(chargePoints)
          .set({
            model: catalog.code,
            modelId: catalog.id,
            ratedPowerKw: catalog.ratedPowerKw,
            siteId: input.siteId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(chargePoints.serialNumber, serialNumber),
              eq(chargePoints.lifecycle, 'registered'),
              sql`${chargePoints.siteId} IS NULL`,
            ),
          )
          .returning({ id: chargePoints.id, lifecycle: chargePoints.lifecycle });
      }
      if (!row) {
        throw new OnboardingError(
          'serial_already_registered',
          `${serialNumber} is already registered`,
        );
      }
      return row;
    });
    this.logger.log(`registry: ${serialNumber} registered by admin ${adminUserId}`);
    return { chargePointId: row.id, serialNumber, lifecycle: row.lifecycle };
  }

  async activate(staffUserId: number, chargePointId: number): Promise<OnboardResult> {
    const { operatorId, siteId } = await this.staffScope(staffUserId);
    const [cp] = await this.db
      .select({ serial: chargePoints.serialNumber, siteId: sites.id })
      .from(chargePoints)
      .innerJoin(sites, eq(sites.id, chargePoints.siteId))
      .where(
        and(
          eq(chargePoints.id, chargePointId),
          eq(sites.operatorId, operatorId),
          // T209 (BR-P58): an account with a site activates only there.
          siteId === null ? undefined : eq(sites.id, siteId),
        ),
      );
    if (!cp) throw new OnboardingError('charge_point_not_found', 'Unknown assigned charge point');
    return this.onboard(
      staffUserId,
      { serialNumber: cp.serial, siteId: cp.siteId, connectors: [] },
      chargePointId,
    );
  }

  /** UC-OPS-01 / SD-5a: operator staff onboard a registered charge point (STM-3 #2). */
  async onboard(
    staffUserId: number,
    input: OnboardInput,
    assignedId?: number,
  ): Promise<OnboardResult> {
    const { operatorId, siteId: ownSite } = await this.staffScope(staffUserId);
    const serialNumber = input.serialNumber?.trim() ?? '';
    // QA-17: danh sách rỗng chỉ hợp lệ với trụ đăng ký theo model (kiểm trong transaction).
    if (!Array.isArray(input.connectors)) this.validateConnectors(input.connectors);
    else if (input.connectors.length > 0) this.validateConnectors(input.connectors);

    const [site] = await this.db
      .select({
        id: sites.id,
        operatorId: sites.operatorId,
        siteCode: sites.siteCode,
        status: sites.status,
      })
      .from(sites)
      .where(eq(sites.id, input.siteId))
      .limit(1);
    if (!site) {
      this.reject(staffUserId, serialNumber, 'site_not_found');
      throw new OnboardingError('site_not_found', `site ${input.siteId} does not exist`);
    }
    // T209 (BR-P58): an account with a site onboards only into that site.
    if (site.operatorId !== operatorId || (ownSite !== null && site.id !== ownSite)) {
      this.reject(staffUserId, serialNumber, 'site_of_other_operator');
      throw new OnboardingError('site_of_other_operator', 'site belongs to another operator');
    }
    // T224: trạm tạm ngừng → không kích hoạt trụ (kiểm sớm để khỏi băm scrypt, kiểm lại trong tx).
    if (site.status !== 'active') {
      this.reject(staffUserId, serialNumber, 'site_suspended');
      assertSiteActive(site);
    }

    const password = generateChargePointPassword();
    const passwordHash = await hashChargePointPassword(password);

    const result = await this.db
      .transaction(async (tx) => {
        // T224: FOR SHARE — suspend (FOR UPDATE) đợi tx này, hoặc tx này thấy trạng thái mới.
        const [current] = await tx
          .select({ status: sites.status })
          .from(sites)
          .where(eq(sites.id, site.id))
          .for('share');
        assertSiteActive(current ?? { status: 'suspended' });
        // Row lock: two staff onboarding the same serial at once → the second sees awaiting_connection.
        const [cp] = await tx
          .select({
            id: chargePoints.id,
            lifecycle: chargePoints.lifecycle,
            model: chargePoints.model,
            modelId: chargePoints.modelId,
            siteId: chargePoints.siteId,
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
        if (
          assignedId !== undefined
            ? cp.id !== assignedId || cp.siteId !== site.id || cp.modelId === null
            : cp.siteId !== null && cp.lifecycle === 'registered'
        )
          throw new OnboardingError('charge_point_not_found', 'Unknown assigned charge point');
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
        await recordChargePointLifecycle(tx, {
          chargePointId: cp.id,
          from: cp.lifecycle,
          to: lifecycle,
          event: 'ACTIVATE',
          actorUserId: staffUserId,
        });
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
    const { operatorId, siteId } = await this.staffScope(staffUserId);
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
          siteId: sites.id,
        })
        .from(chargePoints)
        .innerJoin(sites, eq(sites.id, chargePoints.siteId))
        .where(eq(chargePoints.id, chargePointId))
        .for('update', { of: chargePoints })
        .limit(1);
      // Another Operator's (T209: or another site's) charge point looks the same as a missing one.
      if (!row || row.operatorId !== operatorId || (siteId !== null && row.siteId !== siteId))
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

  /**
   * T177 (UC-OPS-02, STM-3 #4 DISABLE / #5 ENABLE): the caller's site takes a charge point out of
   * service or returns it. A disabled charge point may stay connected (mayConnect) but drivers no
   * longer see or start it: station search, QR lookup and start all require `in_service`.
   *
   * Locks the charge point's connectors, then the charge point: a driver start locks the connector
   * row, so a start already in flight finishes first and its intent then blocks DISABLE. DISABLE is
   * refused while a session is open or an app/dashboard start is pending (409 session_running).
   * Another site's charge point looks the same as a missing one (404).
   */
  async setInService(
    actorUserId: number,
    chargePointId: number,
    event: 'DISABLE' | 'ENABLE' | 'DECOMMISSION',
    reason: string,
    role: 'admin' | 'operator_staff',
  ): Promise<LifecycleResult & { serialNumber: string }> {
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > 500)
      throw new OnboardingError('invalid_input', 'reason must be 1–500 characters');
    if (event === 'DECOMMISSION' && role !== 'admin')
      throw new OnboardingError('forbidden_role', 'Only an admin can retire a charge point');
    const scope = role === 'operator_staff' ? await this.staffScope(actorUserId) : null;
    if (!scope) await this.requireRole(actorUserId, 'admin');
    const result = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select id from connectors where charge_point_id = ${chargePointId} order by id for update`,
      );
      const [row] = await tx
        .select({
          id: chargePoints.id,
          serialNumber: chargePoints.serialNumber,
          lifecycle: chargePoints.lifecycle,
          operatorId: sites.operatorId,
          siteId: sites.id,
          passwordHash: chargePoints.basicAuthPasswordHash,
        })
        .from(chargePoints)
        .leftJoin(sites, eq(sites.id, chargePoints.siteId))
        .where(eq(chargePoints.id, chargePointId))
        .for('update', { of: chargePoints })
        .limit(1);
      if (
        !row ||
        (scope &&
          (row.operatorId !== scope.operatorId ||
            (scope.siteId !== null && row.siteId !== scope.siteId)))
      )
        throw new OnboardingError(
          'charge_point_not_found',
          `charge point ${chargePointId} not found`,
        );
      if (
        !this.policy.canApply(row.lifecycle, event) ||
        (event === 'DECOMMISSION' && row.lifecycle === 'registered' && row.passwordHash !== null)
      )
        throw new OnboardingError(
          'invalid_transition',
          `STM-3: ${event} is not allowed from ${row.lifecycle}`,
        );
      if (event !== 'ENABLE') {
        const busy = await tx.execute(sql`
          select 1 from sessions
           where charge_point_id = ${chargePointId} and received_stopped_at is null
             and status in ('pending','active','paused','stopping','orphaned')
          union all
          select 1 from driver_charge_intents i join connectors c on c.id = i.connector_id
           where c.charge_point_id = ${chargePointId} and i.connector_released_at is null
             and i.state not in ('rejected','settled','released')
          limit 1`);
        if (busy.rows.length)
          throw new OnboardingError(
            'session_running',
            `charge point ${chargePointId} has a running or starting session`,
          );
      }
      const lifecycle = this.policy.transition(row.lifecycle, event);
      await tx
        .update(chargePoints)
        .set({
          lifecycle,
          updatedAt: new Date(),
          ...(event === 'DECOMMISSION' ? { basicAuthPasswordHash: null, isOnline: false } : {}),
        })
        .where(eq(chargePoints.id, row.id));
      await recordChargePointLifecycle(tx, {
        chargePointId: row.id,
        from: row.lifecycle,
        to: lifecycle,
        event,
        actorUserId,
        reason: trimmed,
      });
      return { chargePointId: row.id, lifecycle, serialNumber: row.serialNumber };
    });
    this.logger.log(
      `lifecycle ${event}: ${result.serialNumber} (charge point ${result.chargePointId}) → ${result.lifecycle} by user ${actorUserId}`,
    );
    return result;
  }

  /**
   * QA-25 — Admin (bên nhập trụ Ruihua về bán) dựng trạm cho đơn vị khách: tạo site (hoặc chọn site
   * có sẵn) và thêm N trụ theo model trong danh mục, trong MỘT transaction. Mỗi trụ đi luôn
   * `registered → awaiting_connection` (STM-3 #1 + #2 như đăng ký + onboard), serial sinh theo model
   * (`{model}-{nnnnn}`, vd. RHDC120K-D1-00003), mã in `PM-{prefix}-{tỉnh}-{nnnn}`, súng theo model.
   * Mật khẩu từng trụ trả về MỘT lần; quên thì đơn vị cấp lại ở trang trụ (route credential).
   * Lỗi ở bất kỳ trụ nào → không tạo gì cả.
   */
  async provisionSite(
    adminUserId: number,
    input: ProvisionSiteInput,
  ): Promise<ProvisionSiteResult> {
    await this.requireRole(adminUserId, 'admin');
    const items = input.chargePoints ?? [];
    const total = items.reduce((n, i) => n + i.count, 0);
    if (
      (input.siteId === undefined) === (input.newSite === undefined) ||
      items.some((i) => !Number.isSafeInteger(i.count) || i.count < 1) ||
      new Set(items.map((i) => i.modelCode)).size !== items.length ||
      total > MAX_PROVISION_CHARGE_POINTS ||
      (input.siteId !== undefined && total < 1)
    )
      throw new OnboardingError(
        'invalid_input',
        `pick one site and 1–${MAX_PROVISION_CHARGE_POINTS} charge points`,
      );
    // scrypt ngoài transaction: không giữ khoá trong lúc băm.
    const credentials = await Promise.all(
      Array.from({ length: total }, async () => {
        const password = generateChargePointPassword();
        return { password, hash: await hashChargePointPassword(password) };
      }),
    );

    const result = await this.db.transaction(async (tx) => {
      const site = input.newSite
        ? await this.insertSite(tx, input.newSite)
        : await this.lockSite(tx, input.siteId!);
      const out: ProvisionedChargePoint[] = [];
      for (const item of items) {
        const [m] = await tx
          .select({ id: chargePointModels.id, isActive: chargePointModels.isActive })
          .from(chargePointModels)
          .where(eq(chargePointModels.code, item.modelCode))
          .limit(1);
        if (!m)
          throw new OnboardingError(
            'unknown_model',
            `model ${item.modelCode} is not in the catalog`,
          );
        if (!m.isActive)
          throw new OnboardingError('model_inactive', `model ${item.modelCode} is hidden`);
        const catalog = await this.catalogModel(tx, m.id);
        const guns = this.connectorsFromModel(catalog, []);
        for (let k = 0; k < item.count; k++) {
          const cred = credentials[out.length]!;
          const serialNumber = await this.nextSerial(tx, catalog.code);
          const registered = this.policy.transition(null, 'REGISTER');
          const lifecycle = this.policy.transition(registered, 'ONBOARD');
          const displayCode = await this.nextDisplayCode(tx, catalog.displayPrefix, site.siteCode);
          const [cp] = await tx
            .insert(chargePoints)
            .values({
              serialNumber,
              model: catalog.code,
              modelId: catalog.id,
              ratedPowerKw: catalog.ratedPowerKw,
              lifecycle,
              siteId: site.id,
              displayCode,
              basicAuthPasswordHash: cred.hash,
            })
            .returning({ id: chargePoints.id });
          await recordChargePointLifecycle(tx, {
            chargePointId: cp!.id,
            from: null,
            to: registered,
            event: 'REGISTER',
            actorUserId: adminUserId,
          });
          await recordChargePointLifecycle(tx, {
            chargePointId: cp!.id,
            from: registered,
            to: lifecycle,
            event: 'ACTIVATE',
            actorUserId: adminUserId,
          });
          await tx.insert(connectors).values(
            guns.map((c) => ({
              chargePointId: cp!.id,
              connectorNo: c.connectorNo,
              connectorType: c.connectorType ?? catalog.connectorType,
              maxPowerKw: c.maxPowerKw == null ? null : String(c.maxPowerKw),
              status: 'Unavailable' as const,
            })),
          );
          out.push({
            chargePointId: cp!.id,
            displayCode,
            lifecycle,
            ocppUrl: `${this.ocppBaseUrl()}/${serialNumber}`,
            identity: serialNumber,
            password: cred.password,
            serialNumber,
            modelCode: catalog.code,
          });
        }
      }
      return {
        siteId: site.id,
        siteCode: site.siteCode,
        siteName: site.siteName,
        operatorId: site.operatorId,
        created: input.newSite !== undefined,
        chargePoints: out,
      };
    });
    this.logger.log(
      `provision: site ${result.siteCode} (${result.created ? 'new' : 'existing'}) +${result.chargePoints.length} charge point(s) by admin ${adminUserId}`,
    );
    return result;
  }

  private async insertSite(tx: Tx, s: NewSiteInput) {
    const [op] = await tx
      .select({ id: operators.id, status: operators.status })
      .from(operators)
      .where(eq(operators.id, s.operatorId))
      .limit(1);
    if (!op) throw new OnboardingError('operator_not_found', `operator ${s.operatorId} not found`);
    if (op.status !== 'active')
      throw new OnboardingError('operator_not_active', `operator ${s.operatorId} is ${op.status}`);
    const [row] = await tx
      .insert(sites)
      .values({
        operatorId: s.operatorId,
        siteCode: s.siteCode,
        siteName: s.siteName,
        address: s.address ?? null,
        latitude: s.latitude == null ? null : String(s.latitude),
        longitude: s.longitude == null ? null : String(s.longitude),
      })
      .onConflictDoNothing({ target: sites.siteCode })
      .returning({
        id: sites.id,
        siteCode: sites.siteCode,
        siteName: sites.siteName,
        operatorId: sites.operatorId,
      });
    if (!row) throw new OnboardingError('site_code_exists', `site code ${s.siteCode} is taken`);
    return row;
  }

  private async lockSite(tx: Tx, siteId: number) {
    const [row] = await tx
      .select({
        id: sites.id,
        siteCode: sites.siteCode,
        siteName: sites.siteName,
        operatorId: sites.operatorId,
        status: sites.status,
      })
      .from(sites)
      .where(eq(sites.id, siteId))
      .for('update')
      .limit(1);
    if (!row) throw new OnboardingError('site_not_found', `site ${siteId} does not exist`);
    // T224: không thêm trụ vào trạm tạm ngừng.
    assertSiteActive(row);
    return row;
  }

  /**
   * QA-25: serial cho trụ Admin tạo theo lô = `{mã model}-{nnnnn}`. Trên trụ thật serial in sẵn từ
   * nhà máy; ở đồ án trụ là simulator nên CSMS cấp. Khoá advisory theo model như mã in (hai lô cùng
   * model không đọc trùng số); số tiếp theo = số lớn nhất + 1, bỏ qua serial nào đã có.
   */
  private async nextSerial(tx: Tx, modelCode: string): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`serial:${modelCode}`}))`);
    const escaped = modelCode.replace(/[\\%_]/g, (c) => `\\${c}`);
    const [agg] = await tx
      .select({
        n: sql<number>`coalesce(max(substring(${chargePoints.serialNumber} from '-([0-9]{5})$')::int), 0)`,
      })
      .from(chargePoints)
      .where(like(chargePoints.serialNumber, `${escaped}-%`));
    const serial = `${modelCode}-${String(Number(agg?.n ?? 0) + 1).padStart(5, '0')}`;
    if (!SERIAL_RE.test(serial))
      throw new OnboardingError(
        'invalid_input',
        `model code ${modelCode} is too long for a serial`,
      );
    return serial;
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
        connectors: chargePointModels.connectors,
      })
      .from(chargePointModels)
      .where(eq(chargePointModels.id, modelId))
      .limit(1);
    if (!m) throw new Error(`charge_point_models ${modelId} missing`);
    return m;
  }

  /**
   * QA-17 / T173: súng của trụ có model = theo danh mục. Không gửi `connectors` → sinh mỗi súng theo
   * `connectors` của model (đúng loại từng súng, vd. YJ-EUG: CCS2 + GB/T), mỗi súng tối đa
   * `rated_power_kw` (hai súng dùng chung công suất trụ). Có gửi thì phải khớp model: đúng số súng,
   * đúng loại từng súng, kW không vượt công suất trụ.
   */
  private connectorsFromModel(m: CatalogModel, list: ConnectorInput[]): ConnectorInput[] {
    const rated = Number(m.ratedPowerKw);
    const typeOf = (no: number) => m.connectors.find((g) => g.no === no)?.type;
    const modelConnectors = m.connectors.map((g) => ({
      connectorNo: g.no,
      connectorType: g.type,
      maxPowerKw: rated,
    }));
    this.validateConnectors(modelConnectors);
    if (list.length === 0) return modelConnectors;
    this.validateConnectors(list);
    const mismatch =
      list.length !== m.connectors.length ||
      list.some(
        (c) =>
          typeOf(c.connectorNo) === undefined ||
          (c.connectorType !== undefined && c.connectorType !== typeOf(c.connectorNo)) ||
          (c.maxPowerKw != null && c.maxPowerKw > rated),
      );
    if (mismatch)
      throw new OnboardingError(
        'invalid_input',
        `model ${m.code} has ${m.connectors.map((g) => g.type).join(' + ')} up to ${rated} kW`,
      );
    return list.map((c) => ({
      connectorNo: c.connectorNo,
      connectorType: typeOf(c.connectorNo)!,
      maxPowerKw: c.maxPowerKw ?? rated,
    }));
  }

  private validateConnectors(list: ConnectorInput[] | undefined): void {
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_CONNECTORS_PER_CP) {
      throw new OnboardingError(
        'invalid_input',
        `a charge point has 1 to ${MAX_CONNECTORS_PER_CP} connectors`,
      );
    }
    const nos = list.map((c) => c.connectorNo);
    if (nos.some((n) => !isConnectorNo(n)) || new Set(nos).size !== nos.length) {
      throw new OnboardingError(
        'invalid_input',
        `connectorNo must be 1 to ${MAX_CONNECTORS_PER_CP}, without duplicates`,
      );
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
    return (await this.staffScope(staffUserId)).operatorId;
  }

  /** The staff's Operator and (T209, BR-P58) assigned site; null site = not assigned yet. */
  private async staffScope(
    staffUserId: number,
  ): Promise<{ operatorId: number; siteId: number | null }> {
    const [row] = await this.db
      .select({ operatorId: operatorStaff.operatorId, siteId: operatorStaff.siteId })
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
    return row;
  }

  private reject(userId: number, serial: string, code: OnboardingErrorCode): void {
    this.logger.warn(`onboard rejected: ${code} (staff ${userId}, serial "${serial}")`);
  }
}
