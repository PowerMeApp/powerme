/**
 * ADR-0034: "Hồ sơ của tôi" for Admins and Operator staff (GET|PATCH /api/auth/v1/me, PUT
 * …/me/password). Shows the account (role, master Admin, company, staff role, status), the stations
 * an Operator may work on (links to each station), edits name and phone, and changes the password:
 * the CSMS signs out every other session and returns a new token pair, so this one carries on.
 */
import {
  Anchor,
  Button,
  Group,
  Loader,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { MyProfile } from '@powerme/shared';
import {
  useChangeMyPasswordMutation,
  useMyProfileQuery,
  useUpdateMyProfileMutation,
} from '../core/api/api';
import { InfoList } from '../features/payments/detail';
import { accountError, PASSWORD_MIN, ROLE, STAFF_ROLE, STATUS } from '../features/users/format';
import { Notice, type Note } from '../ui/Notice';
import { PageHeader, Section } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

function AccountInfo({ me }: { me: MyProfile }) {
  const [status, tone] = STATUS[me.account_status];
  return (
    <Section label="Tài khoản">
      <InfoList
        rows={[
          ['Email', me.email],
          [
            'Vai trò',
            <Group key="role" gap={6}>
              {ROLE[me.role]}
              {me.is_master && <StatusBadge tone="ok">Quản trị viên chính</StatusBadge>}
            </Group>,
          ],
          ...(me.operator
            ? ([
                ['Đơn vị vận hành', me.operator.legal_name ?? '—'],
                ['Chức vụ', me.staff_role ? STAFF_ROLE[me.staff_role] : '—'],
              ] as [string, string][])
            : []),
          [
            'Trạng thái',
            <StatusBadge key="status" tone={tone}>
              {status}
            </StatusBadge>,
          ],
          ['Ngày tạo', day(me.created_at)],
        ]}
      />
    </Section>
  );
}

function Stations({ me }: { me: MyProfile }) {
  if (me.role !== 'operator_staff') return null;
  const sites = me.sites ?? [];
  return (
    <Section label="Trạm được phân công">
      {sites.length === 0 ? (
        <Text size="sm" c="dimmed">
          Bạn chưa được gán trạm nào. Liên hệ quản trị viên để được gán trạm.
        </Text>
      ) : (
        <ul className="plain-list" aria-label="Trạm được phân công">
          {sites.map((s) => (
            <li key={s.id}>
              <Anchor component={Link} to={`/operator/stations/${s.id}`}>
                {s.site_name}
              </Anchor>{' '}
              <span className="muted small">{s.site_code}</span>
              {s.id === me.current_site_id && (
                <>
                  {' '}
                  <StatusBadge tone="muted" size="sm">
                    Đang thao tác
                  </StatusBadge>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function EditProfile({ me, onNote }: { me: MyProfile; onNote: (n: Note) => void }) {
  const [update, { isLoading }] = useUpdateMyProfileMutation();
  const [name, setName] = useState(me.full_name);
  const [phone, setPhone] = useState(me.phone_number ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setName(me.full_name);
    setPhone(me.phone_number ?? '');
  }, [me.full_name, me.phone_number]);
  const changed = name.trim() !== me.full_name || phone.trim() !== (me.phone_number ?? '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Nhập họ tên');
    const res = await update({
      ...(name.trim() !== me.full_name ? { full_name: name.trim() } : {}),
      ...(phone.trim() !== (me.phone_number ?? '') ? { phone_number: phone.trim() || null } : {}),
    });
    if ('error' in res)
      return setError(
        (res.error as { code?: string }).code === 'phone_taken'
          ? 'Số điện thoại đã được dùng cho tài khoản khác'
          : (res.error as { code?: string }).code === 'invalid_input'
            ? 'Số điện thoại không hợp lệ'
            : accountError(res.error),
      );
    onNote({ tone: 'ok', text: 'Đã lưu thông tin cá nhân.' });
  };

  return (
    <Section label="Thông tin cá nhân">
      <form onSubmit={submit} aria-label="Thông tin cá nhân">
        <Stack gap="sm" maw={420}>
          <TextInput
            label="Họ tên"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <TextInput
            label="Số điện thoại (để trống để xoá)"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.currentTarget.value)}
          />
          <Text size="xs" c="dimmed">
            Email đăng nhập không đổi ở đây; nhờ quản trị viên nếu cần.
          </Text>
          {error && <Notice tone="error">{error}</Notice>}
          <Group>
            <Button type="submit" disabled={!changed || isLoading}>
              {isLoading ? 'Đang lưu…' : 'Lưu'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Section>
  );
}

function ChangePassword({ onNote }: { onNote: (n: Note) => void }) {
  const [change, { isLoading }] = useChangeMyPasswordMutation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if ([...next].length < PASSWORD_MIN)
      return setError(`Mật khẩu mới cần ít nhất ${PASSWORD_MIN} ký tự`);
    if (next !== again) return setError('Hai lần nhập mật khẩu mới không khớp');
    const res = await change({ current_password: current, new_password: next });
    if ('error' in res) return setError(accountError(res.error));
    setCurrent('');
    setNext('');
    setAgain('');
    onNote({
      tone: 'ok',
      text: 'Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất; email báo đã được gửi tới bạn.',
    });
  };

  return (
    <Section label="Đổi mật khẩu">
      <form onSubmit={submit} aria-label="Đổi mật khẩu">
        <Stack gap="sm" maw={420}>
          <PasswordInput
            label="Mật khẩu hiện tại"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.currentTarget.value)}
            required
            withAsterisk={false}
          />
          <PasswordInput
            label="Mật khẩu mới"
            autoComplete="new-password"
            description={`Ít nhất ${PASSWORD_MIN} ký tự, không chứa email hay họ tên.`}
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
          <Group>
            <Button type="submit" disabled={isLoading}>
              {isLoading ? 'Đang đổi…' : 'Đổi mật khẩu'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Section>
  );
}

export function ProfilePage() {
  const { data: me, error, isLoading } = useMyProfileQuery();
  const [note, setNote] = useState<Note>(null);
  return (
    <>
      <PageHeader crumbs={[{ label: 'Hồ sơ của tôi' }]} title="Hồ sơ của tôi" />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : !me ? (
        <Notice tone="error">{accountError(error)}</Notice>
      ) : (
        <Stack gap="lg">
          <AccountInfo me={me} />
          <Stations me={me} />
          <EditProfile me={me} onNote={setNote} />
          <ChangePassword onNote={setNote} />
        </Stack>
      )}
    </>
  );
}
