/**
 * T236 "Xem đầy đủ": the Admin picks which fields to see and gives a reason (10–500 characters); the
 * CSMS logs the access in the same transaction and returns those fields
 * (POST /api/admin/v1/users/{id}/pii-reveal). The result goes to the page through `onRevealed` and
 * lives in its state only: a mutation, nothing kept in the RTK cache.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { PiiReveal } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import { useRevealDriverPiiMutation } from '../../core/api/api';
import { customerError } from './format';
import { PII_FIELDS, revealSchema, type RevealForm, type RevealValues } from './pii';

export function PiiRevealDialog({
  userId,
  onRevealed,
  onCancel,
}: {
  userId: string;
  onRevealed: (r: PiiReveal) => void;
  onCancel: () => void;
}) {
  const [reveal, { isLoading }] = useRevealDriverPiiMutation();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RevealForm, unknown, RevealValues>({
    resolver: zodResolver(revealSchema),
    mode: 'onTouched',
    defaultValues: { fields: PII_FIELDS.map(([k]) => k), reason: '' },
  });

  async function onValid(v: RevealValues) {
    if (isLoading) return;
    const res = await reveal({ id: userId, fields: v.fields, reason: v.reason });
    if ('error' in res)
      return setError('root.server', { type: 'server', message: customerError(res.error) });
    onRevealed(res.data);
  }

  return (
    <ConfirmDialog
      title="Xem đầy đủ thông tin cá nhân"
      confirmLabel="Xem đầy đủ"
      busy={isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <p className="muted small">
        Mỗi lần xem được ghi vào nhật ký (người xem, trường, lý do). Giá trị đầy đủ chỉ hiện trên
        trang này, rời trang là mất.
      </p>
      <fieldset
        aria-invalid={!!errors.fields}
        aria-describedby={errors.fields ? 'pii-fields-error' : undefined}
      >
        <legend>Trường cần xem</legend>
        {PII_FIELDS.map(([key, label]) => (
          <label key={key} className="field-check">
            <input type="checkbox" value={key} {...register('fields')} /> {label}
          </label>
        ))}
        {errors.fields?.message && (
          <p className="form-error" id="pii-fields-error" role="alert">
            {errors.fields.message}
          </p>
        )}
      </fieldset>
      <Field label="Lý do (bắt buộc, 10–500 ký tự)" error={errors.reason?.message}>
        {(a11y) => (
          <textarea
            {...a11y}
            {...register('reason')}
            className="input"
            rows={3}
            maxLength={550}
            placeholder="vd. Khiếu nại #42: xác minh chủ thẻ với tổng đài"
          />
        )}
      </Field>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}
