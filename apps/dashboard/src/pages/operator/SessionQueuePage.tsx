/**
 * Screen 23 — Unattributed Sessions (UC-OPS-05, F-12, WF-03; FE-12). Two queues of the signed-in
 * staff's Operator, from GET /api/operator/v1/sessions:
 *   - "Chưa gắn tài xế": stopped `unattributed` sessions (unknown card, free vend…). Assign to a
 *     driver (then billed, BR-P06) or close without billing. Sạc miễn phí / wallet-card sessions can
 *     only be closed (BR-P08).
 *   - "Cần xem lại": sessions in `review` (reconciliation conflict). Resolve → `reconciled`
 *     (STM-1 #17), which also settles the bill.
 * Every decision needs a note and is logged with the staff user as actor (CSMS side). The rules
 * live in Trí's services (BE-18, BE-24); this page only collects the decision. Queue kept in
 * `?queue=review`; polled every 10 s. Lives at /operator/session-queue since T223 (the "Phiên sạc"
 * list took /operator/sessions); each session number opens its page.
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { ReviewSession, SessionQueue, UnattributedSession } from '@powerme/shared';
import {
  SESSION_PAGE_SIZE,
  useOperatorSessionsQuery,
  useOperatorSummaryQuery,
} from '../../core/api/api';
import { ago, useNow } from '../../features/chargePoints/format';
import { DecisionDialog, type Decision } from '../../features/sessions/DecisionDialog';
import {
  kwh,
  NOT_ASSIGNABLE,
  ORIGIN,
  PAYMENT,
  RECORD,
  sessionError,
} from '../../features/sessions/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';

export const SESSION_POLL_MS = 10_000;

const QUEUES: readonly [SessionQueue, string][] = [
  ['unattributed', 'Chưa gắn tài xế'],
  ['review', 'Cần xem lại'],
];

/**
 * One open reconciliation record as a readable label: `conflict: meter_stop…` → "Số đo cuối không
 * khớp chuỗi đo". Unattributed records carry only details (`card_status=…`): `fallback` names them.
 */
function RecordList({ records, fallback }: { records: string[]; fallback: string }) {
  if (records.length === 0) return <>{fallback}</>;
  return (
    <ul className="record-list">
      {records.map((text, i) => {
        const kind = /^([a-z_]+):/.exec(text)?.[1];
        const label = kind ? (RECORD[kind] ?? kind) : fallback;
        return (
          <li key={i} title={text}>
            {label}
          </li>
        );
      })}
    </ul>
  );
}

function UnattributedRow({
  s,
  now,
  onDecide,
}: {
  s: UnattributedSession;
  now: number;
  onDecide: (d: Decision) => void;
}) {
  const blocked = s.not_assignable_reason ? NOT_ASSIGNABLE[s.not_assignable_reason] : null;
  return (
    <Table.Tr aria-label={`Phiên #${s.session_id}`} data-tone={blocked ? 'muted' : 'major'}>
      <Table.Td>
        <Link className="cell-title" to={`/operator/sessions/${s.session_id}`}>
          #{s.session_id}
        </Link>
        <div className="muted small">Mã GD {s.transaction_no}</div>
        <div className="muted small">dừng {ago(s.stopped_at, now)}</div>
      </Table.Td>
      <Table.Td>
        <Link className="cell-title" to={`/operator/charge-points/${s.charge_point_id}`}>
          {s.charge_point_serial}
        </Link>
        <div className="muted small">
          Súng {s.connector_no} · <Link to={`/operator/stations/${s.site_id}`}>{s.site_name}</Link>
        </div>
        {s.delivered_offline && (
          <div>
            <StatusBadge tone="major">gửi bù sau khi nối lại</StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td>
        {s.id_tag}
        <div className="muted small">{ORIGIN[s.origin] ?? s.origin}</div>
      </Table.Td>
      <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
      <Table.Td className="small">
        {blocked ?? <RecordList records={s.open_records} fallback="Thẻ không xác định" />}
      </Table.Td>
      <Table.Td>
        <Group gap={6} wrap="nowrap">
          <Button
            type="button"
            size="compact-sm"
            disabled={!!blocked}
            title={blocked ?? undefined}
            onClick={() => onDecide({ kind: 'assign', s })}
          >
            Gán tài xế
          </Button>
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            onClick={() => onDecide({ kind: 'close', s })}
          >
            Đóng
          </Button>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

function ReviewRow({ s, onDecide }: { s: ReviewSession; onDecide: (d: Decision) => void }) {
  return (
    <Table.Tr aria-label={`Phiên #${s.session_id}`} data-tone="major">
      <Table.Td>
        <Link className="cell-title" to={`/operator/sessions/${s.session_id}`}>
          #{s.session_id}
        </Link>
        <div className="muted small">Mã GD {s.transaction_no}</div>
        <div className="muted small">{s.stopped ? 'đã dừng' : 'trụ chưa báo kết thúc phiên'}</div>
      </Table.Td>
      <Table.Td>
        <Link className="cell-title" to={`/operator/charge-points/${s.charge_point_id}`}>
          {s.charge_point_serial}
        </Link>
        <div className="muted small">
          Súng {s.connector_no} · <Link to={`/operator/stations/${s.site_id}`}>{s.site_name}</Link>
        </div>
      </Table.Td>
      <Table.Td>
        {s.id_tag}
        <div className="muted small">
          {ORIGIN[s.origin] ?? s.origin} · {PAYMENT[s.payment_mode] ?? s.payment_mode}
        </div>
      </Table.Td>
      <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
      <Table.Td className="small">
        <RecordList records={s.open_records} fallback="—" />
      </Table.Td>
      <Table.Td>
        <Button type="button" size="compact-sm" onClick={() => onDecide({ kind: 'resolve', s })}>
          Chốt đối soát
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

export function SessionQueuePage() {
  const [params, setParams] = useSearchParams();
  const queue: SessionQueue = params.get('queue') === 'review' ? 'review' : 'unattributed';
  const [page, setPage] = useState(1);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState<Note>(null);
  const now = useNow();
  const { data, error, isLoading } = useOperatorSessionsQuery(
    { queue, page },
    { pollingInterval: SESSION_POLL_MS, skipPollingIfUnfocused: true },
  );
  const current = data?.queue === queue ? data : undefined;
  const total = current?.total ?? 0;
  const pages = pageCount(total, SESSION_PAGE_SIZE);
  if (current && page > pages) setPage(pages);

  // Count of each queue on its tab (same summary as the menu badge).
  const { data: summary } = useOperatorSummaryQuery(undefined, {
    pollingInterval: SESSION_POLL_MS,
    skipPollingIfUnfocused: true,
  });
  const counts: Record<SessionQueue, number | undefined> = {
    unattributed: summary?.unattributed_sessions,
    review: summary?.sessions_to_review,
  };

  const switchQueue = (next: SessionQueue) => {
    setPage(1);
    setNote(null);
    setParams(
      (p) => {
        if (next === 'review') p.set('queue', 'review');
        else p.delete('queue');
        return p;
      },
      { replace: true },
    );
  };

  const first = (page - 1) * SESSION_PAGE_SIZE + 1;

  return (
    <>
      <PageHeader crumbs={[{ label: 'Phiên cần xử lý' }]} title="Phiên cần xử lý" />
      <QueueSwitch
        label="Hàng đợi"
        value={queue}
        onChange={switchQueue}
        items={QUEUES.map(([key, label]) => ({
          key,
          label,
          count: counts[key],
          countLabel: 'phiên',
        }))}
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading || (!current && !error) ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !current ? (
        <Notice tone="error">{sessionError(error)}</Notice>
      ) : !current || current.items.length === 0 ? (
        <EmptyState>
          {queue === 'review'
            ? 'Không có phiên nào cần xem lại.'
            : 'Không có phiên nào chưa gắn tài xế.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={960}
          footer={
            <Pager
              first={first}
              last={first + current.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Phiên</Table.Th>
              <Table.Th scope="col">Trụ sạc · trạm sạc</Table.Th>
              <Table.Th scope="col">Thẻ / nguồn</Table.Th>
              <Table.Th scope="col">Năng lượng</Table.Th>
              <Table.Th scope="col">{queue === 'review' ? 'Bản ghi đối soát' : 'Lý do'}</Table.Th>
              <Table.Th scope="col">Xử lý</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {current.queue === 'unattributed'
              ? current.items.map((s) => (
                  <UnattributedRow key={s.session_id} s={s} now={now} onDecide={setDecision} />
                ))
              : current.items.map((s) => (
                  <ReviewRow key={s.session_id} s={s} onDecide={setDecision} />
                ))}
          </Table.Tbody>
        </DataTable>
      )}
      {decision && (
        <DecisionDialog
          key={decision.s.session_id + decision.kind}
          decision={decision}
          onCancel={() => setDecision(null)}
          onDone={(text) => {
            setDecision(null);
            setNote({ tone: 'ok', text });
          }}
        />
      )}
    </>
  );
}
