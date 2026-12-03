/**
 * T228: Admin closes a suspended driver's account (POST /api/admin/v1/users/{id}/close {note}). The
 * reason is required. 409 `account_closure_blocked` lists what must finish first (the CSMS decides).
 * A balance is not refunded here: it goes to Billing Exceptions for customer care.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { ClosureBlocker, UserAccount } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { useCloseUserMutation } from '../../core/api/api';
import { vnd } from '../billing/format';
import { noteSchema, type NoteForm } from '../users/schema';
import { blockerText, customerError } from './format';

export function CloseAccountDialog({
  user,
  onDone,
  onCancel,
  onStale,
}: {
  user: UserAccount;
  onDone: (text: string) => void;
  onCancel: () => void;
  onStale: () => void;
}) {
  const [close, { isLoading }] = useCloseUserMutation();
  const [blockers, setBlockers] = useState<ClosureBlocker[]>([]);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<NoteForm>({
    resolver: zodResolver(noteSchema),
    mode: 'onTouched',
    defaultValues: { note: '' },
  });

  async function onValid(v: NoteForm) {
    setBlockers([]);
    const res = await close({ id: user.id, note: v.note.trim() });
    if ('error' in res) {
      const err = res.error as { blockers?: ClosureBlocker[]; code?: string };
      if (err.blockers) setBlockers(err.blockers);
      else if (err.code === 'invalid_transition') onStale();
      return setError('root.server', { type: 'server', message: customerError(res.error) });
    }
    const balance = res.data.balance_vnd;
    onDone(
      balance === 0
        ? `Đã đóng tài khoản ${user.email}.`
        : `Đã đóng tài khoản ${user.email}. Số dư ${vnd(balance)} được chuyển sang Billing Exceptions để CSKH xử lý.`,
    );
  }

  return (
    <ConfirmDialog
      title={`Đóng tài khoản ${user.email}`}
      danger
      confirmLabel="Đóng tài khoản"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p>
        Tài khoản không đăng nhập lại được, thẻ RFID đang dùng bị khoá. Không hoàn tiền tự động: số
        dư được chuyển sang Billing Exceptions để CSKH xử lý.
      </p>
      <Field label="Lý do (bắt buộc)" error={errors.note?.message}>
        {(a11y) => (
          <textarea {...a11y} {...register('note')} className="input" rows={3} maxLength={500} />
        )}
      </Field>
      <FieldError message={errors.root?.server?.message} />
      {blockers.length > 0 && (
        <ul aria-label="Việc còn chặn đóng tài khoản" className="form-error">
          {blockers.map((b) => (
            <li key={JSON.stringify(b)}>{blockerText(b)}</li>
          ))}
        </ul>
      )}
    </ConfirmDialog>
  );
}
