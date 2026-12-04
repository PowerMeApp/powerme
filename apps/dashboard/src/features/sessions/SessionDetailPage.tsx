/**
 * The page of one charging session (T223), for the Operator (/operator/sessions/:id, own site
 * only: the CSMS answers 404 for anything else) and the Admin (/admin/sessions/:id). Tabs in
 * `?tab=`: Tổng quan · Chi phí theo khung giờ · Thanh toán · Biểu đồ điện năng · Lịch sử trạng thái ·
 * Đối soát.
 *
 * Operator actions sit in the header: the screen 23 decisions (Gán tài xế, Đóng, Chốt đối soát)
 * when the session is in a queue, and Dừng sạc while it charges. The Admin has no action here except
 * "Sửa số tiền phiên" on the Thanh toán tab — never a stop button. A running session is refreshed
 * every 10 s.
 */
import { Button, Loader } from '@mantine/core';
import { useState } from 'react';
import { useParams } from 'react-router';
import type { SessionDetailView } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  errorMessage,
  useOperatorCommandMutation,
  useSessionDetailQuery,
  type ApiError,
  type SessionScope,
} from '../../core/api/api';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { DecisionDialog, type Decision } from './DecisionDialog';
import { NOT_ASSIGNABLE, RUNNING, SESSION_STATUS } from './format';
import { sessionsPath } from './SessionList';
import {
  CostTab,
  EnergyTab,
  HistoryTab,
  openRecords,
  OverviewTab,
  PaymentTab,
  ReconciliationTab,
} from './SessionTabs';

export const SESSION_DETAIL_POLL_MS = 10_000;

/** Header actions of the Operator (none for the Admin). */
function OperatorActions({
  s,
  onDecide,
  onStop,
}: {
  s: SessionDetailView;
  onDecide: (d: Decision) => void;
  onStop: () => void;
}) {
  const subject = {
    session_id: s.id,
    transaction_no: s.transaction_no,
    site_name: s.site_name ?? '—',
    charge_point_serial: s.serial_number,
    connector_no: s.connector_no,
    id_tag: s.id_tag ?? '—',
    energy_wh: s.energy_wh,
  };
  const stopped = !RUNNING.has(s.status) && s.status !== 'failed';
  const blocked = s.not_assignable_reason ? NOT_ASSIGNABLE[s.not_assignable_reason] : undefined;
  return (
    <>
      {s.payment_mode === 'unattributed' && stopped && (
        <>
          <Button
            disabled={!!blocked}
            title={blocked}
            onClick={() => onDecide({ kind: 'assign', s: subject })}
          >
            Gán tài xế
          </Button>
          <Button variant="default" onClick={() => onDecide({ kind: 'close', s: subject })}>
            Đóng
          </Button>
        </>
      )}
      {s.status === 'review' && (
        <Button onClick={() => onDecide({ kind: 'resolve', s: subject })}>Chốt đối soát</Button>
      )}
      {(s.status === 'active' || s.status === 'paused') && (
        <Button color="danger" variant="light" onClick={onStop}>
          Dừng sạc
        </Button>
      )}
    </>
  );
}

function StopDialog({
  s,
  onDone,
  onCancel,
}: {
  s: SessionDetailView;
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

export function SessionDetailPage({ scope }: { scope: SessionScope }) {
  const { id = '' } = useParams();
  const [poll, setPoll] = useState(0);
  const { data, error, isLoading } = useSessionDetailQuery(
    { scope, id },
    { pollingInterval: poll, skipPollingIfUnfocused: true },
  );
  const [decision, setDecision] = useState<Decision | null>(null);
  const [stopping, setStopping] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const running = !!data && RUNNING.has(data.status);
  if ((running ? SESSION_DETAIL_POLL_MS : 0) !== poll)
    setPoll(running ? SESSION_DETAIL_POLL_MS : 0);

  const list = { label: 'Phiên sạc', to: sessionsPath(scope) };
  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!data) {
    const notFound = (error as ApiError | undefined)?.status === 404;
    return (
      <>
        <Breadcrumbs items={[list, { label: notFound ? 'Không tìm thấy' : `#${id}` }]} />
        <Notice tone="error" role="alert">
          {notFound
            ? scope === 'operator'
              ? 'Không tìm thấy phiên sạc này trong phạm vi trạm của bạn.'
              : 'Không tìm thấy phiên sạc này.'
            : errorMessage(error)}
        </Notice>
      </>
    );
  }

  const s = data;
  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, 'muted'];
  const done = (text: string) => {
    setDecision(null);
    setStopping(false);
    setNote({ tone: 'ok', text });
  };
  return (
    <>
      <PageHeader
        crumbs={[list, { label: `#${s.id}` }]}
        title={`Phiên #${s.id}`}
        badges={
          <>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {s.has_conflict && <StatusBadge tone="major">Xung đột số đo</StatusBadge>}
            {s.delivered_offline && <StatusBadge tone="muted">Gửi bù offline</StatusBadge>}
          </>
        }
        subtitle={`Mã giao dịch ${s.transaction_no} · ${s.site_name ?? '—'} · ${
          s.display_code ?? s.serial_number
        } · Súng ${s.connector_no}`}
        actions={
          scope === 'operator' ? (
            <OperatorActions
              s={s}
              onDecide={(d) => {
                setNote(null);
                setDecision(d);
              }}
              onStop={() => {
                setNote(null);
                setStopping(true);
              }}
            />
          ) : undefined
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <DetailTabs
        label="Thông tin phiên"
        tabs={[
          { value: 'overview', label: 'Tổng quan', content: <OverviewTab s={s} scope={scope} /> },
          { value: 'cost', label: 'Chi phí theo khung giờ', content: <CostTab s={s} /> },
          { value: 'payment', label: 'Thanh toán', content: <PaymentTab s={s} scope={scope} /> },
          // T222 gives meter values to the Admin only; the Operator has no chart to show.
          ...(scope === 'admin'
            ? [{ value: 'energy', label: 'Biểu đồ điện năng', content: <EnergyTab s={s} /> }]
            : []),
          {
            value: 'history',
            label: 'Lịch sử trạng thái',
            content: <HistoryTab id={s.id} scope={scope} />,
          },
          {
            value: 'reconciliation',
            label: 'Đối soát',
            count: openRecords(s),
            content: <ReconciliationTab s={s} />,
          },
        ]}
      />
      {decision && (
        <DecisionDialog
          key={decision.s.session_id + decision.kind}
          decision={decision}
          onCancel={() => setDecision(null)}
          onDone={done}
        />
      )}
      {stopping && <StopDialog s={s} onCancel={() => setStopping(false)} onDone={done} />}
    </>
  );
}
