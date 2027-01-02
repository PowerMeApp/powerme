/**
 * The fault table of screen 21, also the fault history of screen 20 (FE-05, filtered by charge
 * point). One table in the server's order (open → severity → newest, D39), filtered by status and
 * (on screen 21) by charge point and days, Admin also by station, paged on the server (FAULT_PAGE_SIZE rows). Polling (D5): 3 s, 1 s while a fault on the page is
 * resetting so t5 / t6 show quickly. Realtime push is a known gap (W2).
 * T226: `scope="admin"` is the Admin charge point page: same list over every Operator, read only
 * (no actions column).
 */
import { Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type { FaultListStatus, FaultSeverity } from '@powerme/shared';
import {
  type DetailScope,
  errorMessage,
  FAULT_PAGE_SIZE,
  useOperatorFaultsQuery,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { dayRange, NO_RANGE, type DayRange } from '../../core/format/time';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { ChargePointFilter, OperatorSiteFilter, SiteFilter } from '../filters/RemoteFilters';
import { FaultRow } from './FaultRow';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['serial_number', 'severity', 'status', 'raised_at'];

export const POLL_MS = 3000;
export const FAST_POLL_MS = 1000;

const FILTERS: readonly (readonly [FaultListStatus, string])[] = [
  ['open', 'Đang mở'],
  ['raised', 'Mới'],
  ['acknowledged', 'Đã xác nhận'],
  ['resetting', 'Đang khởi động lại'],
  ['resolved', 'Đã xử lý'],
  ['all', 'Tất cả'],
];

const SEVERITIES: readonly (readonly ['' | FaultSeverity, string])[] = [
  ['', 'Tất cả'],
  ['critical', 'Nghiêm trọng'],
  ['major', 'Nặng'],
  ['minor', 'Nhẹ'],
];

export function FaultTable({
  chargePointId,
  defaultStatus = 'open',
  scope = 'operator',
}: {
  /** Screen 20: only this charge point's faults (its fault history). */
  chargePointId?: string;
  defaultStatus?: FaultListStatus;
  scope?: DetailScope;
}) {
  const admin = scope === 'admin';
  const [status, setStatus] = useState<FaultListStatus>(defaultStatus);
  const [picked, setPicked] = useState('');
  const [severity, setSeverity] = useState<'' | FaultSeverity>('');
  const [site, setSite] = useState('');
  const [range, setRange] = useState<DayRange>(NO_RANGE);
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const [fast, setFast] = useState(false);
  const cpFilter = chargePointId ?? picked;
  const { data, error, isLoading } = useOperatorFaultsQuery(
    {
      ...(sort.value ? { sort: sort.value } : {}),
      status,
      page,
      ...(cpFilter ? { chargePointId: cpFilter } : {}),
      ...(severity ? { severity } : {}),
      ...(site ? { siteId: site } : {}),
      ...dayRange(range),
      ...(admin ? { scope } : {}),
    },
    { pollingInterval: fast ? FAST_POLL_MS : POLL_MS, skipPollingIfUnfocused: true },
  );
  const filtered = !!(
    status !== defaultStatus ||
    severity ||
    site ||
    picked ||
    range[0] ||
    range[1]
  );
  const faults = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total, FAULT_PAGE_SIZE);
  const resetting = faults.some((f) => f.status === 'resetting');
  if (resetting !== fast) setFast(resetting);
  // Rows can leave the filter while polling; never stay on a page past the end.
  if (data && page > pages) setPage(pages);

  // Range from the response, not `page`: the old rows stay on screen while the next page loads.
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? FAULT_PAGE_SIZE) + 1;
  const last = first + faults.length - 1;

  return (
    <>
      <FilterBar>
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={FILTERS}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Mức độ"
          value={severity}
          options={SEVERITIES}
          onChange={(v) => {
            setSeverity(v);
            setPage(1);
          }}
        />
        {!chargePointId &&
          (admin ? (
            <SiteFilter
              value={site}
              onChange={(v) => {
                setSite(v);
                setPicked('');
                setPage(1);
              }}
            />
          ) : (
            <OperatorSiteFilter
              value={site}
              onChange={(v) => {
                setSite(v);
                setPicked('');
                setPage(1);
              }}
            />
          ))}
        {!chargePointId && (
          <ChargePointFilter
            {...(site ? { siteId: site } : {})}
            label="Trụ sạc"
            scope={scope}
            value={picked}
            onChange={(v) => {
              setPicked(v);
              setPage(1);
            }}
          />
        )}
        <DateRangeFilter
          label="Phát sinh từ – đến"
          value={range}
          onChange={(v) => {
            setRange(v);
            setPage(1);
          }}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setStatus(defaultStatus);
            setSeverity('');
            setSite('');
            setPicked('');
            setRange(NO_RANGE);
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : faults.length === 0 ? (
        <EmptyState>
          {site || range[0] || range[1]
            ? 'Không có sự cố nào khớp bộ lọc.'
            : severity
              ? 'Không có sự cố ở mức độ này.'
              : picked
                ? 'Trụ sạc này không có sự cố ở trạng thái này.'
                : status === 'open'
                  ? chargePointId
                    ? 'Trụ sạc này không có sự cố đang mở.'
                    : 'Không có cảnh báo. Mọi súng đang hoạt động bình thường.'
                  : 'Không có sự cố ở trạng thái này.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={980}
          footer={
            <Pager
              first={first}
              last={last}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">#</Table.Th>
              <Table.Th scope="col">Sự cố</Table.Th>
              <SortTh by={sort} column="serial_number">
                Trụ sạc
              </SortTh>
              <SortTh by={sort} column="severity" first="desc">
                Mức độ
              </SortTh>
              <SortTh by={sort} column="status">
                Trạng thái
              </SortTh>
              <SortTh by={sort} column="raised_at" first="desc">
                Phát sinh
              </SortTh>
              {!admin && <Table.Th scope="col">Thao tác</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {faults.map((f) => (
              <FaultRow key={f.id} fault={f} scope={scope} />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
