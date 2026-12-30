/**
 * Screen 28 dialogs (FE-19, UC-ADM-01/02): create, edit, change role, lock / unlock. React Hook
 * Form + Zod (D43): each error in red under its field; a server refusal about one field (email or
 * phone taken, unknown Operator, site taken) goes under that field, others above the buttons.
 * T246 (T270, BR-P61–P64): an Operator account can run several stations and a station has at most
 * one account. Stations are assigned on the Gán trạm screen (UI-43), not in these forms; "Bỏ gán
 * trạm" takes one station away.
 */
import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { PlatformOperator, UserAccount } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useAssignSiteOperatorMutation,
  useCreateUserMutation,
  useSendResetLinkMutation,
  useSetUserLockMutation,
  useSetUserRoleMutation,
  useUpdateUserMutation,
} from '../../core/api/api';
import { accountError, ROLE, userError, userErrorField } from './format';
import {
  createUserSchema,
  editUserSchema,
  lockSchema,
  roleSchema,
  type CreateUserForm,
  type CreateUserValues,
  type EditUserForm,
  type LockForm,
  type RoleForm,
  type RoleValues,
} from './schema';

/** `createdId`: T246, a new Operator account, so the page can offer "Gán trạm ngay". */
type Done = (text: string, createdId?: string) => void;

/**
 * ADR-0035: the signed-in master Admin's own password, asked again for actions on Admins. The
 * server checks it; a wrong one comes back as `invalid_current_password` under this field.
 */
function ReauthField({
  register,
  error,
}: {
  register: (name: 'current_password') => object;
  error?: string;
}) {
  return (
    <Field label="Mật khẩu của bạn (xác nhận)" error={error}>
      {(a11y) => (
        <input
          {...a11y}
          {...register('current_password')}
          className="input"
          type="password"
          autoComplete="current-password"
        />
      )}
    </Field>
  );
}

/** A refusal about the confirmation password goes under that field. */
const reauthCode = (err: unknown) => {
  const code = (err as { code?: string } | undefined)?.code;
  return code === 'invalid_current_password' || code === 'reauth_required';
};

function OperatorFields({
  operators,
  register,
  error,
}: {
  operators: PlatformOperator[];
  register: (name: 'operator_id') => object;
  error: string | undefined;
}) {
  // One operating company (01/12/2026): the staff member joins it, no picker. The select only
  // appears if test data ever lists several Operators.
  return (
    <>
      {operators.length <= 1 ? (
        <FieldError message={error} />
      ) : (
        <Field label="Đơn vị vận hành" error={error}>
          {(a11y) => (
            <select {...a11y} {...register('operator_id')} className="input">
              <option value="">— Chọn đơn vị vận hành —</option>
              {operators.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.legal_name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </>
  );
}

export function CreateUserDialog({
  operators,
  canCreateAdmin,
  onDone,
  onCancel,
}: {
  operators: PlatformOperator[];
  /** ADR-0035: only the master Admin creates Admins; a plain Admin creates Operator staff only. */
  canCreateAdmin: boolean;
  onDone: Done;
  onCancel: () => void;
}) {
  const [create, { isLoading }] = useCreateUserMutation();
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserForm, unknown, CreateUserValues>({
    resolver: zodResolver(createUserSchema),
    mode: 'onTouched',
    defaultValues: {
      email: '',
      full_name: '',
      phone_number: '',
      initial_password: '',
      role: 'operator_staff',
      operator_id: operators[0]?.id ?? '',
      current_password: '',
    },
  });
  const staff = watch('role') === 'operator_staff';

  async function onValid(v: CreateUserValues) {
    const base = {
      email: v.email,
      full_name: v.full_name,
      // ADR-0035: the CSMS emails this password to the person with their name and role.
      initial_password: v.initial_password,
      ...(v.phone_number ? { phone_number: v.phone_number } : {}),
    };
    const res = await create(
      v.role === 'admin'
        ? { ...base, role: 'admin', current_password: v.current_password }
        : // T246: no station here; the Admin assigns stations on the Gán trạm screen (UI-43).
          { ...base, role: 'operator_staff', operator_id: v.operator_id },
    );
    if ('error' in res)
      return setError(
        reauthCode(res.error) ? 'current_password' : (userErrorField(res.error) ?? 'root.server'),
        { type: 'server', message: userError(res.error) },
      );
    onDone(
      `Đã tạo tài khoản ${v.email} và gửi email thông tin đăng nhập`,
      v.role === 'operator_staff' ? res.data.id : undefined,
    );
  }

  return (
    <ConfirmDialog
      title="Tạo tài khoản"
      confirmLabel="Tạo"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <Field label="Vai trò">
        {(a11y) => (
          <select {...a11y} {...register('role')} className="input">
            <option value="operator_staff">{ROLE.operator_staff}</option>
            {canCreateAdmin && <option value="admin">{ROLE.admin}</option>}
          </select>
        )}
      </Field>
      {staff && (
        <>
          <OperatorFields
            operators={operators}
            register={register as never}
            error={errors.operator_id?.message}
          />
          <p className="muted small">
            Gán trạm cho tài khoản ở màn Gán trạm sau khi tạo. Một tài khoản có thể phụ trách nhiều
            trạm.
          </p>
        </>
      )}
      <Field label="Email" error={errors.email?.message}>
        {(a11y) => <input {...a11y} {...register('email')} className="input" type="email" />}
      </Field>
      <Field label="Họ tên" error={errors.full_name?.message}>
        {(a11y) => <input {...a11y} {...register('full_name')} className="input" />}
      </Field>
      <Field label="Số điện thoại (tuỳ chọn)" error={errors.phone_number?.message}>
        {(a11y) => (
          <input {...a11y} {...register('phone_number')} className="input" inputMode="tel" />
        )}
      </Field>
      <Field label="Mật khẩu ban đầu" error={errors.initial_password?.message}>
        {(a11y) => (
          <input
            {...a11y}
            {...register('initial_password')}
            className="input"
            type="password"
            autoComplete="new-password"
          />
        )}
      </Field>
      <p className="muted small">
        Ít nhất 10 ký tự. Hệ thống gửi email cho người dùng kèm họ tên, vai trò và mật khẩu này. Tài
        khoản được kích hoạt khi họ đăng nhập thành công lần đầu.
      </p>
      {!staff && (
        <>
          <p className="muted small">
            Chỉ Quản trị viên chính được tạo quản trị viên. Nhập mật khẩu của bạn để xác nhận.
          </p>
          <ReauthField register={register as never} error={errors.current_password?.message} />
        </>
      )}
      <p className="muted small">Tài xế tự đăng ký trên ứng dụng nên không tạo ở đây.</p>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}

export function EditUserDialog({
  user,
  onDone,
  onCancel,
}: {
  user: UserAccount;
  onDone: Done;
  onCancel: () => void;
}) {
  const [update, { isLoading }] = useUpdateUserMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditUserForm>({
    resolver: zodResolver(editUserSchema),
    mode: 'onTouched',
    defaultValues: {
      full_name: user.full_name,
      phone_number: user.phone_number ?? '',
    },
  });

  async function onValid(v: EditUserForm) {
    const res = await update({
      id: user.id,
      full_name: v.full_name.trim(),
      phone_number: v.phone_number.trim() || null,
    });
    if ('error' in res) {
      const field = userErrorField(res.error);
      return setError(field === 'phone_number' ? field : 'root.server', {
        type: 'server',
        message: userError(res.error),
      });
    }
    onDone(`Đã cập nhật tài khoản ${user.email}`);
  }

  return (
    <ConfirmDialog
      title={`Sửa tài khoản ${user.email}`}
      confirmLabel="Lưu"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <Field label="Họ tên" error={errors.full_name?.message}>
        {(a11y) => <input {...a11y} {...register('full_name')} className="input" />}
      </Field>
      <Field label="Số điện thoại (để trống để xoá)" error={errors.phone_number?.message}>
        {(a11y) => (
          <input {...a11y} {...register('phone_number')} className="input" inputMode="tel" />
        )}
      </Field>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}

/**
 * T246 (T270): take one station away from an Operator account (PUT /sites/{id}/operator null). With
 * several stations the Admin picks which; the station then has no Operator until assigned again.
 */
export function UnassignSiteDialog({
  user,
  onDone,
  onCancel,
}: {
  user: UserAccount;
  onDone: Done;
  onCancel: () => void;
}) {
  const sites = user.sites ?? [];
  const [siteId, setSiteId] = useState(sites[0]?.site_id ?? '');
  const [assign, { isLoading, error }] = useAssignSiteOperatorMutation();
  const site = sites.find((s) => s.site_id === siteId);
  async function confirm() {
    if (!site) return;
    const res = await assign({ siteId: site.site_id, operator_user_id: null });
    if (!('error' in res)) onDone(`Đã bỏ gán trạm ${site.site_code} khỏi ${user.email}`);
  }
  return (
    <ConfirmDialog
      title={`Bỏ gán trạm của ${user.email}`}
      danger
      confirmLabel="Bỏ gán trạm"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      {sites.length > 1 && (
        <Field label="Trạm">
          {(a11y) => (
            <select
              {...a11y}
              className="input"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.site_id} value={s.site_id}>
                  {s.site_code} · {s.site_name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <p>
        Tài khoản thôi phụ trách trạm {site?.site_code}. Trạm sẽ chưa có nhân viên vận hành
        {sites.length > 1
          ? '; tài khoản vẫn làm việc ở các trạm còn lại.'
          : ', tài khoản này không dùng được màn vận hành cho tới khi được gán trạm khác.'}
      </p>
      <FieldError message={error ? userError(error) : undefined} />
    </ConfirmDialog>
  );
}

export function RoleDialog({
  user,
  operators,
  onDone,
  onCancel,
}: {
  user: UserAccount;
  operators: PlatformOperator[];
  onDone: Done;
  onCancel: () => void;
}) {
  const [setRole, { isLoading }] = useSetUserRoleMutation();
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RoleForm, unknown, RoleValues>({
    resolver: zodResolver(roleSchema),
    mode: 'onTouched',
    defaultValues: {
      role: user.role === 'admin' ? 'admin' : 'operator_staff',
      operator_id: user.operator?.id ?? operators[0]?.id ?? '',
      admin_before: user.role === 'admin',
      current_password: '',
    },
  });
  const staff = watch('role') === 'operator_staff';
  const adminInvolved = user.role === 'admin' || !staff;

  async function onValid(v: RoleValues) {
    const res = await setRole({
      id: user.id,
      body: {
        ...(v.role === 'admin'
          ? { role: 'admin' as const }
          : {
              role: 'operator_staff' as const,
              operator_id: v.operator_id,
            }),
        ...(adminInvolved ? { current_password: v.current_password } : {}),
      },
    });
    if ('error' in res)
      return setError(
        reauthCode(res.error)
          ? 'current_password'
          : userErrorField(res.error) === 'operator_id'
            ? 'operator_id'
            : 'root.server',
        { type: 'server', message: userError(res.error) },
      );
    onDone(`Đã đổi vai trò của ${user.email}`);
  }

  return (
    <ConfirmDialog
      title={`Đổi vai trò ${user.email}`}
      confirmLabel="Đổi vai trò"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p>
        Mỗi tài khoản chỉ có một vai trò. Phiên đăng nhập hiện tại của người này sẽ hết hiệu lực.
      </p>
      <Field label="Vai trò">
        {(a11y) => (
          <select {...a11y} {...register('role')} className="input">
            <option value="operator_staff">{ROLE.operator_staff}</option>
            <option value="admin">{ROLE.admin}</option>
          </select>
        )}
      </Field>
      {staff && (
        <OperatorFields
          operators={operators}
          register={register as never}
          error={errors.operator_id?.message}
        />
      )}
      {adminInvolved && (
        <ReauthField register={register as never} error={errors.current_password?.message} />
      )}
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}

export function LockDialog({
  user,
  onDone,
  onCancel,
  onStale,
}: {
  user: UserAccount;
  onDone: Done;
  onCancel: () => void;
  onStale: () => void;
}) {
  const lock = user.account_status === 'active';
  const [setLock, { isLoading }] = useSetUserLockMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LockForm>({
    resolver: zodResolver(lockSchema),
    mode: 'onTouched',
    defaultValues: { note: '', current_password: '', admin_target: user.role === 'admin' },
  });
  const admin = user.role === 'admin';

  async function onValid(v: LockForm) {
    const res = await setLock({
      id: user.id,
      lock,
      note: v.note.trim(),
      ...(admin ? { current_password: v.current_password } : {}),
    });
    if ('error' in res) {
      if (reauthCode(res.error))
        return setError('current_password', { type: 'server', message: userError(res.error) });
      onStale();
      return setError('root.server', { type: 'server', message: userError(res.error) });
    }
    onDone(lock ? `Đã khoá tài khoản ${user.email}` : `Đã mở khoá tài khoản ${user.email}`);
  }

  return (
    <ConfirmDialog
      title={`${lock ? 'Khoá' : 'Mở khoá'} tài khoản ${user.email}`}
      danger={lock}
      confirmLabel={lock ? 'Khoá' : 'Mở khoá'}
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p>
        {lock
          ? 'Tài khoản bị chặn ngay ở thao tác kế tiếp, không đăng nhập được cho tới khi mở khoá.'
          : 'Tài khoản đăng nhập và dùng lại được.'}
      </p>
      <Field label="Ghi chú (bắt buộc)" error={errors.note?.message}>
        {(a11y) => (
          <textarea {...a11y} {...register('note')} className="input" rows={3} maxLength={500} />
        )}
      </Field>
      {admin && (
        <ReauthField register={register as never} error={errors.current_password?.message} />
      )}
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}

/**
 * T272: forgotten password → the Admin sends the owner a one-time link (30 minutes) by email. The
 * Admin never sees the link or a password; the old password works until the owner sets a new one.
 * Operator staff: any Admin; an Admin: the master only (the CSMS checks, the page only hides).
 */
export function ResetLinkDialog({
  user,
  onDone,
  onCancel,
}: {
  user: UserAccount;
  onDone: Done;
  onCancel: () => void;
}) {
  const [send, { isLoading }] = useSendResetLinkMutation();
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    const res = await send({ id: user.id });
    if ('error' in res) return setError(accountError(res.error));
    onDone(`Đã gửi link đặt lại mật khẩu tới ${user.email}`);
  }

  return (
    <ConfirmDialog
      title={`Gửi link đặt lại mật khẩu cho ${user.email}`}
      confirmLabel="Gửi link"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    >
      <p>
        Hệ thống gửi tới {user.email} một link đặt mật khẩu mới, dùng được một lần trong 30 phút.
        Bạn không thấy link hay mật khẩu. Mật khẩu hiện tại vẫn dùng được cho tới khi chủ tài khoản
        đặt mật khẩu mới.
      </p>
      <FieldError message={error ?? undefined} />
    </ConfirmDialog>
  );
}
