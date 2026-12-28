/**
 * Mã dùng một lần cho tài khoản dashboard (migration 0060, ADR-0034): đặt lại mật khẩu và lời mời.
 *
 * - Mã = 32 byte ngẫu nhiên (base64url, 43 ký tự). DB chỉ lưu SHA-256; mã thật chỉ nằm trong email.
 *   Mã có 256 bit ngẫu nhiên nên băm nhanh là đủ (không như mật khẩu); tra theo hash là so khớp
 *   hằng thời gian ở mức ứng dụng vì không có chuỗi bí mật nào được so từng ký tự.
 * - Cấp mã mới thì mọi mã chưa dùng của người đó (mọi mục đích) bị huỷ: chỉ link mới nhất dùng được.
 * - Dùng mã: khoá hàng trong transaction của bên gọi, kiểm chưa dùng, chưa huỷ, chưa hết hạn, rồi
 *   đánh dấu đã dùng. Đổi mật khẩu bằng bất kỳ cách nào cũng huỷ mọi mã còn lại (`voidTokens`).
 */
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';

export type TokenPurpose = 'password_reset' | 'invite';

export const TOKEN_TTL_MS: Record<TokenPurpose, number> = {
  password_reset: 30 * 60_000,
  invite: 72 * 3600_000,
};

/** 43 ký tự base64url = 32 byte; mọi chuỗi khác bị từ chối trước khi chạm DB. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

type Client = Pick<PoolClient, 'query'>;

/** Huỷ mọi mã chưa dùng của người dùng. */
export async function voidTokens(client: Client, userId: string | number): Promise<void> {
  await client.query(
    `UPDATE account_tokens SET voided_at = now()
     WHERE user_id = $1 AND used_at IS NULL AND voided_at IS NULL`,
    [userId],
  );
}

/** Huỷ mã cũ rồi cấp mã mới; trả mã thật (chỉ để đưa vào email) và hạn. */
export async function issueToken(
  client: Client,
  userId: string | number,
  purpose: TokenPurpose,
): Promise<{ token: string; expiresAt: Date }> {
  await voidTokens(client, userId);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS[purpose]);
  await client.query(
    `INSERT INTO account_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [userId, purpose, hashToken(token), expiresAt],
  );
  return { token, expiresAt };
}

/**
 * Dùng mã trong transaction của bên gọi. `null` = sai, đã dùng, đã huỷ hoặc hết hạn (bên gọi trả
 * cùng một lỗi cho mọi trường hợp). Thành công → đánh dấu đã dùng, trả người dùng và mục đích.
 */
export async function consumeToken(
  client: Client,
  token: string,
): Promise<{ userId: string; purpose: TokenPurpose } | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  const row = (
    await client.query<{ id: string; user_id: string; purpose: TokenPurpose; usable: boolean }>(
      `SELECT id::text AS id, user_id::text AS user_id, purpose,
         (used_at IS NULL AND voided_at IS NULL AND expires_at > now()) AS usable
       FROM account_tokens WHERE token_hash = $1 FOR UPDATE`,
      [hashToken(token)],
    )
  ).rows[0];
  if (!row?.usable) return null;
  await client.query('UPDATE account_tokens SET used_at = now() WHERE id = $1', [row.id]);
  return { userId: row.user_id, purpose: row.purpose };
}
