/**
 * T226: a confirm dialog whose reason is required (lifecycle of a charge point, suspend / resume of
 * a connector). The reason is trimmed and capped at REASON_MAX; an empty one shows "Nhập lý do"
 * under the field and nothing is sent. `warning` sits above the field (e.g. the charge point is
 * offline and will not get the command).
 */
import { Textarea } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import type { AvailabilityWarningCode } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { Notice } from '../../ui/Notice';

export const REASON_MAX = 500;

export function ReasonDialog({
  title,
  confirmLabel,
  danger,
  busy,
  intro,
  warning,
  error,
  onConfirm,
  onCancel,
}: {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  intro: ReactNode;
  warning?: ReactNode;
  /** The CSMS refusal, in Vietnamese. */
  error?: string | undefined;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  return (
    <ConfirmDialog
      title={title}
      confirmLabel={confirmLabel}
      danger={danger}
      busy={busy}
      onConfirm={() => {
        const r = reason.trim();
        if (!r) return setMissing(true);
        onConfirm(r);
      }}
      onCancel={onCancel}
    >
      <p>{intro}</p>
      {warning && (
        <Notice tone="warn" role="note">
          {warning}
        </Notice>
      )}
      <Textarea
        label="Lý do"
        required
        value={reason}
        maxLength={REASON_MAX}
        autosize
        minRows={2}
        error={missing ? 'Nhập lý do' : undefined}
        onChange={(e) => {
          setReason(e.currentTarget.value);
          setMissing(false);
        }}
      />
      {error && <FieldError message={error} />}
    </ConfirmDialog>
  );
}

/** T225 / T227: the charge point did not confirm ChangeAvailability; the change still holds. */
export function availabilityWarning(codes: readonly AvailabilityWarningCode[]): string {
  if (codes.includes('site_suspended'))
    return 'Trạm đang tạm ngừng nên súng vẫn bị khóa; chỉ nhận sạc khi trạm hoạt động lại.';
  const has = (s: string) => codes.some((c) => c.endsWith(`_${s}`));
  const why = has('rejected')
    ? 'Trụ từ chối lệnh đổi trạng thái'
    : has('scheduled')
      ? 'Trụ hẹn đổi trạng thái sau khi phiên đang chạy kết thúc'
      : has('timeout')
        ? 'Trụ không trả lời lệnh đổi trạng thái'
        : 'Trụ chưa nhận lệnh đổi trạng thái';
  return `${why}. Hệ thống vẫn đã ghi nhận thay đổi; màn hình trên trụ có thể chưa khớp cho tới khi trụ nối lại hoặc khởi động lại.`;
}
