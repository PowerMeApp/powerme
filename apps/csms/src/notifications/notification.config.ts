/**
 * Cấu hình gửi thông báo (T271-A, ADR-0033).
 *
 * - `FCM_SERVICE_ACCOUNT_BASE64`: khoá service account Firebase (JSON → base64 một dòng). Trống → push
 *   tắt (dòng push ghi `skipped` / `push_not_configured`). Sai → log error, push tắt, CSMS vẫn chạy.
 * - `NOTIFICATION_EMAIL_ENABLED`: `true` | `false` (mặc định). Giá trị khác → không khởi động, như các
 *   cấu hình boolean khác. Email dùng cấu hình gửi của OTP đăng ký (`common/mailer.ts`).
 * - `refreshTtlS`: TTL refresh token tài xế (`DRIVER_API_REFRESH_TTL_S`); thiết bị không đăng ký lại
 *   trong khoảng này coi như hết hiệu lực.
 */
import type { Logger } from '@nestjs/common';
import { DEFAULT_DRIVER_REFRESH_TTL_S } from '../driver/driver-auth.js';
import { type FcmCredentials, loadFcmCredentials } from './fcm-client.js';

export const NOTIFICATION_CONFIG = Symbol('NOTIFICATION_CONFIG');

export interface NotificationConfig {
  fcm: FcmCredentials | null;
  emailEnabled: boolean;
  refreshTtlS: number;
}

export function loadNotificationConfig(
  env: NodeJS.ProcessEnv = process.env,
  refreshTtlS: number = DEFAULT_DRIVER_REFRESH_TTL_S,
  logger?: Pick<Logger, 'error' | 'warn'>,
): NotificationConfig {
  const email = env['NOTIFICATION_EMAIL_ENABLED'];
  if (email !== undefined && email !== '' && email !== 'true' && email !== 'false')
    throw new Error(
      'invalid_notification_config: NOTIFICATION_EMAIL_ENABLED phải là true hoặc false',
    );
  return {
    fcm: loadFcmCredentials(env['FCM_SERVICE_ACCOUNT_BASE64'], logger),
    emailEnabled: email === 'true',
    refreshTtlS,
  };
}
