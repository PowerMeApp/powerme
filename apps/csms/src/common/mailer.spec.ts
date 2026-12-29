/**
 * T271-A — `sendMail` (tách từ email OTP đăng ký). Gmail qua nodemailer giả, Resend qua `fetch` giả.
 * Phân loại `retryable` cho hàng đợi thông báo. Test OTP cũ (`registration-otp.spec.ts`) giữ nguyên.
 */
import nodemailer from 'nodemailer';
import { MailUnavailableError, sendMail } from './mailer.js';

const MESSAGE = {
  to: 'driver@example.invalid',
  subject: 'Sạc đã ngừng',
  text: 'Vui lòng rút súng',
};

describe('sendMail', () => {
  const env = process.env;
  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });

  describe('gmail', () => {
    beforeEach(() => {
      process.env = {
        ...env,
        REGISTRATION_EMAIL_PROVIDER: 'gmail',
        REGISTRATION_GMAIL_USER: 'sender@example.invalid',
        REGISTRATION_GMAIL_APP_PASSWORD: 'fixture',
      };
    });

    it('gửi qua SMTP TLS từ tài khoản xác thực', async () => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      const send = jest.spyOn(transport, 'sendMail');
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
      await sendMail(MESSAGE);
      expect(send).toHaveBeenCalledWith({
        from: 'sender@example.invalid',
        to: { name: '', address: 'driver@example.invalid' },
        subject: 'Sạc đã ngừng',
        text: 'Vui lòng rút súng',
      });
    });

    it.each([
      [550, false, 'mail_rejected'],
      [421, true, 'mail_unavailable'],
      [undefined, true, 'mail_unavailable'],
    ])('SMTP lỗi %s → retryable %s', async (responseCode, retryable, code) => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      jest
        .spyOn(transport, 'sendMail')
        .mockRejectedValue(Object.assign(new Error('raw smtp'), { responseCode }) as never);
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
      const err = await sendMail(MESSAGE).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MailUnavailableError);
      expect(err).toMatchObject({ retryable, code, message: 'mail unavailable' });
    });

    it('thiếu App Password → không thử lại', async () => {
      delete process.env['REGISTRATION_GMAIL_APP_PASSWORD'];
      await expect(sendMail(MESSAGE)).rejects.toMatchObject({
        retryable: false,
        code: 'mail_not_configured',
      });
    });
  });

  describe('resend', () => {
    beforeEach(() => {
      process.env = {
        ...env,
        REGISTRATION_EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'fixture-key',
        REGISTRATION_EMAIL_FROM: 'PowerMe <no-reply@example.invalid>',
      };
    });

    it('gọi API Resend với địa chỉ, tiêu đề, nội dung', async () => {
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('{}', { status: 200 }));
      await sendMail(MESSAGE);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://api.resend.com/emails');
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(JSON.parse(String(init!.body))).toEqual({
        from: 'PowerMe <no-reply@example.invalid>',
        to: ['driver@example.invalid'],
        subject: 'Sạc đã ngừng',
        text: 'Vui lòng rút súng',
      });
    });

    it.each([
      [422, false, 'mail_rejected'],
      [429, true, 'mail_unavailable'],
      [503, true, 'mail_unavailable'],
    ])('HTTP %s → retryable %s', async (status, retryable, code) => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('raw', { status }));
      await expect(sendMail(MESSAGE)).rejects.toMatchObject({ retryable, code });
    });

    it('lỗi mạng → thử lại; thiếu khoá → không thử lại', async () => {
      jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNRESET'));
      await expect(sendMail(MESSAGE)).rejects.toMatchObject({ retryable: true });
      delete process.env['RESEND_API_KEY'];
      await expect(sendMail(MESSAGE)).rejects.toMatchObject({
        retryable: false,
        code: 'mail_not_configured',
      });
    });
  });
});
