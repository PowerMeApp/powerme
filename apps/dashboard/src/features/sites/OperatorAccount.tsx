/**
 * T246 (T270, BR-P61–P64): one Operator account runs any number of stations (one client company, BR-P11);
 * a station has at most one account (`sites.operator_user_id`, shown as `AdminSite.operator_user`).
 * "Tạo trạm" step 2 ("Nhân viên phụ trách"): a new account, an existing active account, or none for
 * now. The station page shows the account; its header has Gán / Đổi
 * (AttachAccountDialog / ChangeAccountDialog), Bỏ gán and the assignment history. Assigning = PUT /admin/v1/sites/{id}/operator; changing = unassign, then
 * assign (a direct assign over another account is 409 `site_has_operator`). "Trạm sạc" ("…" →
 * "Gán / Đổi nhân viên") uses `AssignOperatorDialog`: type a name or email, pick, assign. Many
 * stations for one account at once: "Gán trạm" on the staff screens (AssignStationsDialog).
 */
import { useState } from 'react';
import { Link } from 'react-router';
import type { AdminSite, UserAccount } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useAssignSiteOperatorMutation,
  useCreateUserMutation,
  useOperatorAccountsQuery,
} from '../../core/api/api';
import { SearchSelect } from '../../ui/SearchSelect';
import { StatusBadge } from '../../ui/StatusBadge';
import { STATUS, userError, userErrorField } from '../users/format';
import { operatorAccountSchema } from '../users/schema';

export interface AccountValue {
  /** 'none': the site starts without an account (assign it later from "Trạm sạc"). */
  mode: 'none' | 'new' | 'existing';
  email: string;
  full_name: string;
  phone_number: string;
  initial_password: string;
  user_id: string;
}
export type AccountErrors = Partial<
  Record<'email' | 'full_name' | 'phone_number' | 'initial_password' | 'user_id', string>
>;
/** What step 2 of "Tạo trạm" did, for the result dialog. */
export type AccountOutcome =
  { ok: true; email: string; created: boolean } | { ok: false; reason: string };

export const EMPTY_ACCOUNT: AccountValue = {
  mode: 'new',
  email: '',
  full_name: '',
  phone_number: '',
  initial_password: '',
  user_id: '',
};

/**
 * Accounts that can take a station: active Operator accounts, any number of stations each (T270).
 * One client company (BR-P11, BR-P16): the `operatorId` match mirrors the CSMS integrity guard
 * (ADR-0034) and keeps out accounts of wrong data. `except` = the station's current account.
 */
const eligible = (list: UserAccount[] | undefined, operatorId: string, except?: string) =>
  (list ?? []).filter(
    (a) => a.account_status === 'active' && a.operator?.id === operatorId && a.id !== except,
  );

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

/** Step 2: create the station's account (assigned in the same call), or assign an existing one. */
export function useLinkAccount() {
  const [createUser] = useCreateUserMutation();
  const [assign] = useAssignSiteOperatorMutation();
  const accounts = useOperatorAccountsQuery();
  return async (
    site: { site_id: string; operator_id: string },
    v: AccountValue,
  ): Promise<
    { ok: true; account: { email: string } } | { ok: false; error: unknown; reason: string }
  > => {
    if (v.mode === 'new') {
      const res = await createUser({
        role: 'operator_staff',
        operator_id: site.operator_id,
        site_id: site.site_id,
        email: v.email.trim(),
        full_name: v.full_name.trim(),
        // ADR-0035: the CSMS emails this password to the person with their name and role.
        initial_password: v.initial_password,
        ...(v.phone_number.trim() ? { phone_number: v.phone_number.trim() } : {}),
      });
      return 'error' in res
        ? { ok: false, error: res.error, reason: userError(res.error) }
        : { ok: true, account: res.data };
    }
    const res = await assign({ siteId: site.site_id, operator_user_id: v.user_id });
    const email = accounts.data?.find((a) => a.id === v.user_id)?.email ?? `#${v.user_id}`;
    return 'error' in res
      ? { ok: false, error: res.error, reason: userError(res.error) }
      : { ok: true, account: { email } };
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
        detail: `${a.full_name} · ${(a.sites ?? []).length} trạm`,
        search: [a.full_name, a.phone_number],
      }))}
      placeholder="Gõ email hoặc họ tên"
      nothingFound="Không có tài khoản nhân viên vận hành đang hoạt động nào khớp"
      error={error}
    />
  );
}

/**
 * "Nhân viên phụ trách": new account (default), an existing active account
 * (it keeps its other stations), or none for now. `allowNone` = "Tạo trạm" only.
 */
export function AccountFields({
  value: v,
  errors,
  onChange,
  operatorId,
  allowNone = false,
}: {
  value: AccountValue;
  errors: AccountErrors;
  onChange: (patch: Partial<AccountValue>) => void;
  /** The station's Operator company; null while unknown (no account can be picked yet). */
  operatorId: string | null;
  allowNone?: boolean;
}) {
  const accounts = useOperatorAccountsQuery();
  const free = operatorId ? eligible(accounts.data, operatorId) : [];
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
    <fieldset className="connectors" aria-label="Nhân viên phụ trách">
      <legend>Nhân viên phụ trách</legend>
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
          <span>Chưa gán nhân viên</span>
        </label>
      )}
      {accounts.data && !free.length && (
        <p className="muted small">Chưa có tài khoản nhân viên vận hành đang hoạt động nào.</p>
      )}
      {v.mode === 'none' ? (
        <p className="muted small">
          Trạm được tạo chưa có nhân viên phụ trách. Gán sau ở trang trạm hoặc danh sách Trạm sạc.
        </p>
      ) : v.mode === 'new' ? (
        <>
          {input('email', 'Email')}
          {input('full_name', 'Họ tên')}
          {input('phone_number', 'Số điện thoại (tuỳ chọn)')}
          {input('initial_password', 'Mật khẩu ban đầu')}
          <p className="muted small">
            Ít nhất 10 ký tự. Người dùng nhận email kèm họ tên, vai trò và mật khẩu này.
          </p>
        </>
      ) : (
        <>
          <AccountSelect
            free={free}
            value={v.user_id}
            error={errors.user_id}
            onChange={(user_id) => onChange({ user_id })}
          />
          <p className="muted small">Tài khoản vẫn giữ các trạm đang phụ trách.</p>
        </>
      )}
    </fieldset>
  );
}

/** Station page: assign an account to a station that has none. */
export function AttachAccountDialog({ site, onClose }: { site: AdminSite; onClose: () => void }) {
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
      title={`Gán nhân viên vận hành cho ${site.site_code}`}
      confirmLabel="Gán nhân viên"
      size={640}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <AccountFields
        value={v}
        errors={errors}
        operatorId={site.operator_id}
        onChange={(p) => setV((x) => ({ ...x, ...p }))}
      />
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Station page: move the station to another active account (unassign, then assign). */
export function ChangeAccountDialog({
  site,
  current,
  onClose,
}: {
  site: AdminSite;
  current: { id: string; email: string };
  onClose: () => void;
}) {
  const free = eligible(useOperatorAccountsQuery().data, site.operator_id, current.id);
  const [assign] = useAssignSiteOperatorMutation();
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
      const off = await assign({ siteId: site.site_id, operator_user_id: null });
      if ('error' in off) return setServer(userError(off.error));
      const on = await assign({ siteId: site.site_id, operator_user_id: id });
      if ('error' in on)
        return setServer(
          `Đã bỏ gán tài khoản cũ nhưng chưa gán được tài khoản mới: ${userError(on.error)} Trạm đang chưa có nhân viên phụ trách.`,
        );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`Đổi nhân viên phụ trách ${site.site_code}`}
      confirmLabel="Đổi nhân viên"
      size={640}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <p>
        Đang phụ trách: <b>{current.email}</b>
      </p>
      {free.length ? (
        <AccountSelect free={free} value={id} error={error} onChange={setId} />
      ) : (
        <p className="muted small">Chưa có tài khoản nhân viên vận hành đang hoạt động nào khác.</p>
      )}
      <p className="muted small">
        Tài khoản cũ thôi phụ trách trạm này, vẫn giữ các trạm khác. Cả hai bước đều ghi vào lịch sử
        gán.
      </p>
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Station page: "Bỏ gán" — the station goes back to having no Operator account. */
export function DetachAccountDialog({
  site,
  current,
  onClose,
}: {
  site: AdminSite;
  current: { email: string };
  onClose: () => void;
}) {
  const [assign, { isLoading }] = useAssignSiteOperatorMutation();
  const [server, setServer] = useState<string>();
  async function submit() {
    setServer(undefined);
    const res = await assign({ siteId: site.site_id, operator_user_id: null });
    if ('error' in res) return setServer(userError(res.error));
    onClose();
  }
  return (
    <ConfirmDialog
      title={`Bỏ gán nhân viên khỏi ${site.site_code}?`}
      confirmLabel="Bỏ gán"
      danger
      busy={isLoading}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <p>
        Tài khoản <b>{current.email}</b> thôi phụ trách trạm này (vẫn giữ các trạm khác). Trạm vẫn
        hoạt động bình thường.
      </p>
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/**
 * "Trạm sạc" → "…" → "Gán nhân viên" / "Đổi nhân viên": type a name or email of an active Operator
 * account, pick it, assign. When the station already has an account it is
 * unassigned first (a direct assign is 409 `site_has_operator`).
 */
export function AssignOperatorDialog({ site, onClose }: { site: AdminSite; onClose: () => void }) {
  const current = site.operator_user ?? null;
  const accounts = useOperatorAccountsQuery();
  const free = eligible(accounts.data, site.operator_id, current?.id);
  const [assign] = useAssignSiteOperatorMutation();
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
      if (current) {
        const off = await assign({ siteId: site.site_id, operator_user_id: null });
        if ('error' in off) return setServer(userError(off.error));
      }
      const on = await assign({ siteId: site.site_id, operator_user_id: id });
      if ('error' in on)
        return setServer(
          current
            ? `Đã bỏ gán tài khoản cũ nhưng chưa gán được tài khoản mới: ${userError(on.error)} Trạm đang chưa có nhân viên phụ trách.`
            : userError(on.error),
        );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`${current ? 'Đổi nhân viên phụ trách' : 'Gán nhân viên vận hành cho'} ${site.site_code}`}
      confirmLabel={current ? 'Đổi nhân viên' : 'Gán nhân viên'}
      size={560}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <p>
        {site.site_code} · {site.site_name}
        {current && (
          <>
            <br />
            Đang phụ trách: <b>{current.email}</b>
          </>
        )}
      </p>
      {accounts.isLoading ? null : free.length ? (
        <SearchSelect
          label="Tài khoản nhân viên vận hành"
          value={id}
          onChange={(v) => {
            setId(v);
            setError(undefined);
          }}
          options={free.map((a) => ({
            value: a.id,
            label: a.full_name,
            detail: `${a.email} · ${(a.sites ?? []).length} trạm`,
            search: [a.email, a.phone_number],
          }))}
          placeholder="Gõ họ tên hoặc email"
          nothingFound="Không có tài khoản nhân viên vận hành đang hoạt động nào khớp"
          error={error}
        />
      ) : (
        <p className="muted small">
          Chưa có tài khoản nhân viên vận hành đang hoạt động nào
          {current ? ' khác' : ''}. Tạo tài khoản ở <Link to="/admin/staff">Tài khoản nhân sự</Link>
          .
        </p>
      )}
      <p className="muted small">
        Tài khoản vẫn giữ các trạm đang phụ trách.
        {current
          ? ' Tài khoản cũ thôi phụ trách trạm này; cả hai bước đều ghi vào lịch sử gán.'
          : ''}
      </p>
      <FieldError message={server} />
    </ConfirmDialog>
  );
}

/** Site list cell: the Operator account running the station, or a warning when none does. */
export function SiteAccountCell({ site }: { site: AdminSite }) {
  const a = site.operator_user;
  return a ? (
    <>
      <Link to={`/admin/staff/${a.id}`}>{a.full_name}</Link>
      <div className="muted small">{a.email}</div>
    </>
  ) : (
    <StatusBadge tone="major" size="sm">
      Chưa có
    </StatusBadge>
  );
}

/** Station page row "Nhân viên phụ trách", with Gán / Đổi / Bỏ gán and the assignment history. */
/** Station page, "Thông tin": the account running the station (actions are in the header). */
export function SiteAccountInfo({ site }: { site: AdminSite }) {
  const { data } = useOperatorAccountsQuery();
  const a = site.operator_user ?? null;
  const full = a ? data?.find((x) => x.id === a.id) : undefined;
  const [status, tone] = full ? STATUS[full.account_status] : ['', ''];
  if (!a)
    return (
      <StatusBadge tone="major" size="sm">
        Chưa có
      </StatusBadge>
    );
  return (
    <span>
      <Link to={`/admin/staff/${a.id}`}>{a.full_name}</Link> · {a.email}
      {full && (
        <>
          {' '}
          ·{' '}
          <StatusBadge tone={tone} size="sm">
            {status}
          </StatusBadge>{' '}
          <span className="muted small">· {(full.sites ?? []).length} trạm</span>
        </>
      )}
    </span>
  );
}
