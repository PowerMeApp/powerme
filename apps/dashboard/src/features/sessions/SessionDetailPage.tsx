/**
 * The page of one charging session (T223), for the Operator (/operator/sessions/:id, own site
 * only: the CSMS answers 404 for anything else) and the Admin (/admin/sessions/:id). Tabs in
 * `?tab=`: Tổng quan · Chi phí theo khung giờ · Thanh toán · Biểu đồ điện năng · Lịch sử trạng thái ·
 * Đối soát. The energy chart is read-only for both; the Operator only reaches its own site (T241).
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
import {
  errorMessage,
  useSessionDetailQuery,
  type ApiError,
  type SessionScope,
} from '../../core/api/api';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { DecisionDialog, type Decision } from './DecisionDialog';
import { OcppFramesTab, TelemetryTab } from '../telemetry/TelemetryInspector';
import { NOT_ASSIGNABLE, RUNNING, SESSION_STATUS } from './format';
import { decisionSubject, StopDialog } from './SessionActions';
import { sessionsPath } from './SessionList';
import {
  CostTab,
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
  const subject = decisionSubject(s);
  const stopped = !RUNNING.has(s.status) && s.status !== 'failed';
  const blocked = s.not_assignable_reason ? NOT_ASSIGNABLE[s.not_assignable_reason] : undefined;
  // The CSMS says which decisions are still open (a closed session stays `unattributed`, so the
  // payment mode alone would keep the buttons after "Đóng"). Older CSMS without the field: as before.
  const assign = s.needs_action
    ? s.needs_action.includes('assign')
    : s.payment_mode === 'unattributed' && stopped;
  const resolve = s.needs_action ? s.needs_action.includes('resolve') : s.status === 'review';
  return (
    <>
      {assign && (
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
      {resolve && (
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
          // T252 (UI-51): Session Telemetry Inspector, Admin and Operator (its station, read-only).
          // Replaces the kWh / kW charts of T241: every measurand, live while charging.
          {
            value: 'telemetry',
            label: 'Đo đạc',
            content: <TelemetryTab sessionId={s.id} status={s.status} scope={scope} />,
          },
          {
            value: 'ocpp',
            label: 'Bản tin OCPP',
            content: <OcppFramesTab sessionId={s.id} scope={scope} />,
          },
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
