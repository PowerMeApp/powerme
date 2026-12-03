/**
 * "Phiên sạc" table (T223): every session the signed-in user may see — the Operator's own site, or
 * the whole platform for the Admin — newest first, paged by the server. Filters: Trạng thái, Hình
 * thức thanh toán, Trụ, Súng, Từ ngày – Đến ngày (Admin also Trạm and a search by session id /
 * driver email), with "Xóa lọc".
 *
 * Filters live in the URL query (`status`, `payment_mode`, `site_id`, `charge_point_id`,
 * `connector_id`, `driver_id`, `from`, `to` as YYYY-MM-DD days, `q`, `page`), so a link from a
 * station / charge point / connector page opens the list already filtered and the back button
 * returns to the same page. `fixed` pins filters when the list is embedded in such a page: they are
 * always sent, their selects are hidden and "Xóa lọc" keeps them.
 */
import { Button, Loader, Table, VisuallyHidden } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { SessionListQuery, SessionRow } from '@powerme/shared';
import {
  errorMessage,
  SESSION_LIST_PAGE_SIZE,
  useAdminNetworkQuery,
  useListAdminSitesQuery,
  useOperatorChargePointsQuery,
  useSessionListQuery,
  type SessionScope,
} from '../../core/api/api';
import { dayRange, when, type DayRange } from '../../core/format/time';
import { useDebounced } from '../../core/search/search';
import { DataTable, EmptyState } from '../../ui/DataTable';
import {
  ClearFiltersButton,
  DateRangeFilter,
  FilterBar,
  SearchInput,
  SelectFilter,
} from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { kwh, PAYMENT, PAYMENT_FILTER, SESSION_STATUS, vnd } from './format';

export interface SessionListFixed {
  site_id?: string;
  charge_point_id?: string;
  connector_id?: string;
}

/** URL keys the list owns (cleared by "Xóa lọc", except the fixed ones). */
const KEYS = [
  'q',
  'status',
  'payment_mode',
  'site_id',
  'charge_point_id',
  'connector_id',
  'driver_id',
  'from',
  'to',
  'page',
] as const;
type Key = (typeof KEYS)[number];

const dash = <span className="muted">—</span>;

/** A URL day: YYYY-MM-DD (an ISO instant is cut to its date). */
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** Base path of the session pages of this area. */
export const sessionsPath = (scope: SessionScope) => `/${scope}/sessions`;

interface CpOption {
  id: string;
  serial_number: string;
  display_code: string | null;
  connectors: { connector_id: string; connector_no: number }[];
}

const cpName = (c: { serial_number: string; display_code?: string | null }) =>
  c.display_code ?? c.serial_number;

function Row({ s, scope }: { s: SessionRow; scope: SessionScope }) {
  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, 'muted'];
  const to = `${sessionsPath(scope)}/${s.id}`;
  return (
    <Table.Tr
      aria-label={`Phiên ${s.id}`}
      data-tone={s.status === 'review' || s.has_conflict ? 'major' : undefined}
    >
      <Table.Td className="nowrap">
        <Link className="cell-title" to={to}>
          #{s.id}
        </Link>
        <div className="muted small">Mã GD {s.transaction_no}</div>
      </Table.Td>
      <Table.Td>
        {s.site_name ?? cpName(s)}
        <div className="muted small">
          {s.site_name ? `${cpName(s)} · ` : ''}Súng {s.connector_no}
        </div>
      </Table.Td>
      <Table.Td>
        {s.driver?.email ?? s.driver?.full_name ?? (s.id_tag ? s.id_tag : dash)}
        {s.driver && s.id_tag && <div className="muted small">{s.id_tag}</div>}
      </Table.Td>
      <Table.Td className="nowrap">
        {when(s.started_at)}
        {s.ended_at && <div className="muted small">đến {when(s.ended_at)}</div>}
      </Table.Td>
      <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
      <Table.Td>{PAYMENT[s.payment_mode] ?? s.payment_mode}</Table.Td>
      <Table.Td>
        <StatusBadge tone={tone} size="sm">
          {label}
        </StatusBadge>
        {s.has_conflict && (
          <div>
            <StatusBadge tone="major" size="sm">
              Xung đột số đo
            </StatusBadge>
          </div>
        )}
        {s.delivered_offline && (
          <div>
            <StatusBadge tone="muted" size="sm">
              Gửi bù offline
            </StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td className="nowrap">
        {s.debit_vnd === null || s.debit_vnd === undefined ? dash : vnd(s.debit_vnd)}
        {!!s.corrected_vnd && <div className="muted small">đã hoàn {vnd(s.corrected_vnd)}</div>}
      </Table.Td>
      <Table.Td>
        <Button component={Link} to={to} size="compact-sm" variant="default">
          Xem
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

export function SessionList({
  scope,
  fixed = {},
}: {
  scope: SessionScope;
  fixed?: SessionListFixed;
}) {
  const admin = scope === 'admin';
  const [params, setParams] = useSearchParams();
  const get = (k: Key) => params.get(k) ?? '';
  const status = get('status');
  const payment = get('payment_mode');
  const site = fixed.site_id ?? (admin ? get('site_id') : '');
  const cp = fixed.charge_point_id ?? get('charge_point_id');
  const connector = fixed.connector_id ?? get('connector_id');
  const driver = admin ? get('driver_id') : '';
  const range: DayRange = [day(params.get('from')), day(params.get('to'))];
  const page = Math.max(1, Math.floor(Number(get('page'))) || 1);
  const [search, setSearch] = useState(get('q'));
  const q = useDebounced(search).trim();

  const showSite = admin && !fixed.site_id && !fixed.charge_point_id && !fixed.connector_id;
  const showCp = !fixed.charge_point_id && !fixed.connector_id;
  const showConnector = !fixed.connector_id;

  /** Writes filters to the URL; any filter change goes back to page 1. */
  const update = (changes: Partial<Record<Key, string | null>>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );

  const query: SessionListQuery = {
    ...(status ? { status: status as SessionListQuery['status'] } : {}),
    ...(payment ? { payment_mode: payment as SessionListQuery['payment_mode'] } : {}),
    ...(admin && site ? { site_id: site } : {}),
    ...(cp ? { charge_point_id: cp } : {}),
    ...(connector ? { connector_id: connector } : {}),
    ...(driver ? { driver_id: driver } : {}),
    ...(admin && q ? { q } : {}),
    ...dayRange(range),
    page,
    page_size: SESSION_LIST_PAGE_SIZE,
  };
  const { data, error, isLoading, isFetching } = useSessionListQuery({ scope, ...query });

  // Options of the Trạm / Trụ / Súng selects.
  const sites = useListAdminSitesQuery(undefined, { skip: !showSite });
  const needCps = showCp || showConnector;
  const opCps = useOperatorChargePointsQuery(
    { page: 1, pageSize: 100 },
    { skip: admin || !needCps },
  );
  const adminCps = useAdminNetworkQuery(
    { page: 1, pageSize: 100, ...(site ? { site_id: site } : {}) },
    { skip: !admin || !needCps },
  );
  const cps: CpOption[] = (admin ? adminCps.data?.items : opCps.data?.items) ?? [];
  const cpOptions: [string, string][] = [
    ['', 'Tất cả'],
    ...cps.map((c) => [c.id, cpName(c)] as [string, string]),
  ];
  if (cp && !cps.some((c) => c.id === cp)) cpOptions.push([cp, `Trụ #${cp}`]);
  const chosenCp = cps.find((c) => c.id === cp);
  const connectorOptions: [string, string][] = [
    ['', 'Tất cả'],
    ...(chosenCp
      ? chosenCp.connectors.map(
          (g) => [g.connector_id, `Súng ${g.connector_no}`] as [string, string],
        )
      : cps.flatMap((c) =>
          c.connectors.map(
            (g) => [g.connector_id, `${cpName(c)} · Súng ${g.connector_no}`] as [string, string],
          ),
        )),
  ];
  if (connector && !connectorOptions.some(([v]) => v === connector))
    connectorOptions.push([connector, `Súng #${connector}`]);
  const siteOptions: [string, string][] = [
    ['', 'Tất cả'],
    ...(sites.data?.items ?? []).map((s) => [s.site_id, s.site_name] as [string, string]),
  ];
  if (site && !siteOptions.some(([v]) => v === site)) siteOptions.push([site, `Trạm #${site}`]);

  const filtered = !!(
    status ||
    payment ||
    (showSite && site) ||
    (showCp && cp) ||
    (showConnector && connector) ||
    driver ||
    range[0] ||
    range[1] ||
    (admin && q)
  );

  const total = data?.total ?? 0;
  const pages = pageCount(total, SESSION_LIST_PAGE_SIZE);
  // Past the last page (rows left meanwhile): go to the last one.
  const pastEnd = !!data && !isFetching && page > pages;
  useEffect(() => {
    if (pastEnd)
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (pages > 1) next.set('page', String(pages));
          else next.delete('page');
          return next;
        },
        { replace: true },
      );
  }, [pastEnd, pages, setParams]);
  const first = (page - 1) * SESSION_LIST_PAGE_SIZE + 1;

  return (
    <>
      <FilterBar>
        {admin && (
          <SearchInput
            label="Tìm phiên"
            value={search}
            placeholder="Mã phiên hoặc email tài xế"
            maxLength={254}
            onChange={(v) => {
              setSearch(v);
              update({ q: v.trim() || null });
            }}
          />
        )}
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...Object.entries(SESSION_STATUS).map(([k, [l]]) => [k, l] as const),
          ]}
          onChange={(v) => update({ status: v })}
        />
        <SelectFilter
          label="Hình thức thanh toán"
          value={payment}
          options={[['', 'Tất cả'], ...PAYMENT_FILTER]}
          onChange={(v) => update({ payment_mode: v })}
        />
        {showSite && (
          <SelectFilter
            label="Trạm"
            value={site}
            options={siteOptions}
            onChange={(v) => update({ site_id: v, charge_point_id: null, connector_id: null })}
          />
        )}
        {showCp && (
          <SelectFilter
            label="Trụ"
            value={cp}
            options={cpOptions}
            onChange={(v) => update({ charge_point_id: v, connector_id: null })}
          />
        )}
        {showConnector && (
          <SelectFilter
            label="Súng"
            value={connector}
            options={connectorOptions}
            onChange={(v) => update({ connector_id: v })}
          />
        )}
        <DateRangeFilter
          label="Từ ngày – đến ngày"
          value={range}
          onChange={([from, to]) => update({ from, to })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setSearch('');
            const cleared: Partial<Record<Key, null>> = {};
            for (const k of KEYS) cleared[k] = null;
            if (fixed.site_id) delete cleared.site_id;
            if (fixed.charge_point_id) delete cleared.charge_point_id;
            if (fixed.connector_id) delete cleared.connector_id;
            update(cleared);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có phiên nào khớp bộ lọc.' : 'Chưa có phiên sạc nào.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Danh sách phiên sạc"
          minWidth={1100}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={(p) => update({ page: p > 1 ? String(p) : null })}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Phiên</Table.Th>
              <Table.Th scope="col">Trạm / trụ · súng</Table.Th>
              <Table.Th scope="col">Tài xế / thẻ</Table.Th>
              <Table.Th scope="col">Thời gian</Table.Th>
              <Table.Th scope="col">Điện năng</Table.Th>
              <Table.Th scope="col">Thanh toán</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Đã trừ</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Thao tác</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((s) => (
              <Row key={s.id} s={s} scope={scope} />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
