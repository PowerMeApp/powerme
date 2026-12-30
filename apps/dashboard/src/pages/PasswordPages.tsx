/**
 * ADR-0035 / T272: "Đổi mật khẩu lần đầu" and "Đặt lại mật khẩu" (link an Admin had emailed).
 * There is no self-service "Quên mật khẩu": a user who forgot asks an Admin to send a link.
 *
 * - First password: forced after the first login with the password an Admin set.
 * - Reset: the token is in the URL fragment (`#token=…`), so it never reaches a server log or a
 *   Referer header; the page reads it once and removes it from the address bar at once. The new
 *   password is typed twice; the CSMS checks the rules and answers with a specific code.
 */
import { Anchor, Button, Paper, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { DashboardRole } from '@powerme/shared';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useChangeMyPasswordMutation, useResetPasswordMutation } from '../core/api/api';
import { homePath, loggedOut, loginPath } from '../core/auth/authSlice';
import { useAppDispatch, useAppSelector } from '../core/store/store';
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

/**
 * T272: first login with the password an Admin set. The only screen this account can open until the
 * password is changed (the CSMS refuses every other call with 403 `password_change_required`, so this
 * is not just hiding menus). Once changed, the CSMS returns new tokens and the area opens.
 */
export function FirstPasswordPage({ role }: { role: DashboardRole }) {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const [change, { isLoading }] = useChangeMyPasswordMutation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!user) return <Navigate to={loginPath(role)} replace />;
  if (user.role !== role || !user.password_change_required)
    return <Navigate to={homePath(user.role)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if ([...next].length < PASSWORD_MIN)
      return setError(`Mật khẩu mới cần ít nhất ${PASSWORD_MIN} ký tự`);
    if (next !== again) return setError('Hai lần nhập mật khẩu mới không khớp');
    const res = await change({ current_password: current, new_password: next });
    if ('error' in res) return setError(accountError(res.error));
    // The mutation stored the new tokens and cleared the flag; the guard now lets the area open.
  };

  return (
    <AuthFrame title="Đổi mật khẩu lần đầu">
      <form onSubmit={submit} aria-label="Đổi mật khẩu lần đầu">
        <Stack gap="md">
          <Text size="sm">
            Mật khẩu hiện tại do quản trị viên đặt. Hãy đặt mật khẩu của riêng bạn để tiếp tục; việc
            này chỉ làm một lần.
          </Text>
          <PasswordInput
            label="Mật khẩu hiện tại (trong email chào mừng)"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.currentTarget.value)}
            required
            withAsterisk={false}
          />
          <PasswordInput
            label="Mật khẩu mới"
            autoComplete="new-password"
            description={`Ít nhất ${PASSWORD_MIN} ký tự, không chứa email hay họ tên, khác mật khẩu hiện tại.`}
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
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
            {isLoading ? 'Đang đổi…' : 'Đổi mật khẩu và tiếp tục'}
          </Button>
        </Stack>
      </form>
      <Anchor component="button" type="button" size="sm" onClick={() => dispatch(loggedOut())}>
        Đăng xuất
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
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if ([...password].length < PASSWORD_MIN)
      return setError(`Mật khẩu cần ít nhất ${PASSWORD_MIN} ký tự`);
    if (password !== again) return setError('Hai lần nhập mật khẩu không khớp');
    const res = await reset({ token, new_password: password });
    if ('error' in res) return setError(accountError(res.error));
    setDone(res.data.email);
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
      <AuthFrame title="Đã đổi mật khẩu">
        <Notice tone="ok">
          Mật khẩu của {done} đã được đặt lại. Mọi phiên đăng nhập cũ đã bị đăng xuất.
        </Notice>
        {logins}
      </AuthFrame>
    );

  if (!token)
    return (
      <AuthFrame title="Link không hợp lệ">
        <Notice tone="error">
          Link thiếu mã hoặc đã bị cắt. Mở lại link trong email, hoặc nhờ quản trị viên gửi link
          mới.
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
