/**
 * The page of one FaultEvent (screen 21 detail), for the Operator (/operator/faults/:id, own site
 * only: the CSMS answers 404 for anything else) and the Admin (/admin/faults/:id, read-only, any
 * Operator). Opened from `#N` on screen 21, the charge point "Sự cố" tab and the station faults tab.
 *
 * Header: kind, status and severity, where it is (station · charge point · connector) and, for the
 * Operator, the STM-6 actions (shared with the row). Tabs in `?tab=`, like the other detail pages:
 * Tổng quan · Trụ sạc báo (the raising StatusNotification) · Phiên sạc bị ảnh hưởng · Báo cáo của tài
 * xế · Khởi động lại · Diễn biến.
 * An open fault is refreshed every 3 s, every 1 s while a reset is awaited (as the list).
 */
import { Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { OperatorFaultDetail } from '@powerme/shared';
import { Breadcrumbs, type Crumb } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useFaultDetailQuery,
  type ApiError,
  type DetailScope,
} from '../../core/api/api';
import { DataTable } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { DetailTabs } from '../../ui/DetailTabs';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { SEVERITY_TONE } from '../../ui/tones';
import { gunLabel } from '../chargePoints/connectorPolicy';
import { Head, InfoList } from '../payments/detail';
import { FaultActions } from './FaultActions';
import { FAST_POLL_MS, POLL_MS } from './FaultTable';
import { Countdown, FAULT_SEVERITY, FAULT_STATUS, faultTime, kindLabel } from './faultFormat';

const SOURCE = {
  ocpp: 'Trụ sạc tự báo',
  driver_report: 'Tài xế báo',
  operator: 'Nhân viên tạo',
} as const;
const EVENT = {
  raised: 'Phát sinh sự cố',
  acknowledged: 'Nhân viên xác nhận',
  reset: 'Gửi lệnh khởi động lại',
  resolved: 'Đã xử lý',
} as const;
const COMMAND: Record<string, string> = {
  pending: 'Chờ gửi',
  sent: 'Đã gửi',
  accepted: 'Trụ đã nhận',
  rejected: 'Trụ từ chối',
  failed: 'Lỗi',
  timeout: 'Hết hạn chờ',
};

/** "2 giờ 5 phút" from raised to resolved (or now). */
function openFor(f: OperatorFaultDetail): string {
  const end = f.resolved_at ? Date.parse(f.resolved_at) : Date.now();
  const min = Math.max(0, Math.round((end - Date.parse(f.raised_at)) / 60_000));
  if (min < 1) return 'dưới 1 phút';
  const h = Math.floor(min / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d} ngày ${h % 24} giờ`;
  return h > 0 ? `${h} giờ ${min % 60} phút` : `${min} phút`;
}

/** Links of one fault, in the area of the page. */
function links(scope: DetailScope, f: OperatorFaultDetail) {
  const cp = `/${scope}/charge-points/${f.charge_point_id}`;
  return {
    chargePoint: cp,
    gun: f.connector_id ? `${cp}?gun=${f.connector_id}` : null,
    faultsTab: `${cp}?tab=faults`,
    commandsTab: `${cp}?tab=commands`,
    station: f.site_id
      ? scope === 'admin'
        ? `/admin/sites/${f.site_id}`
        : `/operator/stations/${f.site_id}`
      : null,
    session: f.session ? `/${scope}/sessions/${f.session.id}` : null,
  };
}

function Overview({ f, scope }: { f: OperatorFaultDetail; scope: DetailScope }) {
  const to = links(scope, f);
  return (
    <InfoList
      rows={[
        ['Loại', kindLabel(f)],
        ['Nguồn', SOURCE[f.source] ?? f.source],
        ['Mã lỗi', f.error_code ?? '—'],
        ['Hướng dẫn xử lý', f.hint],
        [
          'Trạm sạc',
          to.station ? (
            <Link to={to.station}>{f.station_name ?? '—'}</Link>
          ) : (
            (f.station_name ?? '—')
          ),
        ],
        ['Trụ sạc', <Link to={to.chargePoint}>{f.charge_point_serial}</Link>],
        [
          'Súng',
          to.gun && f.connector_no ? (
            <Link to={to.gun}>Súng {gunLabel(f.connector_no)}</Link>
          ) : (
            'Toàn trụ sạc'
          ),
        ],
        [
          'Kết nối trụ',
          <StatusBadge tone={f.charge_point_online ? 'ok' : 'muted'}>
            {f.charge_point_online ? 'Đang kết nối' : 'Mất kết nối'}
          </StatusBadge>,
        ],
        ['Phát sinh lúc', faultTime(f.raised_at)],
        [
          'Xác nhận lúc',
          f.acknowledged_at
            ? `${faultTime(f.acknowledged_at)}${f.acknowledged_by ? ` · ${f.acknowledged_by}` : ''}`
            : '—',
        ],
        ['Xử lý xong lúc', faultTime(f.resolved_at)],
        [f.resolved_at ? 'Thời gian mở' : 'Đã mở', openFor(f)],
        ['Sự cố khác của trụ', <Link to={to.faultsTab}>Xem tab Sự cố của trụ sạc</Link>],
      ]}
    />
  );
}

function ChargePointReport({ f }: { f: OperatorFaultDetail }) {
  const e = f.status_event;
  if (!e)
    return (
      <p className="muted">
        {f.kind === 'offline'
          ? 'Trụ sạc mất kết nối nên không gửi mã lỗi.'
          : 'Sự cố này không do trụ sạc tự báo.'}
      </p>
    );
  return (
    <InfoList
      rows={[
        ['Trạng thái súng', e.status],
        ['Mã lỗi OCPP', e.error_code],
        ['Mã lỗi của hãng', e.vendor_error_code ?? '—'],
        ['Thông tin thêm', e.info ?? '—'],
        ['Giờ trên trụ', faultTime(e.cp_timestamp)],
        ['Hệ thống nhận lúc', faultTime(e.received_at)],
      ]}
    />
  );
}

function AffectedSession({ f, scope }: { f: OperatorFaultDetail; scope: DetailScope }) {
  const s = f.session;
  const to = links(scope, f).session;
  if (!s || !to)
    return <p className="muted">Không có phiên sạc nào đang chạy trên súng này khi lỗi xảy ra.</p>;
  return (
    <InfoList
      rows={[
        [
          'Phiên',
          <Link className="cell-title" to={to}>
            #{s.id}
          </Link>,
        ],
        ['Bắt đầu', faultTime(s.started_at)],
        ['Kết thúc', s.stopped_at ? faultTime(s.stopped_at) : 'Chưa kết thúc'],
        ['Lý do dừng', s.stop_reason ?? '—'],
      ]}
    />
  );
}

function Reports({ f, scope }: { f: OperatorFaultDetail; scope: DetailScope }) {
  if (!f.reports.length) return <p className="muted">Không có báo cáo của tài xế.</p>;
  return (
    <ol className="fault-reports">
      {f.reports.map((r) => (
        <li key={r.report_no}>
          <div className="muted small">
            Báo cáo #{r.report_no} ·{' '}
            {r.connector_no ? `Súng ${gunLabel(r.connector_no)}` : 'toàn trụ'} ·{' '}
            {faultTime(r.reported_at)}
            {r.cleared_at && ` · đã xử lý ${faultTime(r.cleared_at)}`}
            {scope === 'admin' && r.driver_id && (
              <>
                {' · '}
                <Link to={`/admin/customers/${r.driver_id}`}>Xem tài xế</Link>
              </>
            )}
          </div>
          <p className="fault-report-text">{r.description}</p>
        </li>
      ))}
    </ol>
  );
}

function Resets({ f, scope }: { f: OperatorFaultDetail; scope: DetailScope }) {
  if (!f.resets.length) return <p className="muted">Chưa gửi lệnh khởi động lại.</p>;
  return (
    <>
      <DataTable label="Lệnh khởi động lại">
        <Head cols={['Gửi lúc', 'Kiểu', 'Kết quả', 'Trụ trả lời lúc', 'Người gửi', 'Ghi chú']} />
        <Table.Tbody>
          {f.resets.map((r) => (
            <Table.Tr key={r.command_id}>
              <Table.Td className="nowrap">{faultTime(r.requested_at)}</Table.Td>
              <Table.Td>{r.type === 'Hard' ? 'Toàn trụ' : 'Phần mềm'}</Table.Td>
              <Table.Td>{COMMAND[r.status] ?? r.status}</Table.Td>
              <Table.Td className="nowrap">{faultTime(r.responded_at)}</Table.Td>
              <Table.Td>{r.requested_by ?? '—'}</Table.Td>
              <Table.Td>{r.error ?? '—'}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
      <p className="small">
        <Link to={links(scope, f).commandsTab}>Mọi lệnh đã gửi tới trụ sạc</Link>
      </p>
    </>
  );
}

function Timeline({ f }: { f: OperatorFaultDetail }) {
  return (
    <ol className="fault-timeline" aria-label="Diễn biến">
      {f.timeline.map((t, i) => (
        <li key={`${t.event}-${i}`}>
          <span className="nowrap">{faultTime(t.at)}</span> · {EVENT[t.event]}
        </li>
      ))}
    </ol>
  );
}

export function FaultDetailPage({ scope }: { scope: DetailScope }) {
  const { id = '' } = useParams();
  const [poll, setPoll] = useState(0);
  const { data, error, isLoading } = useFaultDetailQuery(
    { scope, id },
    { pollingInterval: poll, skipPollingIfUnfocused: true },
  );
  const [note, setNote] = useState<Note>(null);
  const wanted =
    !data || data.status === 'resolved' ? 0 : data.status === 'resetting' ? FAST_POLL_MS : POLL_MS;
  if (wanted !== poll) setPoll(wanted);

  // The Admin has no fault list: the trail goes through the charge point instead.
  const trail = (f?: OperatorFaultDetail): Crumb[] =>
    scope === 'operator'
      ? [{ label: 'Cảnh báo sự cố', to: '/operator/faults' }]
      : [
          { label: 'Trụ sạc', to: '/admin/charge-points' },
          ...(f
            ? [
                {
                  label: f.charge_point_serial,
                  to: `/admin/charge-points/${f.charge_point_id}?tab=faults`,
                },
              ]
            : []),
        ];

  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!data) {
    const notFound = (error as ApiError | undefined)?.status === 404;
    return (
      <>
        <Breadcrumbs items={[...trail(), { label: notFound ? 'Không tìm thấy' : `#${id}` }]} />
        <Notice tone="error" role="alert">
          {notFound
            ? scope === 'operator'
              ? 'Không tìm thấy sự cố này trong phạm vi trạm của bạn.'
              : 'Không tìm thấy sự cố này.'
            : errorMessage(error)}
        </Notice>
      </>
    );
  }

  const f = data;
  const open = f.status !== 'resolved';
  return (
    <>
      <PageHeader
        crumbs={[...trail(f), { label: `#${f.event_no}` }]}
        title={`Sự cố #${f.event_no}`}
        badges={
          <>
            <StatusBadge tone={open ? '' : 'muted'}>{FAULT_STATUS[f.status]}</StatusBadge>
            <StatusBadge
              tone={SEVERITY_TONE[f.severity]}
              variant={f.severity === 'critical' && open ? 'filled' : 'light'}
            >
              {FAULT_SEVERITY[f.severity]}
            </StatusBadge>
            {f.status === 'resetting' && f.reset?.deadline && (
              <Countdown deadline={f.reset.deadline} />
            )}
          </>
        }
        subtitle={`${kindLabel(f)} · ${f.station_name ?? '—'} · ${f.charge_point_serial}`}
        actions={
          scope === 'operator' && f.allowed_actions.length > 0 ? (
            <FaultActions fault={f} size="sm" onNote={setNote} />
          ) : undefined
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <DetailTabs
        label="Thông tin sự cố"
        tabs={[
          { value: 'overview', label: 'Tổng quan', content: <Overview f={f} scope={scope} /> },
          { value: 'signal', label: 'Trụ sạc báo', content: <ChargePointReport f={f} /> },
          {
            value: 'session',
            label: 'Phiên sạc bị ảnh hưởng',
            content: <AffectedSession f={f} scope={scope} />,
          },
          {
            value: 'reports',
            label: 'Báo cáo của tài xế',
            count: f.reports.length,
            content: <Reports f={f} scope={scope} />,
          },
          {
            value: 'resets',
            label: 'Khởi động lại',
            count: f.resets.length,
            content: <Resets f={f} scope={scope} />,
          },
          { value: 'timeline', label: 'Diễn biến', content: <Timeline f={f} /> },
        ]}
      />
    </>
  );
}
