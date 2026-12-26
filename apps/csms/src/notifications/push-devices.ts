/**
 * Thiết bị nhận push của tài xế (T271-A, migration 0059, ADR-0033).
 *
 * Vì sao tồn tại: CSMS chỉ được gửi push tới máy đang đăng nhập đúng tài khoản. Mỗi phiên đăng nhập
 * (`sid`) có tối đa một mã Firebase; đổi tài khoản trên cùng máy, đăng xuất, "đăng xuất mọi thiết bị"
 * đều phải cắt push của người cũ ngay. Thu hồi chứ không xoá dòng (lịch sử gửi trỏ tới), thu hồi thì
 * xoá mã Firebase.
 *
 * Thứ tự khoá của `registerDevice` (một transaction): advisory lock theo mã Firebase → dòng `drivers`
 * của người gọi `FOR NO KEY UPDATE` (không chặn INSERT có FK tới drivers, vd. tạo phiên sạc) → dòng
 * thiết bị. Không đường nào khoá `drivers` của người khác. Hai máy đổi mã chéo nhau vẫn có thể
 * deadlock ở dòng thiết bị, nên 23505 / 40P01 được thử lại cả transaction một lần.
 *
 * Hàm thuần nhận pool / client: route tài xế và `DriverAccounts.logout*` gọi thẳng, không cần DI.
 */
import type { Pool, PoolClient } from 'pg';

export type RegistrationKind = 'fid' | 'token';
export type RevokeReason = 'logout' | 'logout_all' | 'replaced' | 'unregistered' | 'app_request';

/** Tối đa thiết bị còn hiệu lực mỗi tài xế; vượt thì thu hồi dòng `last_seen_at` cũ nhất. */
export const MAX_ACTIVE_DEVICES = 10;
/** 10–1024 ký tự: UNIQUE btree chỉ chứa được khoảng 2704 byte mỗi khoá, mã dài hơn làm INSERT lỗi. */
export const REGISTRATION_ID = /^[A-Za-z0-9_:.-]{10,1024}$/;

export interface DeviceRegistration {
  driverId: string;
  /** `sid` của access token; null = token cũ / đăng nhập dev (không thay theo sid được). */
  sessionId: string | null;
  tokenVersion: number;
  kind: RegistrationKind;
  registrationId: string;
  platform: 'android';
}

type Queryable = Pick<PoolClient, 'query'>;

/** Cột đổi khi thu hồi (`updated_at = now()` viết thẳng ở từng câu UPDATE: test erd-alignment-2 quét nguồn). */
const REVOKE_SET = `revoked_at = now(), revoked_reason = $2, registration_id = NULL`;

/** PUT /me/push-device. Idempotent; hai request song song không tạo trùng. */
export async function registerDevice(
  pool: Pick<Pool, 'connect'>,
  reg: DeviceRegistration,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await registerOnce(pool, reg);
      return;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (attempt === 1 && (code === '23505' || code === '40P01')) continue;
      throw err;
    }
  }
}

async function registerOnce(pool: Pick<Pool, 'connect'>, reg: DeviceRegistration): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('push_device:' || $1))`, [
      reg.registrationId,
    ]);
    await c.query('SELECT 1 FROM drivers WHERE user_id = $1 FOR NO KEY UPDATE', [reg.driverId]);
    const existing = (
      await c.query<{ id: string; same: boolean }>(
        `SELECT id::text, (driver_id = $2 AND login_session_id IS NOT DISTINCT FROM $3::uuid) AS same
         FROM driver_push_devices WHERE registration_id = $1 FOR UPDATE`,
        [reg.registrationId, reg.driverId, reg.sessionId],
      )
    ).rows[0];
    if (existing?.same) {
      await c.query(
        `UPDATE driver_push_devices
         SET last_seen_at = now(), token_version = $2, registration_kind = $3, updated_at = now()
         WHERE id = $1`,
        [existing.id, reg.tokenVersion, reg.kind],
      );
    } else {
      // Mã đang thuộc tài xế khác hoặc phiên đăng nhập khác (đổi tài khoản trên cùng máy).
      if (existing)
        await c.query(
          `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET} WHERE id = $1`,
          [existing.id, 'replaced'],
        );
      // Một phiên đăng nhập một thiết bị: mã mới của cùng sid thay mã cũ.
      if (reg.sessionId !== null)
        await c.query(
          `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET}
           WHERE driver_id = $1 AND login_session_id = $3::uuid AND revoked_at IS NULL`,
          [reg.driverId, 'replaced', reg.sessionId],
        );
      await c.query(
        `INSERT INTO driver_push_devices
           (driver_id, login_session_id, token_version, registration_kind, registration_id, platform)
         VALUES ($1, $2::uuid, $3, $4, $5, $6)`,
        [reg.driverId, reg.sessionId, reg.tokenVersion, reg.kind, reg.registrationId, reg.platform],
      );
      await c.query(
        `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET}
         WHERE id IN (SELECT id FROM driver_push_devices
                      WHERE driver_id = $1 AND revoked_at IS NULL
                      ORDER BY last_seen_at DESC, id DESC OFFSET $3)`,
        [reg.driverId, 'replaced', MAX_ACTIVE_DEVICES],
      );
    }
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** Thu hồi thiết bị của một phiên đăng nhập (DELETE /me/push-device, logout). Trả số dòng. */
export async function revokeSessionDevices(
  client: Queryable,
  driverId: string,
  sessionId: string,
  reason: RevokeReason,
): Promise<number> {
  const r = await client.query(
    `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET}
     WHERE driver_id = $1 AND login_session_id = $3::uuid AND revoked_at IS NULL`,
    [driverId, reason, sessionId],
  );
  return r.rowCount ?? 0;
}

/** Thu hồi mọi thiết bị của tài xế (logoutAll). */
export async function revokeAllDevices(
  client: Queryable,
  driverId: string,
  reason: RevokeReason,
): Promise<number> {
  const r = await client.query(
    `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET} WHERE driver_id = $1 AND revoked_at IS NULL`,
    [driverId, reason],
  );
  return r.rowCount ?? 0;
}

/** Thu hồi một thiết bị theo id (FCM trả UNREGISTERED / mã sai). */
export async function revokeDevice(
  client: Queryable,
  deviceId: number,
  reason: RevokeReason,
): Promise<void> {
  await client.query(
    `UPDATE driver_push_devices SET updated_at = now(), ${REVOKE_SET} WHERE id = $1 AND revoked_at IS NULL`,
    [deviceId, reason],
  );
}

/**
 * Điều kiện SQL "thiết bị còn hiệu lực" cho alias `d` (dòng `driver_push_devices`) và `u` (`users`
 * của tài xế); `$ttl` là số giây TTL refresh token. Dùng chung cho `enqueue` và kiểm trước khi gửi.
 */
export function activeDeviceSql(ttlParam: string): string {
  return `d.revoked_at IS NULL
    AND d.token_version = u.token_version
    AND d.last_seen_at > now() - ${ttlParam} * interval '1 second'
    AND (d.login_session_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM driver_refresh_revocations rv WHERE rv.jti = d.login_session_id))`;
}
