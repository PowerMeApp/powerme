/**
 * T226 — tabs of the connector drawer that read T227 history: OCPP status history
 * (connector_status_events), "Lịch sử vận hành" (suspend / resume / edited specs, who and why) and
 * the fault reports drivers sent. Status and operation history use the shared HistoryTable; the
 * fault reports get the same filters (day range, status, Xóa lọc). The CSMS filters and pages each
 * history: one pager of 10 rows per tab, every filter is a query parameter, so filters and counts
 * cover the whole history and not only the rows on screen.
 */
import { Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type {
  ConnectorAdminEvent,
  ConnectorAdminEventKind,
  ConnectorAdminEventQuery,
  ConnectorFaultReport,
  ConnectorFaultReportQuery,
  ConnectorStatus,
  ConnectorStatusEvent,
  ConnectorStatusHistoryQuery,
} from '@powerme/shared';
import {
  errorMessage,
  useConnectorAdminEventsQuery,
  useConnectorFaultReportsQuery,
  useConnectorStatusHistoryQuery,
  type DetailScope,
} from '../../core/api/api';
import { dayRange, NO_RANGE, when, type DayRange } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { HistoryTable, type HistoryRow } from '../../ui/HistoryTable';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { CONNECTOR_LABEL } from '../chargePoints/onboardSchema';
import { ADMIN_EVENT_STATES, CONNECTOR_STATES, FAULT_REPORT_STATUS } from './labels';

/**
 * T226: page and filters of one history tab, all applied by the CSMS (`?page=&page_size=10&from=&to=`
 * plus the route's own filter). Back to page 1 when a filter or the connector changes. While another
 * page loads the previous rows stay on screen, so the arrows do not flash a loader.
 */
function useServerHistory<
  T extends { page: number; page_size: number; total: number; items: unknown[] },
  Q,
>(
  hook: (arg: { scope: DetailScope; id: string; page: number } & Q) => {
    data?: T | undefined;
    error?: unknown;
    isLoading: boolean;
  },
  scope: DetailScope,
  id: string,
  toQuery: (state: string, range: DayRange) => Q,
  noun: string,
) {
  const blank = { id, page: 1, state: '', range: NO_RANGE };
  const [view, setView] = useState(blank);
  const current = view.id === id ? view : blank;
  const { data, error, isLoading } = hook({
    scope,
    id,
    page: current.page,
    ...toQuery(current.state, current.range),
  });
  const first = data ? (data.page - 1) * data.page_size : 0;
  const pager =
    data && data.total > data.page_size ? (
      <Pager
        label="Trang lịch sử"
        note={noun}
        first={data.items.length ? first + 1 : 0}
        last={first + data.items.length}
        total={data.total}
        page={data.page}
        pages={pageCount(data.total, data.page_size)}
        onPage={(page) => setView({ ...current, page })}
      />
    ) : null;
  return {
    data,
    loading: isLoading && !data,
    failed: error ? errorMessage(error) : undefined,
    state: current.state,
    range: current.range,
    filtered: !!(current.state || current.range[0] || current.range[1]),
    pager,
    onState: (state: string) => setView({ ...current, state, page: 1 }),
    onRange: (range: DayRange) => setView({ ...current, range, page: 1 }),
    onClear: () => setView(blank),
  };
}

export function ConnectorStatusHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const h = useServerHistory(
    useConnectorStatusHistoryQuery,
    scope,
    id,
    (state, range): ConnectorStatusHistoryQuery => ({
      ...(state ? { to_status: state as ConnectorStatus } : {}),
      ...dayRange(range),
    }),
    'sự kiện',
  );
  const { data } = h;
  // "from" = previous_status, which the CSMS takes over the whole history (also right on older
  // pages). Time = when the CSMS received it (the charge point's own clock may be wrong).
  const rows: HistoryRow[] | undefined = data?.items.map((e) => ({
    id: e.id,
    at: e.received_at,
    from: e.previous_status ?? null,
    to: e.status,
    actor: 'Trụ báo',
    reason: ocppDetail(e),
    // T226: the CSMS flags a StatusNotification off the OCPP 1.6 transition table (T13).
    flag: e.unexpected_transition ? UNEXPECTED : null,
  }));
  // Counted by the CSMS over the whole history, not only the loaded page.
  const unexpected = data?.unexpected_total ?? 0;
  return (
    <>
      {unexpected > 0 && (
        <Notice tone="warn">
          {unexpected} lần chuyển trạng thái bất thường: trụ báo trạng thái không đúng bảng chuyển
          OCPP 1.6. Kiểm tra trụ hoặc firmware nếu lặp lại.
        </Notice>
      )}
      <HistoryTable
        label="Lịch sử trạng thái súng"
        rows={rows}
        labels={CONNECTOR_STATES}
        loading={h.loading}
        error={h.failed}
        actorLabel="Nguồn"
        reasonLabel="Chi tiết OCPP"
        server={h}
      />
    </>
  );
}

const UNEXPECTED = {
  label: 'Bất thường',
  title: 'Chuyển trạng thái không có trong bảng OCPP 1.6 (vẫn ghi nhận như trụ báo)',
};

/** errorCode (NoError hidden), vendorErrorCode and info of the StatusNotification; null if none. */
function ocppDetail(e: ConnectorStatusEvent) {
  const code = e.error_code && e.error_code !== 'NoError' ? e.error_code : null;
  const vendor = e.vendor_error_code || null;
  const info = e.info || null;
  if (!code && !vendor && !info) return null;
  return (
    <>
      {code && <div>{code}</div>}
      {vendor && <div className="muted small">Mã hãng: {vendor}</div>}
      {info && <div className="muted small">{info}</div>}
    </>
  );
}

const kw = (v: unknown) =>
  typeof v === 'number' || (typeof v === 'string' && v !== '') ? `${Number(v)} kW` : '—';
const type = (v: unknown) =>
  typeof v === 'string' ? (CONNECTOR_LABEL[v as keyof typeof CONNECTOR_LABEL] ?? v) : '—';

/** "CCS2 · 60 kW → CHAdeMO · 40 kW" for an edited connector. */
function specsChange(e: ConnectorAdminEvent): string {
  const side = (s: Record<string, unknown> | null) =>
    s ? `${type(s.connector_type)} · ${kw(s.max_power_kw)}` : '—';
  return `${side(e.before)} → ${side(e.after)}`;
}

/** "Trạng thái sau" of the operation history → the event kind the CSMS filters on. */
const ADMIN_EVENT_KIND: Record<string, ConnectorAdminEventKind> = {
  suspended: 'suspend',
  operative: 'resume',
  specs_change: 'specs_change',
};

export function ConnectorAdminHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const h = useServerHistory(
    useConnectorAdminEventsQuery,
    scope,
    id,
    (state, range): ConnectorAdminEventQuery => ({
      ...(ADMIN_EVENT_KIND[state] ? { kind: ADMIN_EVENT_KIND[state] } : {}),
      ...dayRange(range),
    }),
    'thao tác',
  );
  const { data } = h;
  const rows: HistoryRow[] | undefined = data?.items.map((e) => ({
    id: e.id,
    at: e.at,
    from: e.kind === 'suspend' ? 'operative' : e.kind === 'resume' ? 'suspended' : null,
    to: e.kind === 'suspend' ? 'suspended' : e.kind === 'resume' ? 'operative' : 'specs_change',
    ...(e.kind === 'specs_change' ? { change: <span>Sửa thông số: {specsChange(e)}</span> } : {}),
    actor: e.actor_name ?? (e.actor_user_id ? `Người dùng #${e.actor_user_id}` : 'Hệ thống'),
    reason: e.reason,
  }));
  return (
    <>
      <HistoryTable
        label="Lịch sử vận hành súng"
        rows={rows}
        labels={ADMIN_EVENT_STATES}
        loading={h.loading}
        error={h.failed}
        server={h}
      />
    </>
  );
}

/** T227 sends no status: a report is open until `cleared_at` is set. */
const reportStatus = (r: ConnectorFaultReport) => (r.cleared_at ? 'cleared' : 'open');

export function ConnectorFaultReports({ scope, id }: { scope: DetailScope; id: string }) {
  const h = useServerHistory(
    useConnectorFaultReportsQuery,
    scope,
    id,
    (state, range): ConnectorFaultReportQuery => ({
      ...(state ? { cleared: state === 'cleared' ? 'true' : 'false' } : {}),
      ...dayRange(range),
    }),
    'báo lỗi',
  );
  if (h.loading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (h.failed) return <Notice tone="error">{h.failed}</Notice>;
  const shown = h.data?.items ?? [];
  return (
    <>
      <FilterBar>
        <DateRangeFilter value={h.range} onChange={h.onRange} />
        <SelectFilter
          label="Trạng thái báo lỗi"
          value={h.state}
          options={[['', 'Tất cả'], ...Object.entries(FAULT_REPORT_STATUS)]}
          onChange={h.onState}
        />
        <ClearFiltersButton active={h.filtered} onClear={h.onClear} />
      </FilterBar>
      {shown.length === 0 ? (
        <EmptyState>
          {h.filtered
            ? 'Không có báo lỗi nào khớp bộ lọc.'
            : 'Chưa có tài xế nào báo lỗi súng này.'}
        </EmptyState>
      ) : (
        <DataTable label="Báo lỗi của súng" minWidth={640} footer={h.pager ?? undefined}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Thời điểm</Table.Th>
              <Table.Th scope="col">Mã báo lỗi</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Mô tả</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td className="nowrap">{when(r.reported_at)}</Table.Td>
                <Table.Td className="nowrap">#{r.report_no}</Table.Td>
                <Table.Td>
                  <StatusBadge tone={r.cleared_at ? 'muted' : 'major'} size="sm">
                    {FAULT_REPORT_STATUS[reportStatus(r)]}
                  </StatusBadge>
                </Table.Td>
                <Table.Td>{r.description || '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
