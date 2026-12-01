/**
 * UC-ADM-05 (FR-15, BR-P08 / BR-P09, ADR-0012, T196): Admin sets or clears a charge point's
 * free-vend idTag. `PUT /api/admin/v1/charge-points/{id}/free-vend-tag` `{ free_vend_tag }`:
 *   - a string (1–20 printable ASCII, no leading / trailing space) sets it; `null` turns free vend off;
 *   - only charge points that are onboarded (lifecycle past `registered`, not `decommissioned`) →
 *     else 409 `charge_point_not_onboarded`;
 *   - the tag must not be a registered card's `card_identifier` → 409 `tag_conflicts_with_card`
 *     (`classifyIdTag` looks at cards first, so the tag would never be read);
 *   - answers the RegistryChargePoint row (as GET /admin/v1/charge-points).
 * Classification happens once at StartTransaction (`sessions.service.ts` `classifyIdTag`), so a
 * change applies only to sessions that start afterwards. The reverse check (a new card equal to a
 * tag) is in `admin-rfid-cards.ts`; both take FREE_VEND_TAG_LOCK so neither can slip past the other.
 */
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import { registryRows } from './charge-point-onboarding.js';

const ROUTE = /^\/api\/admin\/v1\/charge-points\/([^/]+)\/free-vend-tag$/;
const ID = /^[1-9][0-9]{0,15}$/;
/** OCPP idTag is CiString20: printable ASCII. A tag with edge spaces would never match a frame. */
const TAG = /^[\x21-\x7E](?:[\x20-\x7E]{0,18}[\x21-\x7E])?$/;
const logger = new Logger('FreeVendTag');

/** One key for both directions (tag ↔ card), held to the end of the transaction. */
export async function lockFreeVendTags(client: PoolClient) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('free_vend_tag'))`);
}

/** Claims the path whatever the id, so RolesGuard runs before any validation. */
export function matchFreeVendTagRoute(pathname: string): { chargePointId: string } | null {
  const m = ROUTE.exec(pathname);
  return m ? { chargePointId: m[1]! } : null;
}

export async function runFreeVendTagRoute(
  db: Db,
  adminId: string,
  rawId: string,
  body: Record<string, unknown> | undefined,
): Promise<{ status: number; body: unknown }> {
  if (!ID.test(rawId)) throw new AuthError(400, 'invalid_input');
  const keys = Object.keys(body ?? {});
  const tag = body?.['free_vend_tag'];
  if (keys.length !== 1 || keys[0] !== 'free_vend_tag') throw new AuthError(400, 'invalid_input');
  if (tag !== null && (typeof tag !== 'string' || !TAG.test(tag)))
    throw new AuthError(400, 'invalid_input');

  const before = await chargeTransaction(db, async (client) => {
    await lockFreeVendTags(client);
    const cp = (
      await client.query<{ lifecycle: string; free_vend_tag: string | null; serial: string }>(
        `SELECT lifecycle::text AS lifecycle,free_vend_tag,serial_number AS serial
         FROM charge_points WHERE id=$1 FOR UPDATE`,
        [rawId],
      )
    ).rows[0];
    if (!cp) throw new AuthError(404, 'charge_point_not_found');
    if (cp.lifecycle === 'registered' || cp.lifecycle === 'decommissioned')
      throw new AuthError(409, 'charge_point_not_onboarded');
    if (tag !== null) {
      const card = await client.query('SELECT 1 FROM rfid_cards WHERE card_identifier=$1', [tag]);
      if (card.rowCount) throw new AuthError(409, 'tag_conflicts_with_card');
    }
    if (cp.free_vend_tag !== tag)
      await client.query('UPDATE charge_points SET free_vend_tag=$2,updated_at=now() WHERE id=$1', [
        rawId,
        tag,
      ]);
    return cp;
  });
  if (before.free_vend_tag !== tag)
    logger.log(
      `free vend tag ${before.serial}: ${before.free_vend_tag ?? '(off)'} -> ${tag ?? '(off)'} by admin ${adminId}`,
    );
  const [row] = await registryRows(db, { id: rawId }, 1, 0);
  return { status: 200, body: row };
}
