import nodemailer from 'nodemailer';
import { RegistrationOtp, sendRegistrationEmail } from './registration-otp.js';

function setup() {
  let now = 1000;
  const codes: string[] = [];
  const service = new RegistrationOtp(
    async (_email, code) => {
      codes.push(code);
    },
    () => now,
  );
  return {
    service,
    codes,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('xác minh email đăng ký', () => {
  const email = 'driver@example.invalid';
  it('giới hạn gửi lại, thay mã cũ và chỉ cho dùng mã mới một lần', async () => {
    const { service, codes, advance } = setup();
    await service.request(email, 'ip1');
    advance(59_999);
    await expect(service.request(email, 'ip2')).rejects.toThrow('otp_rate_limited');
    advance(1);
    await service.request(email, 'ip2');
    expect(() => service.consume(email, codes[0])).toThrow('otp_invalid_or_expired');
    service.consume(email, codes[1]);
    expect(() => service.consume(email, codes[1])).toThrow('otp_invalid_or_expired');
  });

  it('từ chối đúng tại mốc hết hạn và cho gửi mã mới', async () => {
    const { service, codes, advance } = setup();
    await service.request(email, 'ip');
    advance(300_000);
    expect(() => service.consume(email, codes[0])).toThrow('otp_invalid_or_expired');
    await service.request(email, 'ip');
    service.consume(email, codes[1]);
  });

  it('khóa sau năm lần nhập sai; mã chỉ dùng được cho email nhận', async () => {
    const { service, codes } = setup();
    await service.request(email, 'ip');
    expect(() => service.consume('other@example.invalid', codes[0])).toThrow();
    for (let i = 0; i < 5; i++) expect(() => service.consume(email, 'wrong')).toThrow();
    expect(() => service.consume(email, codes[0])).toThrow();
  });

  it('giới hạn năm lượt gửi mỗi giờ dù thay IP', async () => {
    const { service, advance } = setup();
    for (let i = 0; i < 5; i++) {
      await service.request(email, 'ip' + i);
      advance(60_000);
    }
    await expect(service.request(email, 'another')).rejects.toThrow('otp_rate_limited');
    advance(55 * 60_000);
    await service.request(email, 'another');
  });

  it('giới hạn số email khác nhau trên cùng một IP', async () => {
    const { service } = setup();
    for (let i = 0; i < 30; i++) await service.request('a' + i + '@example.invalid', 'ip');
    await expect(service.request(email, 'ip')).rejects.toThrow('otp_rate_limited');
  });

  it('lỗi nhà cung cấp không để lại mã hợp lệ', async () => {
    let failedCode = '';
    const service = new RegistrationOtp(async (_email, code) => {
      failedCode = code;
      throw new Error();
    });
    await expect(service.request(email, 'ip')).rejects.toThrow('otp_delivery_unavailable');
    expect(() => service.consume(email, failedCode)).toThrow();
  });
});

describe('gửi OTP qua Gmail SMTP', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = {
      ...env,
      REGISTRATION_EMAIL_PROVIDER: 'gmail',
      REGISTRATION_GMAIL_USER: 'sender@example.invalid',
      REGISTRATION_GMAIL_APP_PASSWORD: 'fixture',
    };
  });
  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });

  it('dùng TLS và gửi mã từ tài khoản xác thực tới email đăng ký', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const send = jest.spyOn(transport, 'sendMail');
    const create = jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
    await sendRegistrationEmail('driver@example.invalid', '012345');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: 'sender@example.invalid', pass: 'fixture' },
      }),
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'sender@example.invalid',
        to: { name: '', address: 'driver@example.invalid' },
        text: expect.stringContaining('012345'),
      }),
    );
  });

  it('thiếu App Password thì từ chối gửi', async () => {
    delete process.env['REGISTRATION_GMAIL_APP_PASSWORD'];
    await expect(sendRegistrationEmail('driver@example.invalid', '012345')).rejects.toThrow(
      'mail unavailable',
    );
  });
});
