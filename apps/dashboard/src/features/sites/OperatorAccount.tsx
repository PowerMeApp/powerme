/**
 * T210 (BR-P58, T209): each site has exactly one Operator account (`operator_staff.site_id`). The
 * Admin attaches it when creating a site ("Tạo trạm"), or later on the station page ("Gắn", "Đổi").
 * POST /admin/v1/sites takes no account, so attaching is a second call: POST /admin/v1/users (new
 * account for the site) or PATCH /admin/v1/users/{id} { site_id } (an account with no site yet).
 * The CSMS PATCH moves an account off its old site without an error, so the account is re-read
 * just before and only attached if it still has no site.
 */
import { Button, Group, Stack } from '@mantine/core';
import { useState } from 'react';
import type { AdminSite, UserAccount } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useCreateUserMutation,
  useLazyAdminUserQuery,
  useOperatorAccountsQuery,
  useUpdateUserMutation,
} from '../../core/api/api';
import { SearchSelect } from '../../ui/SearchSelect';
import { StatusBadge } from '../../ui/StatusBadge';
import { STAFF_ROLE, STATUS, userError, userErrorField } from '../users/format';
import { operatorAccountSchema } from '../users/schema';

export interface AccountValue {
  /** 'none': the site starts without an account (attach it later on the station page). */
  mode: 'none' | 'new' | 'existing';
  email: string;
  full_name: string;
  phone_number: string;
  initial_password: string;
  staff_role: 'manager' | 'technician';
  user_id: string;
}
export type AccountErrors = Partial<
  Record<'email' | 'full_name' | 'phone_number' | 'initial_password' | 'user_id', string>
>;
/** What step 2 of "Tạo trạm" did, for the result dialog. */
export type AccountOutcome =
  | { ok: true; email: string; staff_role: keyof typeof STAFF_ROLE; created: boolean }
  | { ok: false; reason: string };

export const EMPTY_ACCOUNT: AccountValue = {
  mode: 'new',
  email: '',
  full_name: '',
  phone_number: '',
  initial_password: '',
  staff_role: 'manager',
  user_id: '',
};

const TAKEN = 'Tài khoản này vừa được giao trạm khác';

export const accountOfSite = (list: UserAccount[] | undefined, siteId: string) =>
  list?.find((a) => a.site_id === siteId);
const unassigned = (list: UserAccount[] | undefined) => (list ?? []).filter((a) => !a.site_id);

/** Errors by field, with the rules of the Users screen (features/users/schema.ts). */
export function validateAccount(v: AccountValue): AccountErrors {
  if (v.mode === 'none') return {};
  if (v.mode === 'existing') return v.user_id ? {} : { user_id: 'Chọn tài khoản' };
  const r = operatorAccountSchema.safeParse(v);
  const e: AccountErrors = {};
  if (!r.success)
    for (const i of r.error.issues) {
      const k = i.path[0] as keyof AccountErrors;
      e[k] ??= i.message;
    }
  return e;
}

/** Step 2: create the site's account, or attach an account that still has no site. */
export function useLinkAccount() {
  const [createUser] = useCreateUserMutation();
  const [updateUser] = useUpdateUserMutation();
  const [readUser] = useLazyAdminUserQuery();
  return async (
    site: { site_id: string; operator_id: string },
    v: AccountValue,
  ): Promise<
    { ok: true; account: UserAccount } | { ok: false; error: unknown; reason: string }
  > => {
    if (v.mode === 'new') {
      const res = await createUser({
        role: 'operator_staff',
        operator_id: site.operator_id,
        staff_role: v.staff_role,
        site_id: site.site_id,
        email: v.email.trim(),
        full_name: v.full_name.trim(),
        // ADR-0034: empty → the CSMS emails an invite to set the password.
        ...(v.initial_password ? { initial_password: v.initial_password } : {}),
        ...(v.phone_number.trim() ? { phone_number: v.phone_number.trim() } : {}),
      });
      return 'error' in res
        ? { ok: false, error: res.error, reason: userError(res.error) }
        : { ok: true, account: res.data };
    }
    const fresh = await readUser(v.user_id);
    if (fresh.error || !fresh.data)
      return { ok: false, error: fresh.error, reason: userError(fresh.error) };
    if (fresh.data.site_id) return { ok: false, error: null, reason: TAKEN };
    const res = await updateUser({ id: v.user_id, site_id: site.site_id });
    return 'error' in res
      ? { ok: false, error: res.error, reason: userError(res.error) }
      : { ok: true, account: res.data };
  };
}

function AccountSelect({
  free,
  value,
  error,
  onChange,
}: {
  free: UserAccount[];
  value: string;
  error: string | undefined;
  onChange: (id: string) => void;
}) {
  return (
    <SearchSelect
      label="Tài khoản có sẵn"
      value={value}
      onChange={onChange}
      options={free.map((a) => ({
        value: a.id,
        label: a.email,
        detail: [
          a.full_name,
          a.staff_role && STAFF_ROLE[a.staff_role],
          a.account_status === 'suspended' && 'đang bị khoá',
        ]
          .filter(Boolean)
          .join(' · '),
        search: [a.full_name, a.phone_number],
      }))}
      placeholder="Gõ email hoặc họ tên"
      nothingFound="Không có tài khoản chưa giao trạm nào khớp"
      error={error}
    />
  );
}

/**
 * "Tài khoản Operator của trạm": new account (default), one with no site yet, or none for now.
 * `allowNone` = "Tạo trạm" only (attaching on the station page always needs an account).
 */
export function AccountFields({
  value: v,
  errors,
  onChange,
  allowNone = false,
}: {
  value: AccountValue;
  errors: AccountErrors;
  onChange: (patch: Partial<AccountValue>) => void;
  allowNone?: boolean;
}) {
  const accounts = useOperatorAccountsQuery();
  const free = unassigned(accounts.data);
  const input = (k: 'email' | 'full_name' | 'phone_number' | 'initial_password', name: string) => (
    <Field label={name} error={errors[k]}>
      {(a11y) => (
        <input
          {...a11y}
          className="input"
          {...(k === 'initial_password'
            ? { type: 'password', autoComplete: 'new-password' }
            : k === 'email'
              ? { type: 'email' }
              : {})}
          value={v[k]}
          onChange={(e) => onChange({ [k]: e.currentTarget.value })}
        />
      )}
    </Field>
  );
  return (
    <fieldset className="connectors" aria-label="Tài khoản Operator của trạm">
      <legend>Tài khoản Operator của trạm</legend>
      <label className="radio-row">
        <input type="radio" checked={v.mode === 'new'} onChange={() => onChange({ mode: 'new' })} />
        <span>Tạo tài khoản mới</span>
      </label>
      <label className="radio-row">
        <input
          type="radio"
          checked={v.mode === 'existing'}
          disabled={!free.length}
          onChange={() => onChange({ mode: 'existing' })}
        />
        <span>Chọn tài khoản có sẵn</span>
      </label>
      {allowNone && (
        <label className="radio-row">
          <input
            type="radio"
            checked={v.mode === 'none'}
            onChange={() => onChange({ mode: 'none' })}
          />
          <span>Chưa gắn tài khoản</span>
        </label>
      )}
      {accounts.data && !free.length && (
        <p className="muted small">Chưa có tài khoản Operator nào chưa giao trạm.</p>
      )}
      {v.mode === 'none' ? (
        <p className="muted small">
          Trạm được tạo chưa có tài khoản Operator. Gắn tài khoản sau ở trang trạm (mục &quot;Tài
          khoản Operator&quot;).
        </p>
      ) : v.mode === 'new' ? (
        <>
          {input('email', 'Email')}
          {input('full_name', 'Họ tên')}
          {input('phone_number', 'Số điện thoại (tuỳ chọn)')}
          {input('initial_password', 'Mật khẩu ban đầu')}
          <p className="muted small">Để trống: người dùng nhận email mời tự đặt mật khẩu.</p>
          <SearchSelect
            label="Chức vụ"
            value={v.staff_role}
            onChange={(r) => r && onChange({ staff_role: r as AccountValue['staff_role'] })}
            options={[
              { value: 'manager', label: STAFF_ROLE.manager },
              { value: 'technician', label: STAFF_ROLE.technician },
            ]}
            nothingFound="Không có chức vụ nào khớp"
          />
          <p className="muted small">Giao mật khẩu ban đầu cho người dùng ngoài hệ thống.</p>
        </>
      ) : (
        <AccountSelect
          free={free}
          value={v.user_id}
          error={errors.user_id}
          onChange={(user_id) => onChange({ user_id })}
        />
      )}
    </fieldset>
  );
}

/** Station page: attach an account to a site that has none (step 2 only). */
function AttachAccountDialog({ site, onClose }: { site: AdminSite; onClose: () => void }) {
  const link = useLinkAccount();
  const [v, setV] = useState(EMPTY_ACCOUNT);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [server, setServer] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setServer(undefined);
    const e = validateAccount(v);
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await link(site, v);
    setBusy(false);
    if (r.ok) return onClose();
    const field = v.mode === 'new' ? userErrorField(r.error) : null;
    if (field === 'email' || field === 'phone_number') setErrors({ [field]: r.reason });
    else setServer(r.reason);
  }

  return (
    <ConfirmDialog
      title={`Gắn tài khoản Operator cho ${site.site_code}`}
      confirmLabel="Gắn tài khoản"
      size={640}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <AccountFields value={v} errors={errors} onChange={(p) => setV((x) => ({ ...x, ...p }))} />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Station page: move the site to another account with no site; the old one is cleared first. */
function ChangeAccountDialog({
  site,
  current,
  onClose,
}: {
  site: AdminSite;
  current: UserAccount;
  onClose: () => void;
}) {
  const free = unassigned(useOperatorAccountsQuery().data);
  const [updateUser] = useUpdateUserMutation();
  const [readUser] = useLazyAdminUserQuery();
  const [id, setId] = useState('');
  const [error, setError] = useState<string>();
  const [server, setServer] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setServer(undefined);
    setError(id ? undefined : 'Chọn tài khoản');
    if (!id) return;
    setBusy(true);
    try {
      const fresh = await readUser(id);
      if (fresh.error || !fresh.data) return setServer(userError(fresh.error));
      if (fresh.data.site_id) return setServer(TAKEN);
      const off = await updateUser({ id: current.id, site_id: null });
      if ('error' in off) return setServer(userError(off.error));
      const on = await updateUser({ id, site_id: site.site_id });
      if ('error' in on)
        return setServer(
          `Đã gỡ tài khoản cũ nhưng chưa gắn được tài khoản mới: ${userError(on.error)}`,
        );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`Đổi tài khoản Operator của ${site.site_code}`}
      confirmLabel="Đổi tài khoản"
      size={640}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <p>
        Tài khoản hiện tại: <b>{current.email}</b>
      </p>
      {free.length ? (
        <AccountSelect free={free} value={id} error={error} onChange={setId} />
      ) : (
        <p className="muted small">Chưa có tài khoản Operator nào chưa giao trạm.</p>
      )}
      <p className="muted small">Tài khoản cũ sẽ không dùng được tới khi được giao trạm khác.</p>
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Station page: "Gỡ tài khoản" — the site goes back to having no account. */
function DetachAccountDialog({
  site,
  current,
  onClose,
}: {
  site: AdminSite;
  current: UserAccount;
  onClose: () => void;
}) {
  const [updateUser, { isLoading }] = useUpdateUserMutation();
  const [server, setServer] = useState<string>();
  async function submit() {
    setServer(undefined);
    const res = await updateUser({ id: current.id, site_id: null });
    if ('error' in res) return setServer(userError(res.error));
    onClose();
  }
  return (
    <ConfirmDialog
      title={`Gỡ tài khoản Operator khỏi ${site.site_code}?`}
      confirmLabel="Gỡ tài khoản"
      danger
      busy={isLoading}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <p>
        Tài khoản <b>{current.email}</b> sẽ không quản lý trạm này nữa và không dùng được tới khi
        được giao trạm khác. Trạm vẫn hoạt động bình thường.
      </p>
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Site list cell: the account's email, or a warning when the site has none. */
export function SiteAccountCell({ siteId }: { siteId: string }) {
  const { data } = useOperatorAccountsQuery();
  if (!data) return <span className="muted">—</span>;
  const a = accountOfSite(data, siteId);
  return a ? (
    <>
      {a.email}
      <div className="muted small">{a.full_name}</div>
    </>
  ) : (
    <StatusBadge tone="major" size="sm">
      Chưa có
    </StatusBadge>
  );
}

/** Station page row "Tài khoản Operator", with "Gắn tài khoản Operator" or "Đổi tài khoản". */
export function SiteAccountInfo({ site }: { site: AdminSite }) {
  const { data } = useOperatorAccountsQuery();
  const [open, setOpen] = useState<'link' | 'detach' | null>(null);
  if (!data) return <span className="muted">—</span>;
  const a = accountOfSite(data, site.site_id);
  const close = () => setOpen(null);
  const [status, tone] = a ? STATUS[a.account_status] : ['', ''];
  return (
    <Stack gap={4} align="flex-start">
      {a ? (
        <span>
          {a.email} · {a.full_name}
          {a.staff_role && ` · ${STAFF_ROLE[a.staff_role]}`} ·{' '}
          <StatusBadge tone={tone} size="sm">
            {status}
          </StatusBadge>
        </span>
      ) : (
        <StatusBadge tone="major" size="sm">
          Chưa có
        </StatusBadge>
      )}
      <Group gap="xs">
        <Button size="compact-sm" variant="default" onClick={() => setOpen('link')}>
          {a ? 'Đổi tài khoản' : 'Gắn tài khoản Operator'}
        </Button>
        {a && (
          <Button size="compact-sm" variant="subtle" color="red" onClick={() => setOpen('detach')}>
            Gỡ tài khoản
          </Button>
        )}
      </Group>
      {open === 'link' &&
        (a ? (
          <ChangeAccountDialog site={site} current={a} onClose={close} />
        ) : (
          <AttachAccountDialog site={site} onClose={close} />
        ))}
      {open === 'detach' && a && <DetachAccountDialog site={site} current={a} onClose={close} />}
    </Stack>
  );
}
