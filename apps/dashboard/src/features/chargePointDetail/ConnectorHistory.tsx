/**
 * T226 — tabs of the connector drawer that read T227 history: OCPP status history
 * (connector_status_events), "Lịch sử vận hành" (suspend / resume / edited specs, who and why) and
 * the fault reports drivers sent. Status and operation history use the shared HistoryTable; the
 * fault reports get the same filters (day range, status, Xóa lọc).
 */
import { Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type {
  ConnectorAdminEvent,
  ConnectorFaultReport,
  ConnectorStatusEvent,
} from '@powerme/shared';
import {
  errorMessage,
  useConnectorAdminEventsQuery,
  useConnectorFaultReportsQuery,
  useConnectorStatusHistoryQuery,
  type DetailScope,
} from '../../core/api/api';
import { inRange, NO_RANGE, when, type DayRange } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { HistoryTable, type HistoryRow } from '../../ui/HistoryTable';
import { Notice } from '../../ui/Notice';
import { Pager, useClientPage } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { CONNECTOR_LABEL } from '../chargePoints/onboardSchema';
import { ADMIN_EVENT_STATES, CONNECTOR_STATES, FAULT_REPORT_STATUS } from './labels';

export function ConnectorStatusHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const { data, error, isLoading } = useConnectorStatusHistoryQuery({ scope, id });
  // Oldest first: "from" is the status of the row before (T227 does not send it). Time = when the
  // CSMS received it (the charge point's own clock may be wrong).
  const sorted = [...(data?.items ?? [])].sort(
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at),
  );
  const rows: HistoryRow[] | undefined = data
    ? sorted.map((e, i) => ({
        id: e.id,
        at: e.received_at,
        from: sorted[i - 1]?.status ?? null,
        to: e.status,
        actor: 'Trụ báo',
        reason: ocppDetail(e),
        // T226: the CSMS flags a StatusNotification off the OCPP 1.6 transition table (T13).
        flag: e.unexpected_transition ? UNEXPECTED : null,
      }))
    : undefined;
  const unexpected = data?.items.filter((e) => e.unexpected_transition).length ?? 0;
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
        loading={isLoading}
        error={error && !data ? errorMessage(error) : undefined}
        actorLabel="Nguồn"
        reasonLabel="Chi tiết OCPP"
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

export function ConnectorAdminHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const { data, error, isLoading } = useConnectorAdminEventsQuery({ scope, id });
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
    <HistoryTable
      label="Lịch sử vận hành súng"
      rows={rows}
      labels={ADMIN_EVENT_STATES}
      loading={isLoading}
      error={error && !data ? errorMessage(error) : undefined}
    />
  );
}

/** T227 sends no status: a report is open until `cleared_at` is set. */
const reportStatus = (r: ConnectorFaultReport) => (r.cleared_at ? 'cleared' : 'open');

export function ConnectorFaultReports({ scope, id }: { scope: DetailScope; id: string }) {
  const { data, error, isLoading } = useConnectorFaultReportsQuery({ scope, id });
  const [range, setRange] = useState<DayRange>(NO_RANGE);
  const [status, setStatus] = useState('');
  const all = [...(data?.items ?? [])].sort(
    (a, b) => Date.parse(b.reported_at) - Date.parse(a.reported_at),
  );
  const shown = all.filter(
    (r) => (!status || reportStatus(r) === status) && inRange(r.reported_at, range),
  );
  const { pageRows, paged, pagerProps, reset } = useClientPage(shown);
  const filtered = !!(status || range[0] || range[1]);
  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{errorMessage(error)}</Notice>;
  return (
    <>
      <FilterBar>
        <DateRangeFilter
          value={range}
          onChange={(v) => {
            setRange(v);
            reset();
          }}
        />
        <SelectFilter
          label="Trạng thái báo lỗi"
          value={status}
          options={[['', 'Tất cả'], ...Object.entries(FAULT_REPORT_STATUS)]}
          onChange={(v) => {
            setStatus(v);
            reset();
          }}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setRange(NO_RANGE);
            setStatus('');
            reset();
          }}
        />
      </FilterBar>
      {shown.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có báo lỗi nào khớp bộ lọc.' : 'Chưa có tài xế nào báo lỗi súng này.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Báo lỗi của súng"
          minWidth={640}
          footer={paged ? <Pager {...pagerProps} /> : undefined}
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Thời điểm</Table.Th>
              <Table.Th scope="col">Mã báo lỗi</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Mô tả</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {pageRows.map((r) => (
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
