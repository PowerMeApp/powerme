/**
 * Mã dùng một lần cho tài khoản dashboard (migration 0060, ADR-0035): đặt lại mật khẩu.
 *
 * - Mã = 32 byte ngẫu nhiên (base64url, 43 ký tự). DB chỉ lưu SHA-256; mã thật chỉ nằm trong email.
 *   Mã có 256 bit ngẫu nhiên nên băm nhanh là đủ (không như mật khẩu); tra theo hash là so khớp
 *   hằng thời gian ở mức ứng dụng vì không có chuỗi bí mật nào được so từng ký tự.
 * - Cấp mã mới thì mọi mã chưa dùng của người đó bị huỷ: chỉ link mới nhất dùng được.
 * - Cấp và dùng mã đều khóa hàng người dùng trước hàng mã. Khi dùng, kiểm chưa dùng, chưa huỷ, chưa hết hạn rồi
 *   đánh dấu đã dùng. Đổi mật khẩu bằng bất kỳ cách nào cũng huỷ mọi mã còn lại (`voidTokens`).
 */
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';

export type TokenPurpose = 'password_reset';

export const TOKEN_TTL_MS: Record<TokenPurpose, number> = {
  password_reset: 30 * 60_000,
};

/** 43 ký tự base64url = 32 byte; mọi chuỗi khác bị từ chối trước khi chạm DB. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

type Client = Pick<PoolClient, 'query'>;

// Cùng thứ tự khóa với UPDATE users khi đổi mật khẩu.
async function lockTokenOwner(client: Client, userId: string | number): Promise<boolean> {
  const result = await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [
    userId,
  ]);
  return Boolean(result.rowCount);
}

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
  if (!(await lockTokenOwner(client, userId))) throw new Error('Account token owner missing');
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
  const hash = hashToken(token);
  const owner = (
    await client.query<{ user_id: string }>(
      'SELECT user_id::text AS user_id FROM account_tokens WHERE token_hash = $1',
      [hash],
    )
  ).rows[0];
  if (!owner || !(await lockTokenOwner(client, owner.user_id))) return null;
  const result = await client.query<{ user_id: string; purpose: TokenPurpose }>(
    `UPDATE account_tokens SET used_at = clock_timestamp()
     WHERE token_hash = $1 AND user_id = $2 AND used_at IS NULL AND voided_at IS NULL
       AND expires_at > clock_timestamp()
     RETURNING user_id::text AS user_id, purpose`,
    [hash, owner.user_id],
  );
  const used = result.rows[0];
  return used ? { userId: used.user_id, purpose: used.purpose } : null;
}
