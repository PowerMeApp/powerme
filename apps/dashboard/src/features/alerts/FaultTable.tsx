/**
 * The fault table of screen 21, also the fault history of screen 20 (FE-05, filtered by charge
 * point). One table in the server's order (open → severity → newest, D39), filtered by status and
 * (on screen 21) by charge point, paged on the server (FAULT_PAGE_SIZE rows). Polling (D5): 3 s, 1 s while a fault on the page is
 * resetting so t5 / t6 show quickly. Realtime push is a known gap (W2).
 * T226: `scope="admin"` is the Admin charge point page: same list over every Operator, read only
 * (no actions column).
 */
import { Loader, Table } from '@mantine/core';
import { useMemo, useState } from 'react';
import type { FaultListStatus, FaultSeverity } from '@powerme/shared';
import {
  CHARGE_POINT_MAP_SIZE,
  type DetailScope,
  errorMessage,
  FAULT_PAGE_SIZE,
  useOperatorChargePointsQuery,
  useOperatorFaultsQuery,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { FaultRow } from './FaultRow';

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
  const [page, setPage] = useState(1);
  const [fast, setFast] = useState(false);
  // Screen 21 only: the charge points to filter by (up to the contract maximum, one request).
  const cps = useOperatorChargePointsQuery(
    { page: 1, pageSize: CHARGE_POINT_MAP_SIZE },
    { skip: !!chargePointId || admin },
  );
  const cpOptions = useMemo(
    () =>
      [
        ['', 'Tất cả'] as const,
        ...(cps.data?.items ?? []).map(
          (cp) => [cp.id, cp.display_code ?? cp.serial_number] as const,
        ),
      ] as readonly (readonly [string, string])[],
    [cps.data],
  );
  const cpFilter = chargePointId ?? picked;
  const { data, error, isLoading } = useOperatorFaultsQuery(
    {
      status,
      page,
      ...(cpFilter ? { chargePointId: cpFilter } : {}),
      ...(severity ? { severity } : {}),
      ...(admin ? { scope } : {}),
    },
    { pollingInterval: fast ? FAST_POLL_MS : POLL_MS, skipPollingIfUnfocused: true },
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
        {!chargePointId && (
          <SelectFilter
            label="Trụ sạc"
            value={picked}
            options={cpOptions}
            onChange={(v) => {
              setPicked(v);
              setPage(1);
            }}
          />
        )}
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : faults.length === 0 ? (
        <EmptyState>
          {severity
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
              <Table.Th scope="col">Trụ sạc</Table.Th>
              <Table.Th scope="col">Mức độ</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Phát sinh</Table.Th>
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
