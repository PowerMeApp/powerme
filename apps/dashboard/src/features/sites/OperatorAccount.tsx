/**
 * T210 (BR-P58, T209): each site has exactly one Operator account (`operator_staff.site_id`). The
 * Admin attaches it when creating a site ("Tạo trạm"), or later on the station page ("Gắn", "Đổi").
 * POST /admin/v1/sites takes no account, so attaching is a second call: POST /admin/v1/users (new
 * account for the site) or PATCH /admin/v1/users/{id} { site_id } (an account with no site yet).
 * The CSMS PATCH moves an account off its old site without an error, so the account is re-read
 * just before and only attached if it still has no site.
 */
import { Button, Stack } from '@mantine/core';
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
import { StatusBadge } from '../../ui/StatusBadge';
import { STAFF_ROLE, STATUS, userError, userErrorField } from '../users/format';
import { operatorAccountSchema } from '../users/schema';

export interface AccountValue {
  mode: 'new' | 'existing';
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
        initial_password: v.initial_password,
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

const label = (a: UserAccount) =>
  `${a.email} · ${a.full_name}${a.account_status === 'suspended' ? ' (đang bị khoá)' : ''}`;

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
    <Field label="Tài khoản có sẵn" error={error}>
      {(a11y) => (
        <select
          {...a11y}
          className="input"
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
        >
          <option value="">Chọn tài khoản</option>
          {free.map((a) => (
            <option key={a.id} value={a.id}>
              {label(a)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** "Tài khoản Operator của trạm": new account (default) or one with no site yet. */
export function AccountFields({
  value: v,
  errors,
  onChange,
}: {
  value: AccountValue;
  errors: AccountErrors;
  onChange: (patch: Partial<AccountValue>) => void;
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
      {accounts.data && !free.length && (
        <p className="muted small">Chưa có tài khoản Operator nào chưa giao trạm.</p>
      )}
      {v.mode === 'new' ? (
        <>
          {input('email', 'Email')}
          {input('full_name', 'Họ tên')}
          {input('phone_number', 'Số điện thoại (tuỳ chọn)')}
          {input('initial_password', 'Mật khẩu ban đầu')}
          <Field label="Chức vụ">
            {(a11y) => (
              <select
                {...a11y}
                className="input"
                value={v.staff_role}
                onChange={(e) =>
                  onChange({ staff_role: e.currentTarget.value as AccountValue['staff_role'] })
                }
              >
                <option value="manager">{STAFF_ROLE.manager}</option>
                <option value="technician">{STAFF_ROLE.technician}</option>
              </select>
            )}
          </Field>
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
  const [open, setOpen] = useState(false);
  if (!data) return <span className="muted">—</span>;
  const a = accountOfSite(data, site.site_id);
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
      <Button size="compact-sm" variant="default" onClick={() => setOpen(true)}>
        {a ? 'Đổi tài khoản' : 'Gắn tài khoản Operator'}
      </Button>
      {open &&
        (a ? (
          <ChangeAccountDialog site={site} current={a} onClose={() => setOpen(false)} />
        ) : (
          <AttachAccountDialog site={site} onClose={() => setOpen(false)} />
        ))}
    </Stack>
  );
}
