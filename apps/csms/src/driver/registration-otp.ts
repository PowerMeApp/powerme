import nodemailer from 'nodemailer';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DriverApiError } from './driver-auth.js';

export class RegistrationOtp {
  private readonly key = randomBytes(32);
  private readonly challenges = new Map<
    string,
    { digest: Buffer; expires: number; attempts: number }
  >();
  private readonly sends = new Map<string, number[]>();

  constructor(
    private readonly deliver = sendRegistrationEmail,
    private readonly now = Date.now,
  ) {}

  private digest(email: string, code: string) {
    return createHmac('sha256', this.key).update(email).update('\0').update(code).digest();
  }

  async request(email: string, ip: string) {
    if (/[<>,;:"\\]/.test(email)) throw new DriverApiError(400, 'invalid_email');
    const now = this.now();
    for (const [key, times] of this.sends) {
      if (times[times.length - 1]! <= now - 3600_000) this.sends.delete(key);
    }
    for (const [key, challenge] of this.challenges) {
      if (challenge.expires <= now) this.challenges.delete(key);
    }
    const emailKey = 'email:' + email;
    const ipKey = 'ip:' + ip;
    const recent = (key: string) => (this.sends.get(key) ?? []).filter((t) => t > now - 3600_000);
    const emailTimes = recent(emailKey);
    const ipTimes = recent(ipKey);
    if (emailTimes.some((t) => t > now - 60_000) || emailTimes.length >= 5 || ipTimes.length >= 30)
      throw new DriverApiError(429, 'otp_rate_limited');
    this.sends.set(emailKey, [...emailTimes, now]);
    this.sends.set(ipKey, [...ipTimes, now]);
    const previous = this.challenges.get(email);
    let code: string;
    do {
      code = randomInt(1_000_000).toString().padStart(6, '0');
    } while (previous && timingSafeEqual(previous.digest, this.digest(email, code)));
    const challenge = { digest: this.digest(email, code), expires: now + 300_000, attempts: 0 };
    this.challenges.set(email, challenge);
    try {
      await this.deliver(email, code);
    } catch {
      if (this.challenges.get(email) === challenge) this.challenges.delete(email);
      throw new DriverApiError(503, 'otp_delivery_unavailable');
    }
  }

  consume(email: string, code: unknown) {
    const challenge = this.challenges.get(email);
    if (!challenge || challenge.expires <= this.now() || challenge.attempts >= 5)
      throw new DriverApiError(400, 'otp_invalid_or_expired');
    challenge.attempts++;
    if (
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code) ||
      !timingSafeEqual(challenge.digest, this.digest(email, code))
    )
      throw new DriverApiError(400, 'otp_invalid_or_expired');
    this.challenges.delete(email);
  }
}

export async function sendRegistrationEmail(email: string, code: string) {
  const subject = 'Mã xác minh đăng ký PowerMe';
  const text = 'Mã xác minh của bạn là ' + code + '. Mã có hiệu lực 5 phút.';
  const provider = process.env['REGISTRATION_EMAIL_PROVIDER'] || 'resend';
  if (provider === 'gmail') {
    const user = process.env['REGISTRATION_GMAIL_USER'];
    const pass = process.env['REGISTRATION_GMAIL_APP_PASSWORD'];
    if (!user || !pass) throw new Error('mail unavailable');
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    await transport.sendMail({ from: user, to: { name: '', address: email }, subject, text });
    return;
  }
  if (provider !== 'resend') throw new Error('mail unavailable');
  const token = process.env['RESEND_API_KEY'];
  const from = process.env['REGISTRATION_EMAIL_FROM'];
  if (!from || !token) throw new Error('mail unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [email],
      subject,
      text,
    }),
  });
  if (!response.ok) throw new Error('mail unavailable');
}
