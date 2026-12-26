/**
 * Gửi email văn bản thuần (T271-A, tách từ `sendRegistrationEmail` của BE-30).
 *
 * Dùng chung cấu hình `REGISTRATION_*` và `RESEND_API_KEY` của email OTP đăng ký: một hộp thư gửi
 * cho cả OTP và thông báo phiên sạc. `REGISTRATION_EMAIL_PROVIDER` = `resend` (mặc định) | `gmail`.
 *
 * Lỗi luôn là `MailUnavailableError` (message `mail unavailable`, như trước khi tách) kèm `retryable`:
 * thiếu cấu hình, Resend 4xx (trừ 408/429), SMTP 5xx → không thử lại; còn lại (mạng, timeout, 5xx,
 * SMTP 4xx) → thử lại được. Không đưa địa chỉ, nội dung hay phản hồi của nhà cung cấp vào lỗi.
 */
import nodemailer from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export class MailUnavailableError extends Error {
  constructor(
    readonly retryable: boolean,
    /** Mã ngắn cho nhật ký: `mail_not_configured`, `mail_rejected`, `mail_unavailable`. */
    readonly code: string,
  ) {
    super('mail unavailable');
  }
}

export type MailSender = (message: MailMessage) => Promise<void>;

export async function sendMail({ to, subject, text }: MailMessage): Promise<void> {
  const provider = process.env['REGISTRATION_EMAIL_PROVIDER'] || 'resend';
  if (provider === 'gmail') {
    const user = process.env['REGISTRATION_GMAIL_USER'];
    const pass = process.env['REGISTRATION_GMAIL_APP_PASSWORD'];
    if (!user || !pass) throw new MailUnavailableError(false, 'mail_not_configured');
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    try {
      await transport.sendMail({ from: user, to: { name: '', address: to }, subject, text });
    } catch (err) {
      const status = Number((err as { responseCode?: unknown }).responseCode);
      throw status >= 500 && status < 600
        ? new MailUnavailableError(false, 'mail_rejected')
        : new MailUnavailableError(true, 'mail_unavailable');
    }
    return;
  }
  if (provider !== 'resend') throw new MailUnavailableError(false, 'mail_not_configured');
  const token = process.env['RESEND_API_KEY'];
  const from = process.env['REGISTRATION_EMAIL_FROM'];
  if (!from || !token) throw new MailUnavailableError(false, 'mail_not_configured');
  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
  } catch {
    throw new MailUnavailableError(true, 'mail_unavailable');
  }
  if (!response.ok) {
    const s = response.status;
    const permanent = s >= 400 && s < 500 && s !== 408 && s !== 429;
    throw new MailUnavailableError(!permanent, permanent ? 'mail_rejected' : 'mail_unavailable');
  }
}
