/**
 * The STM-6 actions of one FaultEvent (WF-04): Xác nhận (t2) → Reset (t4) → wait for the connector
 * to recover (t5) or the wait to expire (t6) → Đóng after a site visit (t7). Used by the screen 21
 * row and the fault detail page header.
 * Buttons come from the server's `allowed_actions` (D38); the server still decides, and a refused
 * action shows its message. Reset: Soft by default, Hard selectable (D40); on 409 `sessions_active`
 * a second confirmation lists the sessions and resends with `force`.
 */
import { Button, Group } from '@mantine/core';
import { useState } from 'react';
import type { FaultAction, OperatorFault, ResetType } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  errorMessage,
  useAcknowledgeFaultMutation,
  useCloseFaultMutation,
  useResetFaultMutation,
  type ApiError,
} from '../../core/api/api';
import { Notice, type Note } from '../../ui/Notice';
import { gunLabel } from '../chargePoints/connectorPolicy';

type Pending = FaultAction | 'force' | null;

const BUTTON: Record<FaultAction, string> = {
  acknowledge: 'Xác nhận',
  reset: 'Khởi động lại',
  close: 'Đóng',
};

export function FaultActions({
  fault,
  size = 'compact-sm',
  onNote,
}: {
  fault: Pick<OperatorFault, 'id' | 'event_no' | 'charge_point_serial' | 'allowed_actions'>;
  size?: 'compact-sm' | 'sm';
  /** Where the result message goes; without it the message shows under the buttons. */
  onNote?: (note: Note) => void;
}) {
  const [pending, setPending] = useState<Pending>(null);
  const [type, setType] = useState<ResetType>('Soft');
  const [sessions, setSessions] = useState<ApiError['sessions']>([]);
  const [ownNote, setOwnNote] = useState<Note>(null);
  const setNote = onNote ?? setOwnNote;
  const [ack, ackState] = useAcknowledgeFaultMutation();
  const [reset, resetState] = useResetFaultMutation();
  const [close, closeState] = useCloseFaultMutation();
  const busy = ackState.isLoading || resetState.isLoading || closeState.isLoading;
  const no = `#${fault.event_no}`;

  const run = async () => {
    if (pending === 'acknowledge' || pending === 'close') {
      const r = await (pending === 'acknowledge' ? ack(fault.id) : close(fault.id));
      setNote(
        r.error
          ? { tone: 'error', text: errorMessage(r.error) }
          : { tone: 'ok', text: `${pending === 'close' ? 'Đã đóng' : 'Đã xác nhận'} sự cố ${no}` },
      );
    } else if (pending === 'reset' || pending === 'force') {
      const r = await reset({
        id: fault.id,
        type,
        ...(pending === 'force' ? { force: true } : {}),
      });
      const err = r.error as ApiError | undefined;
      if (err?.code === 'sessions_active' && pending === 'reset') {
        setSessions(err.sessions ?? []);
        setPending('force');
        return;
      }
      if (err) setNote({ tone: 'error', text: errorMessage(err) });
      else if (r.data?.reset_status === 'Rejected')
        setNote({
          tone: 'warn',
          text: `Trụ sạc từ chối khởi động lại — sự cố ${no} về "Đã xác nhận"`,
        });
      else
        setNote({
          tone: 'ok',
          text: `Trụ sạc nhận lệnh khởi động lại ${type === 'Soft' ? 'phần mềm' : 'toàn trụ'}${r.data?.forced ? ' (đã cắt phiên đang sạc)' : ''}`,
        });
    }
    setPending(null);
  };

  return (
    <>
      {fault.allowed_actions.length > 0 && (
        <Group gap={6} wrap="wrap">
          {fault.allowed_actions.map((a) => (
            <Button
              key={a}
              type="button"
              size={size}
              variant={a === 'acknowledge' ? 'filled' : 'default'}
              disabled={busy}
              onClick={() => {
                setNote(null);
                setType('Soft');
                setPending(a);
              }}
            >
              {BUTTON[a]}
            </Button>
          ))}
        </Group>
      )}
      {!onNote && ownNote && (
        <Notice tone={ownNote.tone} className="note">
          {ownNote.text}
        </Notice>
      )}
      {pending && (
        <ConfirmDialog
          title={
            pending === 'acknowledge'
              ? `Xác nhận sự cố ${no}?`
              : pending === 'close'
                ? `Đóng sự cố ${no}?`
                : pending === 'reset'
                  ? `Khởi động lại ${fault.charge_point_serial}?`
                  : `${fault.charge_point_serial} đang có phiên sạc`
          }
          confirmLabel={
            pending === 'acknowledge'
              ? 'Xác nhận'
              : pending === 'close'
                ? 'Đóng sự cố'
                : pending === 'reset'
                  ? 'Gửi lệnh'
                  : 'Vẫn gửi lệnh'
          }
          danger={pending === 'force'}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={run}
        >
          {pending === 'acknowledge' && <p>Bạn đã thấy cảnh báo này và sẽ xử lý.</p>}
          {pending === 'close' && (
            <p>Chỉ đóng sau khi kỹ thuật đã kiểm tra tại chỗ. Trạng thái súng do trụ báo.</p>
          )}
          {pending === 'reset' && (
            <>
              <fieldset className="field">
                <legend>Kiểu khởi động lại</legend>
                {(['Soft', 'Hard'] as const).map((t) => (
                  <label key={t} className="radio-row">
                    <input
                      type="radio"
                      name={`reset-${fault.id}`}
                      checked={type === t}
                      aria-labelledby={`reset-label-${fault.id}-${t}`}
                      aria-describedby={`reset-help-${fault.id}-${t}`}
                      onChange={() => setType(t)}
                    />
                    <span>
                      <span id={`reset-label-${fault.id}-${t}`}>
                        {t === 'Soft' ? 'Khởi động lại phần mềm' : 'Khởi động lại toàn trụ'}
                      </span>
                      <span
                        id={`reset-help-${fault.id}-${t}`}
                        className="muted small"
                        style={{ display: 'block' }}
                      >
                        {t === 'Soft'
                          ? 'Yêu cầu trụ khởi động lại phần mềm. Thử cách này trước.'
                          : 'Yêu cầu trụ khởi động lại cả phần cứng. Dùng khi khởi động lại phần mềm không khắc phục được và hướng dẫn sự cố cho phép.'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="muted">
                Cả hai lựa chọn áp dụng cho cả trụ và có thể gián đoạn phiên sạc. Hệ thống chờ súng
                báo phục hồi để xác nhận sự cố đã được xử lý.
              </p>
            </>
          )}
          {pending === 'force' && (
            <Notice tone="warn" role="note" className="note">
              <p>Khởi động lại sẽ dừng giữa chừng các phiên sạc này:</p>
              <ul>
                {(sessions ?? []).map((s) => (
                  <li key={s.session_id}>
                    Súng {gunLabel(s.connector_no)} — phiên {s.session_id}
                  </li>
                ))}
              </ul>
              <p>Chỉ tiếp tục khi không thể chờ các phiên kết thúc.</p>
            </Notice>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
