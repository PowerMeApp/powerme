/**
 * The "Lịch sử" tab of every detail page (station status, charge point lifecycle, connector
 * status, session status…): one row per change — when, from → to, who, why — with the checklist's
 * filters (day range, resulting state) and "Xóa lọc". Most APIs return the whole history of one
 * record, so filtering and paging happen here (10 rows a page). With `server` (T226, connector
 * histories) the API filters and pages: the table shows the rows it is given, the filters are
 * controlled by the caller and the caller's server pager is the only pager.
 */
import { Group, Loader, Table, Text } from '@mantine/core';
import { IconArrowRight } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { inRange, NO_RANGE, when, type DayRange } from '../core/format/time';
import { DataTable, EmptyState } from './DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from './FilterBar';
import { Notice } from './Notice';
import { Pager, useClientPage } from './Pager';
import { StatusBadge } from './StatusBadge';

export interface HistoryRow {
  id: string;
  at: string;
  /** Null for the first state (record created). */
  from: string | null;
  to: string;
  /** Who did it (name / email), or the system source ("Trụ báo", "Hệ thống"). */
  actor?: string | null;
  reason?: ReactNode;
  /** Replaces the "from → to" cell when the change is not a state (e.g. edited specs). */
  change?: ReactNode;
  /** A warning badge after the change, e.g. "Bất thường" for an off-table OCPP status (T226). */
  flag?: { label: string; title: string } | null;
}

/** Filters and pager owned by the caller when the API filters and pages the history (T226). */
export interface ServerHistoryControls {
  range: DayRange;
  state: string;
  onRange: (range: DayRange) => void;
  onState: (state: string) => void;
  onClear: () => void;
  /** The server pager, or null when everything fits on one page. */
  pager: ReactNode;
}

/** state → [label, tone] */
export type StateLabels = Record<string, readonly [string, string]>;

function State({ value, labels }: { value: string; labels: StateLabels }) {
  const [label, tone] = labels[value] ?? [value, 'muted'];
  return (
    <StatusBadge tone={tone} size="sm">
      {label}
    </StatusBadge>
  );
}

export function HistoryTable({
  label,
  rows,
  labels,
  loading,
  error,
  actorLabel = 'Người thực hiện',
  reasonLabel = 'Lý do',
  server,
}: {
  /** Accessible name, e.g. "Lịch sử trạng thái trạm". */
  label: string;
  rows: HistoryRow[] | undefined;
  labels: StateLabels;
  loading?: boolean;
  /** Error text to show instead of the table. */
  error?: string | undefined;
  actorLabel?: string;
  /** Header of the last column (e.g. "Nguồn" for payment status events). */
  reasonLabel?: string;
  /** The API filters and pages: show `rows` as given, filters and pager come from the caller. */
  server?: ServerHistoryControls;
}) {
  const [localRange, setLocalRange] = useState<DayRange>(NO_RANGE);
  const [localState, setLocalState] = useState('');
  const range = server ? server.range : localRange;
  const state = server ? server.state : localState;
  const all = [...(rows ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const shown = server
    ? all
    : all.filter((r) => (!state || r.to === state) && inRange(r.at, range));
  const client = useClientPage(shown);
  const pageRows = server ? shown : client.pageRows;
  const footer = server ? server.pager : client.paged ? <Pager {...client.pagerProps} /> : null;
  const reset = client.reset;
  const filtered = !!(state || range[0] || range[1]);
  const setRange = (v: DayRange) => (server ? server.onRange(v) : (setLocalRange(v), reset()));
  const setState = (v: string) => (server ? server.onState(v) : (setLocalState(v), reset()));
  const clear = () =>
    server ? server.onClear() : (setLocalRange(NO_RANGE), setLocalState(''), reset());

  if (loading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error) return <Notice tone="error">{error}</Notice>;
  return (
    <>
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
        <SelectFilter
          label="Trạng thái sau"
          value={state}
          options={[['', 'Tất cả'], ...Object.entries(labels).map(([k, [l]]) => [k, l] as const)]}
          onChange={setState}
        />
        <ClearFiltersButton active={filtered} onClear={clear} />
      </FilterBar>
      {shown.length === 0 ? (
        <EmptyState>{filtered ? 'Không có dòng nào khớp bộ lọc.' : 'Chưa có lịch sử.'}</EmptyState>
      ) : (
        <DataTable label={label} minWidth={720} footer={footer ?? undefined}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Thời điểm</Table.Th>
              <Table.Th scope="col">Thay đổi</Table.Th>
              <Table.Th scope="col">{actorLabel}</Table.Th>
              <Table.Th scope="col">{reasonLabel}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {pageRows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td className="nowrap">{when(r.at)}</Table.Td>
                <Table.Td>
                  {r.change ?? (
                    <Group gap={6} wrap="nowrap">
                      {r.from ? (
                        <State value={r.from} labels={labels} />
                      ) : (
                        <Text c="dimmed">Tạo mới</Text>
                      )}
                      <IconArrowRight size={14} aria-label="sang" />
                      <State value={r.to} labels={labels} />
                      {r.flag && (
                        <StatusBadge tone="major" size="sm" title={r.flag.title}>
                          {r.flag.label}
                        </StatusBadge>
                      )}
                    </Group>
                  )}
                </Table.Td>
                <Table.Td>{r.actor ?? '—'}</Table.Td>
                <Table.Td>{r.reason ?? '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
