/**
 * T271-A — thiết bị nhận push của tài xế (`docs/api/driver-api.openapi.yaml`, ADR-0033).
 * Hàm thuần theo mẫu `account-closure.http.ts`, gọi sau `authenticateDriverSession`.
 *
 * - `PUT /me/push-device` body `{registration_kind, registration_id, platform}` → 204. App gọi sau
 *   đăng nhập, mỗi lần mở app và khi mã Firebase đổi.
 * - `DELETE /me/push-device` (không body) → 204: thu hồi thiết bị của phiên đăng nhập hiện tại; gọi
 *   lại vẫn 204. Token không có `sid` (token cũ, đăng nhập dev) → 204, không đổi gì.
 *
 * Không log body (mã Firebase là định danh thiết bị).
 */
import type { IncomingMessage } from 'node:http';
import {
  REGISTRATION_ID,
  registerDevice,
  revokeSessionDevices,
} from '../notifications/push-devices.js';
import type { Db } from '../db/db.module.js';
import { DriverApiError, type DriverPrincipal } from './driver-auth.js';

export const PUSH_DEVICE_PATH = '/api/driver/v1/me/push-device';
export const PUSH_DEVICE_ALLOW = 'PUT, DELETE, OPTIONS';
const FIELDS = ['registration_kind', 'registration_id', 'platform'];

export interface PushDeviceRouteContext {
  req: IncomingMessage;
  search: string;
  principal: DriverPrincipal;
  db: Db;
  setAllow: (methods: string) => void;
  /** `readJsonObject` của `driver.http.ts` (415 / 413 / 400). */
  readJson: () => Promise<Record<string, unknown>>;
  /** `drainBody` của `driver.http.ts` (413 khi quá cỡ). */
  drain: () => Promise<void>;
}

export async function handlePushDeviceRoute(ctx: PushDeviceRouteContext): Promise<void> {
  const { req, principal } = ctx;
  if (req.method !== 'PUT' && req.method !== 'DELETE') {
    ctx.setAllow(PUSH_DEVICE_ALLOW);
    throw new DriverApiError(405, 'method_not_allowed');
  }
  if (ctx.search) throw new DriverApiError(400, 'invalid_input');
  if (req.method === 'DELETE') {
    await ctx.drain();
    if (principal.sessionId !== null)
      await revokeSessionDevices(
        ctx.db.$client,
        principal.driverId,
        principal.sessionId,
        'app_request',
      );
    return;
  }
  const body = await ctx.readJson();
  if (Object.keys(body).some((k) => !FIELDS.includes(k)))
    throw new DriverApiError(400, 'invalid_input');
  const kind = body['registration_kind'];
  const registrationId = body['registration_id'];
  if (
    (kind !== 'fid' && kind !== 'token') ||
    typeof registrationId !== 'string' ||
    !REGISTRATION_ID.test(registrationId) ||
    body['platform'] !== 'android'
  )
    throw new DriverApiError(400, 'invalid_input');
  await registerDevice(ctx.db.$client, {
    driverId: principal.driverId,
    sessionId: principal.sessionId,
    tokenVersion: principal.tokenVersion,
    kind,
    registrationId,
    platform: 'android',
  });
}
