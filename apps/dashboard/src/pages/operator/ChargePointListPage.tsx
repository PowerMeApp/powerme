/**
 * Screen 18 — Charge Point List (UC-OPS-02, FE-03). The Operator's charge points from
 * GET /api/operator/v1/charge-points, one row each, with every connector's raw OCPP status (D21),
 * Offline overriding it (D20) and a "possibly out of date" mark when stale (D22, BR-P39). Filters:
 * online / offline and lifecycle; decommissioned is hidden unless chosen. Polled every 5 s.
 * Charge points with a fault come first. "Kích hoạt trụ" opens screen 19; above the list,
 * "Chờ kích hoạt" lists charge points registered at the assigned site, and a charge point
 * that is onboarded but has never connected has "Cấp lại mật khẩu" (the technician enters it).
 *
 * Map (FE-03c, D23): "Danh sách / Bản đồ" switch kept in `?view=map`. The map shows a pin for the assigned
 * site on a Vietmap base map (up to 100 charge points, same filters), with the charge points listed beside it.
 */
import { Button, Card, Loader, Table } from '@mantine/core';
import { IconKey, IconPlus } from '@tabler/icons-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { ChargePointLifecycle, OperatorChargePoint } from '@powerme/shared';
import {
  CHARGE_POINT_MAP_SIZE,
  CHARGE_POINT_PAGE_SIZE,
  errorMessage,
  useOperatorChargePointsQuery,
} from '../../core/api/api';
import { LifecycleDialog } from '../../features/chargePoints/LifecycleDialog';
import { ActivateDialog } from '../../features/chargePoints/ActivateDialog';
import { ConnectorList, isOffline, OnlineCell } from '../../features/chargePoints/ConnectorList';
import { UnassignedList } from '../../features/chargePoints/UnassignedList';
import { ago, LIFECYCLE, OFFLINE_CARD_RISK, useNow } from '../../features/chargePoints/format';
import { groupBySite, TONE_LABEL, TONE_ORDER } from '../../features/chargePoints/mapModel';
import { useDebounced } from '../../core/search/search';
import { vietmapTileKey } from '../../core/config/env';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';
import { onlineBadge } from '../../ui/tones';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['serial_number', 'site_name', 'lifecycle', 'last_message_at'];

const ChargePointMap = lazy(() => import('../../features/chargePoints/ChargePointMap'));
type MapFailure = import('../../features/chargePoints/ChargePointMap').MapFailure;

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
        {(cp.lifecycle === 'in_service' || cp.lifecycle === 'disabled') && (
          <div>
            <Button
              size="compact-sm"
              variant="light"
              color={cp.lifecycle === 'in_service' ? 'red' : undefined}
              mt={6}
              aria-label={`${cp.lifecycle === 'in_service' ? 'Tạm ngừng' : 'Hoạt động lại'} ${cp.display_code ?? cp.serial_number}`}
              onClick={() => onLifecycle(cp, cp.lifecycle === 'in_service' ? 'disable' : 'enable')}
            >
              {cp.lifecycle === 'in_service' ? 'Tạm ngừng' : 'Hoạt động lại'}
            </Button>
          </div>
        )}
        {cp.lifecycle === 'awaiting_connection' && (
          <div>
            <Button
              size="compact-sm"
              variant="light"
              mt={6}
              leftSection={<IconKey size={14} aria-hidden="true" />}
              aria-label={`Cấp lại mật khẩu ${cp.display_code ?? cp.serial_number}`}
              onClick={() => onActivate(cp)}
            >
              Cấp lại mật khẩu
            </Button>
          </div>
        )}
      </Table.Td>
      <Table.Td className="nowrap">
        <OnlineCell cp={cp} now={now} />
      </Table.Td>
      <Table.Td>
        <ConnectorList cp={cp} />
      </Table.Td>
    </Table.Tr>
  );
}

function SitePanel({ items, now }: { items: OperatorChargePoint[]; now: number }) {
  const site = items[0]!.site;
  return (
    <Card
      component="aside"
      className="site-panel"
      id="map-site-panel"
      tabIndex={-1}
      aria-label={`Trạm sạc ${site.site_name}`}
    >
      <div className="site-panel-head">
        <div>
          <h2>
            <Link to={`/operator/stations/${site.id}`}>{site.site_name}</Link>
          </h2>
          <div className="muted small">{site.site_code}</div>
        </div>
      </div>
      <ul className="site-cps">
        {items.map((cp) => {
          const [label, tone] = onlineBadge(isOffline(cp));
          return (
            <li key={cp.id}>
              <div className="site-cp-head">
                <Link className="cell-title" to={`/operator/charge-points/${cp.id}`}>
                  {cp.display_code ?? cp.serial_number}
                </Link>
                <StatusBadge tone={tone} size="sm">
                  {label}
                </StatusBadge>
              </div>
              <div className="muted small">
                {LIFECYCLE[cp.lifecycle]} · {ago(cp.last_message_at, now)}
              </div>
              <ConnectorList cp={cp} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function MapView({
  items,
  total,
  now,
}: {
  items: OperatorChargePoint[];
  total: number;
  now: number;
}) {
  const tileKey = vietmapTileKey();
  const [mapFailed, setMapFailed] = useState<MapFailure | null>(null);
  const { sites, unplaced } = useMemo(() => groupBySite(items), [items]);
  return (
    <>
      {total > items.length && (
        <Notice tone="warn">
          Bản đồ chỉ hiện {items.length} / {total} trụ sạc đầu tiên — thu hẹp bằng ô tìm hoặc bộ
          lọc.
        </Notice>
      )}
      {unplaced > 0 && (
        <p className="muted small" role="status">
          Trạm sạc chưa có tọa độ để hiển thị trên bản đồ.
        </p>
      )}
      <div className="map-layout">
        <Card padding={0} className="map-card">
          {!tileKey ? (
            <p className="map-message" role="status">
              Chưa cấu hình khoá bản đồ Vietmap. Danh sách trụ vẫn xem được bên cạnh.
            </p>
          ) : mapFailed ? (
            <p className="map-message" role="alert">
              {mapFailed === 'webgl'
                ? 'Trình duyệt không bật được WebGL nên không vẽ được bản đồ (thường gặp trên máy ảo). Bật tăng tốc phần cứng hoặc dùng trình duyệt khác; danh sách trụ vẫn xem được bên cạnh.'
                : 'Không tải được bản đồ Vietmap (khoá sai, hết hạn mức hoặc mất mạng).'}
            </p>
          ) : (
            <Suspense fallback={<p className="map-message muted">Đang tải bản đồ…</p>}>
              <ChargePointMap
                tileKey={tileKey}
                sites={sites}
                selectedId={sites[0]?.id ?? null}
                onSelect={() => document.getElementById('map-site-panel')?.focus()}
                onError={setMapFailed}
              />
            </Suspense>
          )}
          <ul className="map-legend" aria-label="Chú giải">
            {TONE_ORDER.filter((t) => t !== 'empty').map((t) => (
              <li key={t}>
                <span className={`map-dot tone-${t}`} aria-hidden="true" /> {TONE_LABEL[t]}
              </li>
            ))}
          </ul>
        </Card>
        <SitePanel items={items} now={now} />
      </div>
    </>
  );
}

const VIEWS = [
  { key: 'list', label: 'Danh sách' },
  { key: 'map', label: 'Bản đồ' },
] as const;

export function ChargePointListPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'map' ? 'map' : 'list';
  const setView = (next: 'list' | 'map') =>
    setParams(
      (p) => {
        if (next === 'map') p.set('view', 'map');
        else p.delete('view');
        return p;
      },
      { replace: true },
    );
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
  const chargePointQ = useDebounced(cpSearch.trim());
  const searching = chargePointQ;
  const now = useNow();
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    {
      ...(view === 'map'
        ? { page: 1, pageSize: CHARGE_POINT_MAP_SIZE }
        : { page, ...(sort.value ? { sort: sort.value } : {}) }),
      ...(chargePointQ ? { chargePointQ } : {}),
      ...(lifecycle ? { lifecycle } : {}),
      ...(online === 'all' ? {} : { online: online === 'online' }),
    },
    { pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total, CHARGE_POINT_PAGE_SIZE);
  if (view === 'list' && data && page > pages) setPage(pages);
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
        <QueueSwitch label="Cách xem" value={view} onChange={setView} items={VIEWS} />
        <SearchInput
          label="Tìm trụ sạc"
          value={cpSearch}
          placeholder="Mã trên trụ hoặc số sê-ri"
          onChange={(v) => {
            setCpSearch(v);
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
      ) : view === 'map' ? (
        <MapView items={items} total={total} now={now} />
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
