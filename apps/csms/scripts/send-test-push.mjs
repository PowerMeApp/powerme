/**
 * T271-A — gửi MỘT push thử tới một thiết bị trong DB qua đúng `FcmClient` của CSMS (ADR-0033).
 * Dùng để thử trên máy thật khi app đã nhận push. Không ghi DB, không thu hồi thiết bị.
 *
 *   npm run build -w @powerme/csms
 *   DATABASE_URL=… FCM_SERVICE_ACCOUNT_BASE64=… node apps/csms/scripts/send-test-push.mjs <device_id>
 *
 * In `ok <id tin rút gọn>` hoặc mã lỗi `fcm_*`. Không in mã Firebase, khoá hay access token.
 * Thoát 0 khi gửi được, 1 khi lỗi, 2 khi sai cách gọi.
 */
import { Client } from 'pg';
import { FcmClient, loadFcmCredentials } from '../dist/notifications/fcm-client.js';

const quiet = { error: (line) => console.error(line), warn: () => undefined };
const deviceId = process.argv[2];
if (!/^[1-9][0-9]{0,17}$/.test(deviceId ?? '')) {
  console.error('Cách gọi: node apps/csms/scripts/send-test-push.mjs <device_id>');
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error('Thiếu DATABASE_URL');
  process.exit(2);
}
const credentials = loadFcmCredentials(process.env.FCM_SERVICE_ACCOUNT_BASE64, quiet);
if (!credentials) {
  console.error('push_not_configured: FCM_SERVICE_ACCOUNT_BASE64 trống hoặc sai');
  process.exit(1);
}

const client = new Client({ connectionString: process.env.DATABASE_URL });
let device;
try {
  await client.connect();
  device = (
    await client.query(
      `SELECT registration_kind, registration_id FROM driver_push_devices WHERE id = $1`,
      [deviceId],
    )
  ).rows[0];
} finally {
  await client.end().catch(() => undefined);
}
if (!device) {
  console.error('device_not_found');
  process.exit(1);
}
if (device.registration_id === null) {
  console.error('device_revoked');
  process.exit(1);
}

const result = await new FcmClient(credentials, { logger: quiet }).send({
  registrationKind: device.registration_kind,
  registrationId: device.registration_id,
  title: 'PowerMe: thông báo thử',
  body: 'Nếu bạn thấy dòng này, máy đã nhận được push từ CSMS.',
  data: { kind: 'test', session_id: '0', notice_key: `test@${new Date().toISOString()}` },
  ttlSeconds: 600,
  tag: 'powerme-test',
});
if (result.kind === 'sent') {
  console.log(`ok …${result.messageId.slice(-8)}`);
  process.exit(0);
}
console.error(result.code);
if (result.kind === 'failed' && result.revokeDevice)
  console.error(
    'Gợi ý: mã Firebase không còn hiệu lực; app cần đăng ký lại (PUT /me/push-device).',
  );
process.exit(1);
