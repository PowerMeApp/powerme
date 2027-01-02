/**
 * T196 (UC-ADM-05) "Sạc miễn phí": the idTag a charge point sends for a free-vend session (no
 * charge, BR-P08). Set or changed on the Admin charge point page ("Đặt mã" / "Sửa mã"); the code
 * itself is only shown in this dialog. PUT /admin/v1/charge-points/{id}/free-vend-tag.
 */
import { useState } from 'react';
import type { ChargePointLifecycle } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/Field';
import { useSetFreeVendTagMutation } from '../../core/api/api';
import { FREE_VEND_TAG, freeVendError } from './format';

export interface FreeVendTarget {
  id: string;
  serial_number: string;
  free_vend_tag?: string | null;
}

/** Lifecycles where the charge point has been onboarded, so a free-vend tag can be set (T196). */
export const canFreeVend = (cp: { lifecycle: ChargePointLifecycle }) =>
  cp.lifecycle !== 'registered' && cp.lifecycle !== 'decommissioned';

/** UC-ADM-05: set the idTag the charge point sends for a free-vend session; empty turns it off. */
export function FreeVendDialog({
  cp,
  onCancel,
  onDone,
}: {
  cp: FreeVendTarget;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const [tag, setTag] = useState(cp.free_vend_tag ?? '');
  const [error, setError] = useState('');
  const [save, { isLoading }] = useSetFreeVendTagMutation();
  async function submit() {
    const value = tag.trim();
    if (value && !FREE_VEND_TAG.test(value))
      return setError('Mã 1–20 ký tự không dấu, không có khoảng trắng ở đầu hoặc cuối');
    const result = await save({ id: cp.id, body: { free_vend_tag: value || null } });
    if ('error' in result) return setError(freeVendError(result.error));
    onDone(
      value
        ? `Trụ ${cp.serial_number}: phiên bắt đầu bằng mã ${value} từ giờ là sạc miễn phí.`
        : `Đã tắt sạc miễn phí trên trụ ${cp.serial_number}.`,
    );
  }
  return (
    <ConfirmDialog
      title={`Sạc miễn phí · ${cp.serial_number}`}
      confirmLabel="Lưu"
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void submit()}
    >
      <p className="muted small">
        Mã (idTag) trụ gửi khi sạc miễn phí, ví dụ HMI-FREEVEND. Phiên dùng mã này không tính tiền
        (BR-P08). Chỉ áp cho phiên bắt đầu sau khi lưu. Để trống để tắt.
      </p>
      <Field label="Mã sạc miễn phí" error={error}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            maxLength={20}
            value={tag}
            placeholder="Để trống = tắt"
            onChange={(e) => {
              setTag(e.target.value);
              setError('');
            }}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}
