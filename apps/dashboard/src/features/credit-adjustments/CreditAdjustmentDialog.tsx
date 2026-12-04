/**
 * T233 "Điều chỉnh credit": Admin adds credit to (or takes it from) a driver's Charging Credit
 * (POST /api/admin/v1/users/{id}/credit-adjustments). A standalone component, opened from the
 * customer page header. One Idempotency-Key per opened dialog: a retry after a network error resends
 * the same key, so the CSMS writes the adjustment once. The CSMS decides by its threshold: 201 =
 * posted, 202 = waiting for another Admin (Billing Exceptions → "Điều chỉnh credit chờ duyệt").
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { useCreateCreditAdjustmentMutation } from '../../core/api/api';
import { vnd } from '../billing/format';
import {
  MANUAL_REASON,
  adjustmentError,
  adjustmentSchema,
  signedVnd,
  type AdjustmentForm,
  type AdjustmentValues,
} from './format';

export function CreditAdjustmentDialog({
  user,
  onDone,
  onCancel,
}: {
  user: { id: string; email: string; full_name: string };
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [create, { isLoading }] = useCreateCreditAdjustmentMutation();
  // One key per opened dialog: retries and double clicks reuse it.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AdjustmentForm, unknown, AdjustmentValues>({
    resolver: zodResolver(adjustmentSchema),
    mode: 'onTouched',
    defaultValues: { amount: '', reason_code: 'compensation', note: '' },
  });

  async function onValid(v: AdjustmentValues) {
    if (isLoading) return;
    const res = await create({
      userId: user.id,
      idempotencyKey,
      amount_vnd: Number(v.amount),
      reason_code: v.reason_code,
      note: v.note,
    });
    if ('error' in res)
      return setError('root.server', { type: 'server', message: adjustmentError(res.error) });
    const a = res.data.adjustment;
    onDone(
      res.data.status === 202
        ? `Vượt ngưỡng, chờ Admin khác duyệt: ${signedVnd(a.amount_vnd)} cho ${user.email} (yêu cầu #${a.id}, xem ở Ngoại lệ thanh toán → Điều chỉnh credit chờ duyệt).`
        : `Đã ghi sổ ${signedVnd(a.amount_vnd)} cho ${user.email}${
            a.balance_after_vnd === null ? '' : `, số dư sau điều chỉnh ${vnd(a.balance_after_vnd)}`
          }.`,
    );
  }

  return (
    <ConfirmDialog
      title={`Điều chỉnh credit · ${user.full_name}`}
      confirmLabel="Gửi điều chỉnh"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p className="muted small">
        Số dương cộng credit, số âm trừ credit. Khoản vượt ngưỡng cần một Admin khác duyệt trước khi
        ghi sổ.
      </p>
      <Field label="Số tiền (đồng)" error={errors.amount?.message}>
        {(a11y) => (
          <input
            {...a11y}
            {...register('amount')}
            className="input"
            inputMode="numeric"
            placeholder="vd. 50000 hoặc -50000"
          />
        )}
      </Field>
      <Field label="Lý do" error={errors.reason_code?.message}>
        {(a11y) => (
          <select {...a11y} {...register('reason_code')} className="input">
            {Object.entries(MANUAL_REASON).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Ghi chú (bắt buộc, 10–500 ký tự)" error={errors.note?.message}>
        {(a11y) => (
          <textarea {...a11y} {...register('note')} className="input" rows={3} maxLength={550} />
        )}
      </Field>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}
