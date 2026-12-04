/**
 * Operator actions on one session, shared by the "Phiên sạc" table and the session page (T223):
 * the subject of a screen 23 decision (DecisionDialog) and the "Dừng sạc" confirmation.
 */
import { useState } from 'react';
import type { SessionRow } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import { errorMessage, useOperatorCommandMutation } from '../../core/api/api';
import type { DecisionSession } from './DecisionDialog';

/** What the decision dialog shows of a session row or page. */
export const decisionSubject = (s: SessionRow): DecisionSession => ({
  session_id: s.id,
  transaction_no: s.transaction_no,
  site_name: s.site_name ?? '—',
  charge_point_serial: s.serial_number,
  connector_no: s.connector_no,
  id_tag: s.id_tag ?? '—',
  energy_wh: s.energy_wh,
});

export function StopDialog({
  s,
  onDone,
  onCancel,
}: {
  s: SessionRow;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [command, { isLoading }] = useOperatorCommandMutation();
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string>();
  async function send() {
    const res = await command({
      id: s.charge_point_id,
      action: 'stop',
      body: { session_id: s.id, request_id: requestId },
    });
    if ('error' in res) return setError(errorMessage(res.error));
    onDone(`Đã gửi lệnh dừng phiên #${s.id}; trạng thái cập nhật khi trụ báo kết thúc.`);
  }
  return (
    <ConfirmDialog
      title={`Dừng phiên #${s.id}?`}
      confirmLabel="Dừng sạc"
      danger
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() => void send()}
    >
      <p>
        Gửi lệnh dừng tới trụ {s.display_code ?? s.serial_number}, súng {s.connector_no}. Phiên chỉ
        kết thúc khi trụ báo kết thúc.
      </p>
      <FieldError message={error} />
    </ConfirmDialog>
  );
}
