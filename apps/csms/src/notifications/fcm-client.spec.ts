/**
 * T271-A — `FcmClient` (FCM HTTP v1) và `loadFcmCredentials`. `fetch` giả, đồng hồ truyền vào.
 * Khoá RSA sinh lúc chạy (không có khoá nào trong repo, gitleaks).
 */
import { generateKeyPairSync } from 'node:crypto';
import { importSPKI, jwtVerify } from 'jose';
import {
  ANDROID_CHANNEL_ID,
  FCM_SCOPE,
  FcmClient,
  type FcmCredentials,
  loadFcmCredentials,
  type PushMessage,
  retryAfter,
  TOKEN_URL,
} from './fcm-client.js';
import { loadNotificationConfig } from './notification.config.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const CREDS: FcmCredentials = {
  projectId: 'powerme-test-1',
  clientEmail: 'fcm-sender@powerme-test-1.iam.example',
  privateKey,
  privateKeyId: 'kid-test-1',
};
const SECRET_CODE = 'fid-secret-registration-123456';
const MESSAGE: PushMessage = {
  registrationKind: 'fid',
  registrationId: SECRET_CODE,
  title: 'Sạc đã ngừng',
  body: 'Vui lòng rút súng',
  data: { kind: 'charging_ended', session_id: '7', notice_key: 'charging_ended@x' },
  ttlSeconds: 900.7,
  tag: 'session-7',
};
const SEND_URL = 'https://fcm.googleapis.com/v1/projects/powerme-test-1/messages:send';

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
const fcmError = (status: number, code: string, details: unknown[] = []) =>
  json(status, { error: { code: status, status: code, message: 'raw provider text', details } });

/** fetch giả: đường token trả token đánh số; đường gửi lấy lần lượt từ `sends`. */
function fake(sends: Array<Response | Error>, tokenResponse?: () => Response) {
  let tokens = 0;
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    if (String(url) === TOKEN_URL) {
      if (tokenResponse) return tokenResponse();
      tokens += 1;
      return json(200, { access_token: `tok-${tokens}`, expires_in: 3600, token_type: 'Bearer' });
    }
    const next = sends.shift() ?? json(200, { name: 'projects/p/messages/1' });
    if (next instanceof Error) throw next;
    return next;
  });
  return {
    fetch: fn as unknown as typeof fetch,
    calls,
    tokenCalls: () => calls.filter((c) => c.url === TOKEN_URL),
    sendCalls: () => calls.filter((c) => c.url === SEND_URL),
  };
}
const logger = () => ({ error: jest.fn(), warn: jest.fn() });

describe('FcmClient — access token', () => {
  it('ký JWT RS256 đúng iss, sub, scope, aud, exp; kiểm được bằng khoá công khai', async () => {
    const f = fake([]);
    const now = 1_800_000_000_000;
    const client = new FcmClient(CREDS, { fetch: f.fetch, now: () => now });
    await client.send(MESSAGE);
    const [token] = f.tokenCalls();
    expect(token!.init.method).toBe('POST');
    expect(token!.init.redirect).toBe('error');
    const form = new URLSearchParams(String(token!.init.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const { payload, protectedHeader } = await jwtVerify(
      form.get('assertion')!,
      await importSPKI(publicKey, 'RS256'),
      { currentDate: new Date(now) },
    );
    expect(protectedHeader).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid-test-1' });
    expect(payload).toEqual({
      iss: CREDS.clientEmail,
      sub: CREDS.clientEmail,
      aud: TOKEN_URL,
      scope: FCM_SCOPE,
      iat: now / 1000,
      exp: now / 1000 + 3600,
    });
    expect(f.sendCalls()[0]!.init.headers).toMatchObject({ Authorization: 'Bearer tok-1' });
  });

  it('dùng lại token; xin lại khi còn dưới 60 s; nhiều lượt cùng lúc chỉ xin một lần', async () => {
    const f = fake([]);
    let now = 1_800_000_000_000;
    const client = new FcmClient(CREDS, { fetch: f.fetch, now: () => now });
    await Promise.all([client.send(MESSAGE), client.send(MESSAGE), client.send(MESSAGE)]);
    expect(f.tokenCalls()).toHaveLength(1);
    now += (3600 - 61) * 1000;
    await client.send(MESSAGE);
    expect(f.tokenCalls()).toHaveLength(1);
    now += 2000;
    await client.send(MESSAGE);
    expect(f.tokenCalls()).toHaveLength(2);
    expect(f.sendCalls().at(-1)!.init.headers).toMatchObject({ Authorization: 'Bearer tok-2' });
  });

  it('đổi token bị từ chối (400) → failed, không thu hồi thiết bị, log không kèm nội dung', async () => {
    const log = logger();
    const f = fake([], () => json(400, { error: 'invalid_grant', error_description: 'raw' }));
    const r = await new FcmClient(CREDS, { fetch: f.fetch, logger: log }).send(MESSAGE);
    expect(r).toEqual({ kind: 'failed', code: 'fcm_auth_rejected', revokeDevice: false });
    expect(JSON.stringify(log.error.mock.calls)).not.toMatch(/invalid_grant|raw/);
  });

  it('đổi token lỗi mạng hoặc 503 → thử lại', async () => {
    const down = fake([], () => {
      throw new Error('ECONNRESET');
    });
    expect(await new FcmClient(CREDS, { fetch: down.fetch }).send(MESSAGE)).toEqual({
      kind: 'retry',
      code: 'fcm_auth_network',
    });
    const busy = fake([], () => json(503, {}));
    expect(await new FcmClient(CREDS, { fetch: busy.fetch }).send(MESSAGE)).toEqual({
      kind: 'retry',
      code: 'fcm_auth_unavailable',
    });
  });
});

describe('FcmClient — thân tin', () => {
  it('fid vào message.fid, token vào message.token; data chuỗi; android HIGH, ttl, kênh, tag', async () => {
    const f = fake([]);
    const client = new FcmClient(CREDS, { fetch: f.fetch });
    await client.send(MESSAGE);
    await client.send({ ...MESSAGE, registrationKind: 'token', ttlSeconds: -5 });
    const [fid, token] = f.sendCalls().map((c) => JSON.parse(String(c.init.body)));
    expect(fid).toEqual({
      message: {
        fid: SECRET_CODE,
        notification: { title: 'Sạc đã ngừng', body: 'Vui lòng rút súng' },
        data: { kind: 'charging_ended', session_id: '7', notice_key: 'charging_ended@x' },
        android: {
          priority: 'HIGH',
          ttl: '900s',
          notification: { channel_id: ANDROID_CHANNEL_ID, tag: 'session-7' },
        },
      },
    });
    expect(token.message.token).toBe(SECRET_CODE);
    expect(token.message.fid).toBeUndefined();
    expect(token.message.android.ttl).toBe('0s');
    expect(f.sendCalls()[0]!.init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(f.sendCalls()[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('FcmClient — bảng kết quả', () => {
  const fcmCode = (errorCode: string) => ({
    '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
    errorCode,
  });
  const badField = (field: string) => ({
    '@type': 'type.googleapis.com/google.rpc.BadRequest',
    fieldViolations: [{ field, description: 'raw' }],
  });

  it.each<[string, Response | Error, unknown]>([
    [
      '200',
      json(200, { name: 'projects/p/messages/abc' }),
      { kind: 'sent', messageId: 'projects/p/messages/abc' },
    ],
    [
      '404 UNREGISTERED',
      fcmError(404, 'NOT_FOUND', [fcmCode('UNREGISTERED')]),
      { kind: 'failed', code: 'fcm_unregistered', revokeDevice: true },
    ],
    [
      '404 không nêu UNREGISTERED (project sai)',
      fcmError(404, 'NOT_FOUND'),
      { kind: 'failed', code: 'fcm_not_found', revokeDevice: false },
    ],
    [
      '400 nêu message.fid',
      fcmError(400, 'INVALID_ARGUMENT', [fcmCode('INVALID_ARGUMENT'), badField('message.fid')]),
      { kind: 'failed', code: 'fcm_invalid_argument', revokeDevice: true },
    ],
    [
      '400 nêu trường khác',
      fcmError(400, 'INVALID_ARGUMENT', [badField('message.android.ttl')]),
      { kind: 'failed', code: 'fcm_invalid_argument', revokeDevice: false },
    ],
    [
      '400 nêu message.token khi gửi fid',
      fcmError(400, 'INVALID_ARGUMENT', [badField('message.token')]),
      { kind: 'failed', code: 'fcm_invalid_argument', revokeDevice: false },
    ],
    [
      '403 SENDER_ID_MISMATCH',
      fcmError(403, 'PERMISSION_DENIED', [fcmCode('SENDER_ID_MISMATCH')]),
      { kind: 'failed', code: 'fcm_sender_id_mismatch', revokeDevice: false },
    ],
    [
      '403 thiếu quyền',
      fcmError(403, 'PERMISSION_DENIED'),
      { kind: 'failed', code: 'fcm_forbidden', revokeDevice: false },
    ],
    [
      '429 Retry-After 120',
      fcmError(429, 'RESOURCE_EXHAUSTED', [fcmCode('QUOTA_EXCEEDED')]),
      { kind: 'retry', code: 'fcm_rate_limited' },
    ],
    ['500', fcmError(500, 'INTERNAL'), { kind: 'retry', code: 'fcm_unavailable' }],
    ['503', fcmError(503, 'UNAVAILABLE'), { kind: 'retry', code: 'fcm_unavailable' }],
    ['lỗi mạng', new Error('socket hang up'), { kind: 'retry', code: 'fcm_network' }],
    [
      'timeout',
      Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
      { kind: 'retry', code: 'fcm_network' },
    ],
  ])('%s', async (_label, response, expected) => {
    const log = logger();
    const f = fake([response]);
    const r = await new FcmClient(CREDS, { fetch: f.fetch, logger: log }).send(MESSAGE);
    expect(r).toEqual(expected);
    const logged = JSON.stringify([log.error.mock.calls, log.warn.mock.calls]);
    expect(logged).not.toContain('raw');
    expect(logged).not.toContain(SECRET_CODE);
  });

  it('403 log error cấu hình sai', async () => {
    const log = logger();
    const f = fake([fcmError(403, 'PERMISSION_DENIED', [{ errorCode: 'SENDER_ID_MISMATCH' }])]);
    await new FcmClient(CREDS, { fetch: f.fetch, logger: log }).send(MESSAGE);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('fcm_config_rejected'));
  });

  it('429 và 503 tôn trọng Retry-After (giây hoặc HTTP-date)', async () => {
    const now = Date.parse('2026-12-26T00:00:00Z');
    const f = fake([
      fcmError(429, 'RESOURCE_EXHAUSTED', []),
      json(503, {}, { 'retry-after': 'Sat, 26 Dec 2026 00:02:00 GMT' }),
    ]);
    const client = new FcmClient(CREDS, { fetch: f.fetch, now: () => now });
    expect(await client.send(MESSAGE)).toEqual({ kind: 'retry', code: 'fcm_rate_limited' });
    expect(await client.send(MESSAGE)).toEqual({
      kind: 'retry',
      code: 'fcm_unavailable',
      retryAfterMs: 120_000,
    });
    const g = fake([json(429, {}, { 'retry-after': '90' })]);
    expect(await new FcmClient(CREDS, { fetch: g.fetch }).send(MESSAGE)).toEqual({
      kind: 'retry',
      code: 'fcm_rate_limited',
      retryAfterMs: 90_000,
    });
    expect(retryAfter('abc', now)).toBeUndefined();
    expect(retryAfter('0', now)).toBeUndefined();
    expect(retryAfter('999999', now)).toBe(3_600_000);
  });

  it('401 → xin token mới, gửi lại đúng một lần ngay; vẫn 401 → lỗi tạm', async () => {
    const once = fake([fcmError(401, 'UNAUTHENTICATED'), json(200, { name: 'm/2' })]);
    expect(await new FcmClient(CREDS, { fetch: once.fetch }).send(MESSAGE)).toEqual({
      kind: 'sent',
      messageId: 'm/2',
    });
    expect(once.tokenCalls()).toHaveLength(2);
    expect(once.sendCalls()[1]!.init.headers).toMatchObject({ Authorization: 'Bearer tok-2' });
    const twice = fake([fcmError(401, 'UNAUTHENTICATED'), fcmError(401, 'UNAUTHENTICATED')]);
    expect(await new FcmClient(CREDS, { fetch: twice.fetch }).send(MESSAGE)).toEqual({
      kind: 'retry',
      code: 'fcm_unauthorized',
    });
    expect(twice.sendCalls()).toHaveLength(2);
  });
});

describe('loadFcmCredentials / loadNotificationConfig', () => {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');
  const account = {
    type: 'service_account',
    project_id: CREDS.projectId,
    private_key_id: CREDS.privateKeyId,
    private_key: privateKey,
    client_email: CREDS.clientEmail,
    token_uri: 'https://attacker.invalid/token',
  };

  it('JSON hợp lệ → khoá; token_uri trong JSON bị bỏ qua', async () => {
    const creds = loadFcmCredentials(b64(account));
    expect(creds).toEqual(CREDS);
    const f = fake([]);
    await new FcmClient(creds!, { fetch: f.fetch }).send(MESSAGE);
    expect(f.calls.map((c) => c.url)).toEqual([TOKEN_URL, SEND_URL]);
  });

  it('trống → push tắt, không log', () => {
    const log = logger();
    expect(loadFcmCredentials(undefined, log)).toBeNull();
    expect(loadFcmCredentials('  ', log)).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });

  it.each<[string, string, string]>([
    ['base64 hỏng', 'không-phải-base64!!', 'base64'],
    ['không phải JSON', Buffer.from('xin chào').toString('base64'), 'json'],
    ['mảng JSON', b64([1]), 'json'],
    ['sai type', b64({ ...account, type: 'user' }), 'type'],
    ['thiếu project_id', b64({ ...account, project_id: undefined }), 'project_id'],
    ['project_id lạ', b64({ ...account, project_id: '../evil' }), 'project_id'],
    ['thiếu client_email', b64({ ...account, client_email: '' }), 'client_email'],
    ['khoá không phải PEM', b64({ ...account, private_key: 'abc' }), 'private_key'],
    ['thiếu private_key_id', b64({ ...account, private_key_id: undefined }), 'private_key_id'],
  ])('%s → push tắt, log tên trường, không ném, không lộ nội dung', (_label, raw, field) => {
    const log = logger();
    expect(() => loadFcmCredentials(raw, log)).not.toThrow();
    expect(loadFcmCredentials(raw, log)).toBeNull();
    const logged = log.error.mock.calls.map((c) => String(c[0])).join('\n');
    expect(log.error).toHaveBeenCalledWith(JSON.stringify({ event: 'fcm_config_invalid', field }));
    expect(logged).not.toContain('BEGIN PRIVATE KEY');
    expect(logged).not.toContain(raw.slice(0, 12));
  });

  it('NOTIFICATION_EMAIL_ENABLED: mặc định false; giá trị lạ → không khởi động', () => {
    expect(loadNotificationConfig({}, 3600)).toEqual({
      fcm: null,
      emailEnabled: false,
      refreshTtlS: 3600,
    });
    expect(loadNotificationConfig({ NOTIFICATION_EMAIL_ENABLED: 'true' }).emailEnabled).toBe(true);
    expect(() => loadNotificationConfig({ NOTIFICATION_EMAIL_ENABLED: 'yes' })).toThrow(
      'invalid_notification_config',
    );
    const log = logger();
    expect(loadNotificationConfig({ FCM_SERVICE_ACCOUNT_BASE64: 'x!' }, 3600, log).fcm).toBeNull();
  });
});
