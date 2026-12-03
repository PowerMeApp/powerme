/**
 * ChargePointAuthService — decides at the WebSocket upgrade whether a charge point may connect (SD-5b
 * steps 1–4, AD-8 "unknown identity or wrong credential → reject and log").
 *
 * Rules, in order:
 *   0. serial + client IP or client IP locked after repeated 401s → 429, before any DB lookup or
 *      scrypt hash (issue #40, see ChargePointLoginLimiter)
 *   1. identity not in `charge_points`                   → 404 (unchanged from Iteration 1)
 *   2. lifecycle `registered` (not onboarded) or
 *      `decommissioned` (revoked credential)             → 401
 *   3. a credential was issued at onboarding (hash set) → Basic-auth password must match, else 401
 *   4. no credential on file (charge points seeded before WF-05, e.g. demo/seed.sql):
 *        - `ALLOW_LEGACY_NO_CREDENTIAL=true`  → accepted with a warning (demo, WF-03 trace)
 *        - otherwise (default)                → 401. Anyone who knows the serial could connect, so
 *          this stays off outside the demo (review of PR #33, decision 2).
 *
 * The STM-3 #3 move `awaiting_connection → in_service` happens in ConnectionRegistry.open() when
 * the socket is accepted (WP2 design: a reconnecting charge point does not always send BootNotification).
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { CONFIG, CsmsConfig } from '../config.js';
import { DB, Db } from '../db/db.module.js';
import { chargePoints } from '../db/schema/index.js';
import { verifyChargePointPassword } from './charge-point-credential.js';
import { ChargePointLifecyclePolicy } from './charge-point-lifecycle-policy.js';
import { ChargePointLoginLimiter } from './charge-point-login-limiter.js';

export type ChargePointAuthResult =
  | { ok: true; chargePointId: number; credentialChecked: boolean }
  | { ok: false; status: 401 | 403 | 404 | 429; reason: string };

@Injectable()
export class ChargePointAuthService {
  private readonly logger = new Logger(ChargePointAuthService.name);
  private readonly policy = new ChargePointLifecyclePolicy();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: CsmsConfig,
    @Optional() private readonly limiter: ChargePointLoginLimiter = new ChargePointLoginLimiter(),
  ) {}

  /** `clientIp` is the charge point's address as OcppServer resolves it (behind Caddy: X-Forwarded-For). */
  async verify(
    identity: string,
    password: Buffer | string | undefined,
    clientIp = 'unknown',
  ): Promise<ChargePointAuthResult> {
    const lock = this.limiter.check(identity, clientIp);
    if (lock.locked) {
      return {
        ok: false,
        status: 429,
        reason: `Too many failed logins, retry in ${lock.retryAfterS} s`,
      };
    }
    const release = this.limiter.begin(clientIp);
    let res: ChargePointAuthResult;
    try {
      res = await this.decide(identity, password);
    } finally {
      release();
    }
    if (res.ok) {
      this.limiter.recordSuccess(identity, clientIp);
    } else if (res.status === 401) {
      const f = this.limiter.recordFailure(identity, clientIp);
      if (f.lockedNow) {
        this.logger.warn(
          `${identity} from ${clientIp}: locked out (${f.lockedNow}) after ${f.serialFailures} failures for this serial, ${f.ipFailures} from this IP`,
        );
      }
    }
    return res;
  }

  private async decide(
    identity: string,
    password: Buffer | string | undefined,
  ): Promise<ChargePointAuthResult> {
    const [cp] = await this.db
      .select({
        id: chargePoints.id,
        lifecycle: chargePoints.lifecycle,
        hash: chargePoints.basicAuthPasswordHash,
      })
      .from(chargePoints)
      .where(eq(chargePoints.serialNumber, identity))
      .limit(1);
    if (!cp) return { ok: false, status: 404, reason: 'Charge point not registered' };
    if (!this.policy.mayConnect(cp.lifecycle)) {
      return {
        ok: false,
        status: cp.lifecycle === 'decommissioned' ? 401 : 403,
        reason:
          cp.lifecycle === 'registered'
            ? 'Charge point not onboarded'
            : 'Charge point decommissioned',
      };
    }
    if (cp.hash) {
      const match = await verifyChargePointPassword(password ?? null, cp.hash);
      if (!match) return { ok: false, status: 401, reason: 'Invalid credential' };
      return { ok: true, chargePointId: cp.id, credentialChecked: true };
    }
    if (!this.config.allowLegacyNoCredential) {
      return { ok: false, status: 401, reason: 'No credential on file' };
    }
    this.logger.warn(
      `${identity}: no credential on file (onboarded before WF-05) — accepted without Basic auth (ALLOW_LEGACY_NO_CREDENTIAL=true)`,
    );
    return { ok: true, chargePointId: cp.id, credentialChecked: false };
  }
}
