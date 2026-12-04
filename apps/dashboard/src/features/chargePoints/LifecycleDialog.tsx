/**
 * T177 (UC-OPS-02, STM-3 #4 / #5) — "Tạm ngừng" / "Hoạt động lại" on Charge Point Detail (screen 20):
 * confirm, optional note, then POST …/disable or …/enable. A disabled charge point stays connected
 * but drivers no longer see or start it. Errors come from the API code, never the raw error.
 */
import { Textarea } from '@mantine/core';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  errorMessage,
  useSetChargePointInServiceMutation,
  type ApiError,
} from '../../core/api/api';

export const NOTE_MAX = 500;

/** Vietnamese text for the refusals of disable / enable. */
export function lifecycleError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'invalid_transition':
      return 'Trạng thái trụ đã thay đổi, trang đã được làm mới';
    case 'session_running':
      return 'Trụ đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ, chưa tạm ngừng được';
    case 'charge_point_not_found':
      return 'Không tìm thấy trụ sạc này';
  }
  return errorMessage(err);
}

export function LifecycleDialog({
  chargePointId,
  label,
  action,
  onClose,
}: {
  chargePointId: string;
  /** The code or serial shown in the title. */
  label: string;
  action: 'disable' | 'enable';
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [send, { error, isLoading }] = useSetChargePointInServiceMutation();
  const disable = action === 'disable';
  const confirm = async () => {
    const trimmed = note.trim();
    const r = await send({ id: chargePointId, action, ...(trimmed ? { note: trimmed } : {}) });
    if ('data' in r) onClose();
  };
  return (
    <ConfirmDialog
      title={disable ? `Tạm ngừng trụ ${label}` : `Cho trụ ${label} hoạt động lại`}
      confirmLabel={disable ? 'Tạm ngừng' : 'Hoạt động lại'}
      danger={disable}
      busy={isLoading}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      <p>
        {disable
          ? 'Tài xế sẽ không thấy trụ này khi tìm trạm và không bắt đầu sạc được (kể cả lệnh từ trang này). Trụ vẫn giữ kết nối với hệ thống. Chỉ tạm ngừng được khi trụ không có phiên sạc.'
          : 'Trụ sẽ hiện lại cho tài xế và nhận phiên sạc mới.'}
      </p>
      <Textarea
        label="Lý do (không bắt buộc)"
        value={note}
        maxLength={NOTE_MAX}
        autosize
        minRows={2}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      {error && <FieldError message={lifecycleError(error)} />}
    </ConfirmDialog>
  );
}
