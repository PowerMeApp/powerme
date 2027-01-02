/**
 * Screen 18 — Charge Point List (UC-OPS-02, FE-03). The Operator's charge points from
 * GET /api/operator/v1/charge-points, one row each, with every connector's raw OCPP status (D21),
 * Offline overriding it (D20) and a "possibly out of date" mark when stale (D22, BR-P39). Filters:
 * online / offline and lifecycle; decommissioned is hidden unless chosen. Polled every 5 s.
 * Charge points with a fault come first. "Kích hoạt trụ" opens screen 19; above the list,
 * "Chờ kích hoạt" lists charge points registered at the assigned site, and a charge point
 * that is onboarded but has never connected has "Cấp lại mật khẩu" (the technician enters it).
 * Those row actions ("Tạm ngừng" / "Hoạt động lại", "Cấp lại mật khẩu") sit in the "Thao tác"
 * column on the far right. The "Bản đồ" view (FE-03c) was removed: the station page has the map.
 */
import { Button, Loader, Table } from '@mantine/core';
import { IconKey, IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ChargePointLifecycle, OperatorChargePoint } from '@powerme/shared';
import {
  CHARGE_POINT_PAGE_SIZE,
  errorMessage,
  useOperatorChargePointsQuery,
} from '../../core/api/api';
import { LifecycleDialog } from '../../features/chargePoints/LifecycleDialog';
import { ActivateDialog } from '../../features/chargePoints/ActivateDialog';
import { ConnectorList, isOffline, OnlineCell } from '../../features/chargePoints/ConnectorList';
import { UnassignedList } from '../../features/chargePoints/UnassignedList';
import { LIFECYCLE, OFFLINE_CARD_RISK, useNow } from '../../features/chargePoints/format';
import { useDebounced } from '../../core/search/search';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { OperatorSiteFilter } from '../../features/filters/RemoteFilters';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['serial_number', 'site_name', 'lifecycle', 'last_message_at'];

export const LIST_POLL_MS = 2000;

export const ONLINE_FILTERS = [
  ['all', 'Tất cả'],
  ['online', 'Đang kết nối'],
  ['offline', 'Mất kết nối'],
] as const;
export type OnlineFilter = (typeof ONLINE_FILTERS)[number][0];

/** Lifecycle filter: decommissioned is hidden unless chosen (D24). */
export const LIFECYCLE_FILTERS: readonly (readonly [ChargePointLifecycle | '', string])[] = [
  ['', 'Tất cả (trừ đã gỡ)'],
  ...(Object.keys(LIFECYCLE) as ChargePointLifecycle[]).map((l) => [l, LIFECYCLE[l]] as const),
];

function Row({
  cp,
  now,
  onActivate,
  onLifecycle,
}: {
  cp: OperatorChargePoint;
  now: number;
  onActivate: (cp: OperatorChargePoint) => void;
  onLifecycle: (cp: OperatorChargePoint, action: 'disable' | 'enable') => void;
}) {
  const offline = isOffline(cp);
  return (
    <Table.Tr
      aria-label={`Trụ sạc ${cp.display_code ?? cp.serial_number}`}
      data-tone={offline ? 'muted' : undefined}
    >
      <Table.Td>
        <Link className="cell-title" to={`/operator/charge-points/${cp.id}`}>
          {cp.display_code ?? cp.serial_number}
        </Link>
        <div className="muted small">
          {cp.serial_number}
          {cp.model ? ` · ${cp.model}` : ''}
        </div>
        {cp.offline_card_risk && (
          <div>
            <StatusBadge
              tone="major"
              size="sm"
              title={`Rủi ro thẻ khi mất kết nối: ${OFFLINE_CARD_RISK[cp.offline_card_risk_reason ?? 'not_checked']}`}
            >
              Rủi ro thẻ khi mất kết nối
            </StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td>
        <Link to={`/operator/stations/${cp.site.id}`}>{cp.site.site_name}</Link>
        <div className="muted small">{cp.site.site_code}</div>
      </Table.Td>
      <Table.Td>
        <StatusBadge>{LIFECYCLE[cp.lifecycle]}</StatusBadge>
      </Table.Td>
      <Table.Td className="nowrap">
        <OnlineCell cp={cp} now={now} />
      </Table.Td>
      <Table.Td>
        <ConnectorList cp={cp} />
      </Table.Td>
      <Table.Td className="nowrap">
        {(cp.lifecycle === 'in_service' || cp.lifecycle === 'disabled') && (
          <Button
            size="compact-sm"
            variant="light"
            color={cp.lifecycle === 'in_service' ? 'red' : undefined}
            aria-label={`${cp.lifecycle === 'in_service' ? 'Tạm ngừng' : 'Hoạt động lại'} ${cp.display_code ?? cp.serial_number}`}
            onClick={() => onLifecycle(cp, cp.lifecycle === 'in_service' ? 'disable' : 'enable')}
          >
            {cp.lifecycle === 'in_service' ? 'Tạm ngừng' : 'Hoạt động lại'}
          </Button>
        )}
        {cp.lifecycle === 'awaiting_connection' && (
          <Button
            size="compact-sm"
            variant="light"
            leftSection={<IconKey size={14} aria-hidden="true" />}
            aria-label={`Cấp lại mật khẩu ${cp.display_code ?? cp.serial_number}`}
            onClick={() => onActivate(cp)}
          >
            Cấp lại mật khẩu
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

export function ChargePointListPage() {
  const [online, setOnline] = useState<OnlineFilter>('all');
  const [lifecycle, setLifecycle] = useState<ChargePointLifecycle | ''>('');
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const [activating, setActivating] = useState<OperatorChargePoint | null>(null);
  const [lifecycleAction, setLifecycleAction] = useState<{
    cp: OperatorChargePoint;
    action: 'disable' | 'enable';
  } | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [cpSearch, setCpSearch] = useState('');
  // T246: every assigned station, or one picked here.
  const [site, setSite] = useState('');
  const chargePointQ = useDebounced(cpSearch.trim());
  const searching = chargePointQ;
  const now = useNow();
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    {
      page,
      ...(sort.value ? { sort: sort.value } : {}),
      ...(chargePointQ ? { chargePointQ } : {}),
      ...(site ? { siteId: site } : {}),
      ...(lifecycle ? { lifecycle } : {}),
      ...(online === 'all' ? {} : { online: online === 'online' }),
    },
    { pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total, CHARGE_POINT_PAGE_SIZE);
  if (data && page > pages) setPage(pages);
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? CHARGE_POINT_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trụ sạc' }]}
        title="Trụ sạc"
        actions={
          <Button
            component={Link}
            to="/operator/charge-points/onboard"
            leftSection={<IconPlus size={16} aria-hidden="true" />}
          >
            Kích hoạt trụ
          </Button>
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <UnassignedList />
      <FilterBar>
        <SearchInput
          label="Tìm trụ sạc"
          value={cpSearch}
          placeholder="Mã trên trụ hoặc số sê-ri"
          onChange={(v) => {
            setCpSearch(v);
            setPage(1);
          }}
        />
        <OperatorSiteFilter
          value={site}
          onChange={(v) => {
            setSite(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Kết nối"
          value={online}
          options={ONLINE_FILTERS}
          onChange={(v) => {
            setOnline(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Vòng đời"
          value={lifecycle}
          options={LIFECYCLE_FILTERS}
          onChange={(v) => {
            setLifecycle(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : items.length === 0 ? (
        <EmptyState>
          {searching
            ? 'Không có trụ sạc nào khớp ô tìm kiếm và bộ lọc.'
            : 'Không có trụ sạc nào khớp bộ lọc.'}
        </EmptyState>
      ) : (
        <DataTable
          footer={
            <Pager
              first={first}
              last={first + items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="serial_number">
                Trụ sạc
              </SortTh>
              <SortTh by={sort} column="site_name">
                Trạm sạc
              </SortTh>
              <SortTh by={sort} column="lifecycle">
                Vòng đời
              </SortTh>
              <SortTh by={sort} column="last_message_at" first="desc">
                Kết nối
              </SortTh>
              <Table.Th scope="col">Súng</Table.Th>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((cp) => (
              <Row
                key={cp.id}
                cp={cp}
                now={now}
                onActivate={setActivating}
                onLifecycle={(cp, action) => {
                  setNote(null);
                  setLifecycleAction({ cp, action });
                }}
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {lifecycleAction && (
        <LifecycleDialog
          chargePointId={lifecycleAction.cp.id}
          label={lifecycleAction.cp.display_code ?? lifecycleAction.cp.serial_number}
          action={lifecycleAction.action}
          offline={isOffline(lifecycleAction.cp)}
          onClose={() => setLifecycleAction(null)}
          onDone={setNote}
        />
      )}
      {activating && (
        <ActivateDialog
          chargePointId={activating.id}
          label={activating.display_code ?? activating.serial_number}
          onClose={() => setActivating(null)}
        />
      )}
    </>
  );
}
