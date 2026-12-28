/**
 * ADR-0034: "Quên mật khẩu" and "Đặt mật khẩu" (link from the email: reset or first-time invite).
 *
 * - Forgot: one email field; the CSMS always answers the same (it never says whether the email
 *   exists), so the page always shows the same "check your inbox" text.
 * - Reset: the token is in the URL fragment (`#token=…`), so it never reaches a server log or a
 *   Referer header; the page reads it once and removes it from the address bar at once. The new
 *   password is typed twice; the CSMS checks the rules and answers with a specific code.
 */
import { Anchor, Button, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { DashboardRole } from '@powerme/shared';
import { Link, useLocation, useNavigate } from 'react-router';
import { useForgotPasswordMutation, useResetPasswordMutation } from '../core/api/api';
import { loginPath } from '../core/auth/authSlice';
import { accountError, PASSWORD_MIN } from '../features/users/format';
import { Notice } from '../ui/Notice';

function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-hero">
        <img
          className="auth-logo"
          src="/brand/powerme-master-lockup.png"
          alt="PowerMe — Empowering every journey home"
          width={260}
          height={151}
        />
        <h1>
          Tài khoản PowerMe <span>· vận hành mạng trụ sạc</span>
        </h1>
      </div>
      <div className="auth-form">
        <Paper p="xl" withBorder className="tile">
          <Stack gap="md">
            <Title order={2} fz="1.5rem">
              {title}
            </Title>
            {children}
          </Stack>
        </Paper>
      </div>
    </div>
  );
}

export function ForgotPasswordPage({ role }: { role: DashboardRole }) {
  const [forgot, { isLoading }] = useForgotPasswordMutation();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await forgot({ email: email.trim() });
    if ('error' in res) return setError(accountError(res.error));
    setSent(true);
  };

  return (
    <AuthFrame title="Quên mật khẩu">
      {sent ? (
        <>
          <Notice tone="ok">
            Nếu {email.trim()} là tài khoản PowerMe đang hoạt động, email có link đặt lại mật khẩu
            sẽ đến trong vài phút. Link dùng được một lần trong 30 phút.
          </Notice>
          <Text size="sm" c="dimmed">
            Không thấy email? Kiểm tra thư rác, hoặc hỏi quản trị viên của bạn.
          </Text>
        </>
      ) : (
        <form onSubmit={submit} aria-label="Quên mật khẩu">
          <Stack gap="md">
            <Text size="sm">Nhập email đăng nhập. Chúng tôi gửi link để bạn đặt mật khẩu mới.</Text>
            <TextInput
              label="Email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              required
              withAsterisk={false}
            />
            {error && <Notice tone="error">{error}</Notice>}
            <Button type="submit" fullWidth disabled={isLoading}>
              {isLoading ? 'Đang gửi…' : 'Gửi link đặt lại mật khẩu'}
            </Button>
          </Stack>
        </form>
      )}
      <Anchor component={Link} to={loginPath(role)} size="sm">
        Quay lại đăng nhập
      </Anchor>
    </AuthFrame>
  );
}

/** Reads `#token=…` once and clears it from the address bar (history, bookmarks, screenshots). */
function useFragmentToken(): string {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => /(?:^#|&)token=([A-Za-z0-9_-]{43})(?:&|$)/.exec(hash)?.[1] ?? '');
  useEffect(() => {
    if (hash) void navigate({ pathname, search, hash: '' }, { replace: true });
  }, [hash, pathname, search, navigate]);
  return token;
}

export function ResetPasswordPage() {
  const token = useFragmentToken();
  const [reset, { isLoading }] = useResetPasswordMutation();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ email: string; invite: boolean } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if ([...password].length < PASSWORD_MIN)
      return setError(`Mật khẩu cần ít nhất ${PASSWORD_MIN} ký tự`);
    if (password !== again) return setError('Hai lần nhập mật khẩu không khớp');
    const res = await reset({ token, new_password: password });
    if ('error' in res) return setError(accountError(res.error));
    setDone({ email: res.data.email, invite: res.data.invite });
  };

  const logins = (
    <Text size="sm">
      Đăng nhập:{' '}
      <Anchor component={Link} to={loginPath('operator_staff')}>
        Trang đơn vị vận hành
      </Anchor>{' '}
      ·{' '}
      <Anchor component={Link} to={loginPath('admin')}>
        Trang quản trị
      </Anchor>
    </Text>
  );

  if (done)
    return (
      <AuthFrame title={done.invite ? 'Đã đặt mật khẩu' : 'Đã đổi mật khẩu'}>
        <Notice tone="ok">
          Mật khẩu của {done.email} đã được đặt.
          {done.invite ? '' : ' Mọi phiên đăng nhập cũ đã bị đăng xuất.'}
        </Notice>
        {logins}
      </AuthFrame>
    );

  if (!token)
    return (
      <AuthFrame title="Link không hợp lệ">
        <Notice tone="error">
          Link thiếu mã hoặc đã bị cắt. Mở lại link trong email, hoặc yêu cầu link mới ở trang đăng
          nhập (“Quên mật khẩu?”).
        </Notice>
        {logins}
      </AuthFrame>
    );

  return (
    <AuthFrame title="Đặt mật khẩu mới">
      <form onSubmit={submit} aria-label="Đặt mật khẩu mới">
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            Ít nhất {PASSWORD_MIN} ký tự, không chứa email hay họ tên, không phải mật khẩu phổ biến.
          </Text>
          <PasswordInput
            label="Mật khẩu mới"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            required
            withAsterisk={false}
          />
          <PasswordInput
            label="Nhập lại mật khẩu mới"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.currentTarget.value)}
            required
            withAsterisk={false}
          />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" fullWidth disabled={isLoading}>
            {isLoading ? 'Đang lưu…' : 'Đặt mật khẩu'}
          </Button>
        </Stack>
      </form>
      {logins}
    </AuthFrame>
  );
}
