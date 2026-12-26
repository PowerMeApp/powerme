/**
 * Gửi push qua Firebase Cloud Messaging HTTP v1 bằng `fetch` (T271-A, ADR-0033). Không thêm thư viện:
 * JWT RS256 ký bằng `jose` (đã có), đổi lấy access token OAuth 2 của service account.
 *
 * - Khoá: `FCM_SERVICE_ACCOUNT_BASE64` = file JSON service account mã hoá base64 một dòng. Trống → push
 *   tắt. Sai định dạng → log error chỉ kèm tên trường hỏng, push tắt, CSMS vẫn khởi động.
 * - Địa chỉ đổi token cố định (`TOKEN_URL`), không lấy `token_uri` trong JSON: JSON lạ không lái được
 *   khoá ký sang máy chủ khác.
 * - Token giữ tới trước khi hết hạn 60 s; nhiều lượt gửi cùng lúc dùng chung một lần xin.
 * - Kết quả là kiểu có nhãn (`sent` / `retry` / `failed`), ánh xạ theo bảng trong ADR-0033. Không trả,
 *   không log thân lỗi của Google; chỉ mã ngắn `fcm_*`.
 */
import { Logger } from '@nestjs/common';
import { importPKCS8, SignJWT } from 'jose';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const ANDROID_CHANNEL_ID = 'charging_alerts_v1';
const TIMEOUT_MS = 8000;
const TOKEN_EARLY_REFRESH_S = 60;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,38}[a-z0-9]$/;

export interface FcmCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  privateKeyId: string;
}

export type PushResult =
  | { kind: 'sent'; messageId: string }
  | { kind: 'retry'; code: string; retryAfterMs?: number }
  | { kind: 'failed'; code: string; revokeDevice: boolean };

export interface PushMessage {
  registrationKind: 'fid' | 'token';
  registrationId: string;
  title: string;
  body: string;
  /** Mọi giá trị là chuỗi (FCM chỉ nhận chuỗi trong `data`). */
  data: Record<string, string>;
  /** Giây còn lại tới `expires_at`; < 0 thì gửi 0. */
  ttlSeconds: number;
  /** `tag` Android: cùng tag thì thông báo mới thay thông báo cũ. */
  tag: string;
}

export interface PushSender {
  send(message: PushMessage): Promise<PushResult>;
}

type Log = Pick<Logger, 'error' | 'warn'>;
const defaultLogger = new Logger('FcmClient');

/**
 * Đọc khoá service account. Trả `null` khi trống (push tắt) hoặc sai (log error, push tắt).
 * Không bao giờ ném và không log nội dung khoá.
 */
export function loadFcmCredentials(
  raw: string | undefined,
  logger: Log = defaultLogger,
): FcmCredentials | null {
  if (raw === undefined || raw.trim() === '') return null;
  const invalid = (field: string): null => {
    logger.error(JSON.stringify({ event: 'fcm_config_invalid', field }));
    return null;
  };
  const text = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return invalid('base64');
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
  } catch {
    return invalid('json');
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return invalid('json');
  const o = json as Record<string, unknown>;
  if (o['type'] !== 'service_account') return invalid('type');
  const projectId = o['project_id'];
  if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) return invalid('project_id');
  const clientEmail = o['client_email'];
  if (typeof clientEmail !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(clientEmail))
    return invalid('client_email');
  const privateKey = o['private_key'];
  if (typeof privateKey !== 'string' || !privateKey.includes('-----BEGIN PRIVATE KEY-----'))
    return invalid('private_key');
  const privateKeyId = o['private_key_id'];
  if (typeof privateKeyId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(privateKeyId))
    return invalid('private_key_id');
  return { projectId, clientEmail, privateKey, privateKeyId };
}

export interface FcmClientOptions {
  fetch?: typeof fetch;
  /** Đồng hồ (ms), để test. */
  now?: () => number;
  logger?: Log;
}

type TokenOutcome = { token: string } | { error: PushResult };

export class FcmClient implements PushSender {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly logger: Log;
  private key: ReturnType<typeof importPKCS8> | null = null;
  private cached: { token: string; refreshAt: number } | null = null;
  private inflight: Promise<TokenOutcome> | null = null;

  constructor(
    private readonly credentials: FcmCredentials,
    options: FcmClientOptions = {},
  ) {
    this.fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? Date.now;
    this.logger = options.logger ?? defaultLogger;
  }

  get projectId(): string {
    return this.credentials.projectId;
  }

  async send(message: PushMessage): Promise<PushResult> {
    let auth = await this.accessToken(false);
    if ('error' in auth) return auth.error;
    let result = await this.post(message, auth.token);
    if (result !== 'unauthorized') return result;
    // 401: token có thể đã bị thu hồi phía Google. Xin token mới, gửi lại đúng một lần ngay.
    auth = await this.accessToken(true);
    if ('error' in auth) return auth.error;
    result = await this.post(message, auth.token);
    return result === 'unauthorized' ? { kind: 'retry', code: 'fcm_unauthorized' } : result;
  }

  /** Thân tin FCM (export cho test và script gửi thử). */
  static body(message: PushMessage): unknown {
    const ttl = Math.max(0, Math.floor(message.ttlSeconds));
    return {
      message: {
        [message.registrationKind === 'fid' ? 'fid' : 'token']: message.registrationId,
        notification: { title: message.title, body: message.body },
        data: message.data,
        android: {
          priority: 'HIGH',
          ttl: `${ttl}s`,
          notification: { channel_id: ANDROID_CHANNEL_ID, tag: message.tag },
        },
      },
    };
  }

  private async post(message: PushMessage, token: string): Promise<PushResult | 'unauthorized'> {
    let response: Response;
    try {
      response = await this.fetch(
        `https://fcm.googleapis.com/v1/projects/${this.credentials.projectId}/messages:send`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(FcmClient.body(message)),
        },
      );
    } catch {
      return { kind: 'retry', code: 'fcm_network' };
    }
    const status = response.status;
    const json = await response.json().catch(() => null);
    if (status === 200) {
      const name = (json as { name?: unknown } | null)?.name;
      return typeof name === 'string' && name.length > 0 && name.length <= 300
        ? { kind: 'sent', messageId: name }
        : { kind: 'sent', messageId: 'unknown' };
    }
    if (status === 401) return 'unauthorized';
    const { errorCode, fields } = errorDetails(json);
    if (status === 404) {
      // Chỉ thu hồi khi FCM nêu đúng UNREGISTERED: 404 trần có thể là project_id sai (cấu hình),
      // thu hồi theo đó sẽ xoá mọi thiết bị.
      return errorCode === 'UNREGISTERED'
        ? { kind: 'failed', code: 'fcm_unregistered', revokeDevice: true }
        : { kind: 'failed', code: 'fcm_not_found', revokeDevice: false };
    }
    if (status === 400) {
      const field = message.registrationKind === 'fid' ? 'message.fid' : 'message.token';
      return { kind: 'failed', code: 'fcm_invalid_argument', revokeDevice: fields.includes(field) };
    }
    if (status === 403) {
      this.logger.error(
        JSON.stringify({
          event: 'fcm_config_rejected',
          code: errorCode === 'SENDER_ID_MISMATCH' ? 'fcm_sender_id_mismatch' : 'fcm_forbidden',
        }),
      );
      return {
        kind: 'failed',
        code: errorCode === 'SENDER_ID_MISMATCH' ? 'fcm_sender_id_mismatch' : 'fcm_forbidden',
        revokeDevice: false,
      };
    }
    if (status === 429) {
      const retryAfterMs = retryAfter(response.headers.get('retry-after'), this.now());
      return { kind: 'retry', code: 'fcm_rate_limited', ...(retryAfterMs ? { retryAfterMs } : {}) };
    }
    if (status >= 500) {
      const retryAfterMs = retryAfter(response.headers.get('retry-after'), this.now());
      return { kind: 'retry', code: 'fcm_unavailable', ...(retryAfterMs ? { retryAfterMs } : {}) };
    }
    return { kind: 'failed', code: 'fcm_rejected', revokeDevice: false };
  }

  private accessToken(force: boolean): Promise<TokenOutcome> {
    if (!force && this.cached && this.now() < this.cached.refreshAt)
      return Promise.resolve({ token: this.cached.token });
    if (force) this.cached = null;
    if (!this.inflight) {
      this.inflight = this.exchange().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async exchange(): Promise<TokenOutcome> {
    const c = this.credentials;
    let assertion: string;
    try {
      this.key ??= importPKCS8(c.privateKey, 'RS256');
      const iat = Math.floor(this.now() / 1000);
      assertion = await new SignJWT({ scope: FCM_SCOPE })
        .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: c.privateKeyId })
        .setIssuer(c.clientEmail)
        .setSubject(c.clientEmail)
        .setAudience(TOKEN_URL)
        .setIssuedAt(iat)
        .setExpirationTime(iat + 3600)
        .sign(await this.key);
    } catch {
      this.key = null;
      this.logger.error(JSON.stringify({ event: 'fcm_config_invalid', field: 'private_key' }));
      return { error: { kind: 'failed', code: 'fcm_key_invalid', revokeDevice: false } };
    }
    let response: Response;
    try {
      response = await this.fetch(TOKEN_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      });
    } catch {
      return { error: { kind: 'retry', code: 'fcm_auth_network' } };
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      // invalid_grant, khoá bị thu hồi, đồng hồ lệch: cấu hình sai, không thu hồi thiết bị.
      this.logger.error(
        JSON.stringify({ event: 'fcm_auth_rejected', http_status: response.status }),
      );
      return { error: { kind: 'failed', code: 'fcm_auth_rejected', revokeDevice: false } };
    }
    if (!response.ok) return { error: { kind: 'retry', code: 'fcm_auth_unavailable' } };
    const json = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    const token = json?.access_token;
    const expiresIn = Number(json?.expires_in);
    if (typeof token !== 'string' || token.length === 0 || !(expiresIn > 0))
      return { error: { kind: 'retry', code: 'fcm_auth_unavailable' } };
    this.cached = {
      token,
      refreshAt: this.now() + Math.max(0, expiresIn - TOKEN_EARLY_REFRESH_S) * 1000,
    };
    return { token };
  }
}

/** `error.details[]` của Google API: mã FCM (`FcmError.errorCode`) và các trường bị nêu tên. */
function errorDetails(json: unknown): { errorCode?: string; fields: string[] } {
  const details = (json as { error?: { details?: unknown } } | null)?.error?.details;
  if (!Array.isArray(details)) return { fields: [] };
  let errorCode: string | undefined;
  const fields: string[] = [];
  for (const d of details as Record<string, unknown>[]) {
    if (typeof d?.['errorCode'] === 'string') errorCode = d['errorCode'];
    const violations = d?.['fieldViolations'];
    if (Array.isArray(violations))
      for (const v of violations as Record<string, unknown>[])
        if (typeof v?.['field'] === 'string') fields.push(v['field']);
  }
  return { errorCode, fields };
}

/** `Retry-After`: số giây hoặc HTTP-date. Trả ms (tối đa 1 giờ), hoặc undefined. */
export function retryAfter(header: string | null, nowMs: number): number | undefined {
  if (!header) return undefined;
  const v = header.trim();
  let ms: number;
  if (/^\d{1,6}$/.test(v)) ms = Number(v) * 1000;
  else {
    const at = Date.parse(v);
    if (Number.isNaN(at)) return undefined;
    ms = at - nowMs;
  }
  return ms > 0 ? Math.min(ms, 3_600_000) : undefined;
}
