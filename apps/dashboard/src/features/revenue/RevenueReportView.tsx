/**
 * Revenue report (FE-07) shared by screen 25 Station Revenue (Operator, UC-OPS-09), the revenue
 * part of screen 35 Transactions & Revenue (Admin, UC-ADM-10) and the station page, on T108's
 * GET /api/{operator|admin}/v1/revenue (Khang). BR-P46: revenue only counts `csms_billed`
 * sessions that are `reconciled`; unattributed sessions are a separate line without money; sessions
 * not yet reconciled (`pending_reconciliation`) or reconciled but not debited (`unsettled`) are
 * shown as notes, outside revenue. Rows only hold groups with sessions; by day the CSMS also sends
 * the empty days.
 *
 * Layout (Nghĩa 20/11): filter card on top → totals → table, searched, sorted and
 * paged by the CSMS, with the period total on every page. Names link to their own pages: trụ sạc →
 * charge point page, trạm sạc → station page. Export: T108's revenue.csv with
 * the same query (SRS UC-ADM-10). Period and grouping live in the URL (?from=&to=&group_by=).
 */
import { Button, Card, Group, Loader, NativeSelect, Table, TextInput } from '@mantine/core';
import { IconDownload, IconSearch } from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type {
  RevenueGroupBy,
  RevenueQuery,
  RevenueReport,
  RevenueRow,
  RevenueView,
} from '@powerme/shared';
import {
  errorMessage,
  useRevenueCsvMutation,
  useRevenueQuery,
  useOperatorSitesQuery,
  type RevenueScope,
} from '../../core/api/api';
import { MAX_SEARCH, useDebounced } from '../../core/search/search';
import { OperatorSiteFilter } from '../filters/RemoteFilters';
import {
  defaultPeriod,
  formatCount,
  formatKwh,
  formatVnd,
  GROUP_LABEL,
  periodDays,
  rowLabel,
} from './revenueModel';
import { saveCsv } from './saveCsv';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Pager } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';
import { serverPage } from '../payments/format';
import { usePage } from '../payments/PaymentTabs';
import { Figure, StatCard } from '../../ui/StatCard';

export const REVENUE_PAGE_SIZE = 20;

/** Columns the API can sort by. */
const SORT_COLUMNS = [
  'csms_billed_session_count',
  'csms_billed_energy_wh',
  'csms_billed_revenue_vnd',
  'unattributed_session_count',
  'unattributed_energy_wh',
];

/** One search box of the filter card: its URL parameter and the API parameter it fills. */
interface SearchField {
  param: 'cp_search' | 'site_search' | 'search';
  label: string;
  hint: string;
  api: 'q' | 'site_q';
}
const CP_SEARCH: SearchField = {
  param: 'cp_search',
  label: 'Tìm trụ sạc',
  hint: 'Số seri hoặc ID trụ',
  api: 'q',
};
const SITE_SEARCH: SearchField = {
  param: 'site_search',
  label: 'Tìm trạm sạc',
  hint: 'Tên hoặc ID trạm',
  api: 'site_q',
};
/**
 * Site search is useful only when the report can include more than one site.
 */
function searchFields(groupBy: RevenueGroupBy, singleSite: boolean): SearchField[] {
  switch (groupBy) {
    case 'charge_point':
      return singleSite ? [CP_SEARCH] : [CP_SEARCH, SITE_SEARCH];
    case 'site':
      return singleSite ? [] : [{ ...SITE_SEARCH, api: 'q' }];
    case 'operator':
      return [
        {
          param: 'search',
          label: 'Tìm đơn vị vận hành',
          hint: 'Tên hoặc ID đơn vị vận hành',
          api: 'q',
        },
      ];
    case 'day':
      return [
        {
          param: 'search',
          label: 'Tìm ngày',
          hint: 'Ví dụ 05/11',
          api: 'q',
        },
      ];
  }
}

const GROUPS: Record<RevenueScope, readonly RevenueGroupBy[]> = {
  operator: ['charge_point', 'site', 'day'],
  admin: ['operator', 'site', 'charge_point', 'day'],
};

function Totals({ report }: { report: RevenueReport }) {
  const t = report.totals;
  return (
    <div className="tiles revenue-tiles">
      <StatCard label="Doanh thu">
        <Figure value={formatVnd(t.csms_billed_revenue_vnd)} />
        <p className="muted small">Từ các phiên đã đối soát và đã trừ tiền</p>
      </StatCard>
      <StatCard label="Phiên tính tiền">
        <Figure value={formatCount(t.csms_billed_session_count)} />
        <p className="muted small">{formatKwh(t.csms_billed_energy_wh)}</p>
      </StatCard>
      <StatCard label="Phiên không định danh">
        <Figure value={formatCount(t.unattributed_session_count)} />
        <p className="muted small">{formatKwh(t.unattributed_energy_wh)} · không tính tiền</p>
      </StatCard>
    </div>
  );
}

/** Name cell: a link to the item's own page when there is one. */
function NameCell({
  row,
  groupBy,
  scope,
}: {
  row: RevenueRow;
  groupBy: RevenueGroupBy;
  scope: RevenueScope;
}) {
  const label = rowLabel(row, groupBy);
  const sites = scope === 'operator' ? '/operator/stations' : '/admin/sites';
  const station =
    row.site_id && row.site_name ? (
      <Link to={`${sites}/${row.site_id}`}>{row.site_name}</Link>
    ) : null;
  return (
    <Table.Td>
      {groupBy === 'charge_point' && row.charge_point_id ? (
        <Link className="cell-title" to={`/${scope}/charge-points/${row.charge_point_id}`}>
          {label}
        </Link>
      ) : groupBy === 'site' && row.site_id ? (
        <Link className="cell-title" to={`${sites}/${row.site_id}`}>
          {label}
        </Link>
      ) : (
        <span className="cell-title">{label}</span>
      )}
      {groupBy === 'charge_point' && station && <div className="muted small">{station}</div>}
      {scope === 'admin' && groupBy !== 'operator' && row.operator_name && (
        <div className="muted small">{row.operator_name}</div>
      )}
    </Table.Td>
  );
}

export function RevenueReportView({
  scope,
  siteId,
}: {
  scope: RevenueScope;
  /** Station page (operator, and admin since T173): this station only; no station / Operator grouping. */
  siteId?: string;
}) {
  // One station: grouping by station, or (admin, one operating company) by Operator, says nothing.
  const groups = siteId
    ? GROUPS[scope].filter((g) => g !== 'site' && g !== 'operator')
    : GROUPS[scope];
  const [params, setParams] = useSearchParams();
  const period = defaultPeriod();
  const from = params.get('from') ?? period.from;
  const to = params.get('to') ?? period.to;
  const groupParam = params.get('group_by') as RevenueGroupBy | null;
  const groupBy = groupParam && groups.includes(groupParam) ? groupParam : groups[0]!;
  const valid = periodDays(from, to) !== null;
  // T246: an Operator's report spans its assigned stations; `site` (URL) narrows it to one.
  const pickedSite = scope === 'operator' && !siteId ? (params.get('site') ?? '') : '';
  const oneSite = siteId ?? (pickedSite || undefined);
  const ownSites = useOperatorSitesQuery(undefined, { skip: scope !== 'operator' });
  const fields = searchFields(
    groupBy,
    Boolean(oneSite) || (scope === 'operator' && (ownSites.data?.items.length ?? 0) < 2),
  );
  const searching = fields.some((f) => (params.get(f.param) ?? '').trim());
  const query: RevenueQuery = {
    from,
    to,
    group_by: groupBy,
    ...(oneSite ? { site_id: oneSite } : {}),
  };
  // Typed text settles before it is sent. Kept by URL parameter: another grouping never sends the
  // text of the previous one under its own API parameter.
  const typed = JSON.stringify(
    Object.fromEntries(
      fields.flatMap((f) => {
        const v = (params.get(f.param) ?? '').trim();
        return v ? [[f.param, v]] : [];
      }),
    ),
  );
  const settled = JSON.parse(useDebounced(typed)) as Partial<Record<SearchField['param'], string>>;
  const text: Pick<RevenueView, 'q' | 'site_q'> = Object.fromEntries(
    fields.flatMap((f) => (settled[f.param] ? [[f.api, settled[f.param]]] : [])),
  );
  const sort = useSort(SORT_COLUMNS, undefined, 'rev_');
  const [page, setPage] = usePage({ ...query, text, sort: sort.value });
  const { data, error, isFetching } = useRevenueQuery(
    {
      scope,
      ...query,
      view: {
        page,
        page_size: REVENUE_PAGE_SIZE,
        ...text,
        ...(sort.value as Pick<RevenueView, 'sort' | 'order'> | undefined),
      },
    },
    { skip: !valid },
  );
  const report = valid ? data : undefined;
  const [csv, csvState] = useRevenueCsvMutation();
  const [exportError, setExportError] = useState<string | null>(null);

  const update = (changes: Record<string, string>) => {
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(changes)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );
  };

  async function download() {
    setExportError(null);
    const r = await csv({ scope, ...query });
    if ('error' in r) return setExportError(errorMessage(r.error));
    saveCsv(r.data, `doanh-thu_${from}_${to}_${groupBy}${siteId ? `-tram-${siteId}` : ''}.csv`);
  }

  // Rows of the report actually shown (a stale response for other parameters is not shown).
  const current = report && report.group_by === groupBy ? report : undefined;
  const rows: RevenueRow[] = current?.rows ?? [];
  const total = current?.total ?? rows.length;
  const allTotal = current?.all_total ?? total;
  const pager = serverPage({
    items: rows,
    total,
    page: current?.page ?? 1,
    page_size: current?.page_size ?? REVENUE_PAGE_SIZE,
  });

  return (
    <>
      <Card component="section" className="revenue-filters" aria-label="Bộ lọc" padding="md">
        <Group gap="sm" align="flex-end" wrap="wrap" className="filters">
          <TextInput
            label="Từ ngày"
            type="date"
            value={from}
            max={to}
            onChange={(e) => update({ from: e.currentTarget.value })}
          />
          <TextInput
            label="Đến ngày"
            type="date"
            value={to}
            min={from}
            onChange={(e) => update({ to: e.currentTarget.value })}
          />
          {scope === 'operator' && !siteId && (
            <OperatorSiteFilter value={pickedSite} onChange={(v) => update({ site: v })} />
          )}
          <NativeSelect
            className="select-field"
            label="Nhóm theo"
            value={groupBy}
            onChange={(e) => update({ group_by: e.currentTarget.value })}
            data={groups.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
          />
          {fields.map((f) => (
            <TextInput
              key={f.param}
              className="search-field"
              label={f.label}
              type="search"
              value={params.get(f.param) ?? ''}
              maxLength={MAX_SEARCH}
              placeholder={f.hint}
              leftSection={<IconSearch size={16} aria-hidden="true" />}
              onChange={(e) => update({ [f.param]: e.currentTarget.value })}
            />
          ))}
          <Button
            type="button"
            variant="default"
            className="revenue-export"
            leftSection={<IconDownload size={16} aria-hidden="true" />}
            disabled={!current || csvState.isLoading}
            onClick={() => void download()}
          >
            {csvState.isLoading ? 'Đang tải tệp…' : 'Tải tệp bảng tính (CSV)'}
          </Button>
        </Group>
      </Card>
      {exportError && <Notice tone="error">{exportError}</Notice>}
      {!valid ? (
        <Notice tone="error">
          Kỳ báo cáo không hợp lệ: ngày đầu phải trước ngày cuối và dài tối đa 366 ngày.
        </Notice>
      ) : !current && isFetching ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !current ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : current ? (
        <>
          <Totals report={current} />
          {total === 0 ? (
            <EmptyState>
              {allTotal > 0 && searching
                ? 'Không có dòng nào khớp ô tìm kiếm.'
                : 'Không có phiên nào trong kỳ.'}
            </EmptyState>
          ) : (
            <DataTable
              className="revenue-card"
              minWidth={860}
              footer={
                <Pager
                  {...pager}
                  onPage={setPage}
                  note={total < allTotal ? `(lọc từ ${allTotal})` : undefined}
                />
              }
            >
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">{GROUP_LABEL[groupBy]}</Table.Th>
                  <SortTh
                    by={sort}
                    column="csms_billed_session_count"
                    first="desc"
                    className="revenue-num"
                  >
                    Phiên tính tiền
                  </SortTh>
                  <SortTh
                    by={sort}
                    column="csms_billed_energy_wh"
                    first="desc"
                    className="revenue-num"
                  >
                    Năng lượng
                  </SortTh>
                  <SortTh
                    by={sort}
                    column="csms_billed_revenue_vnd"
                    first="desc"
                    className="revenue-num"
                  >
                    Doanh thu
                  </SortTh>
                  <SortTh
                    by={sort}
                    column="unattributed_session_count"
                    first="desc"
                    className="revenue-num"
                  >
                    Phiên không định danh
                  </SortTh>
                  <SortTh
                    by={sort}
                    column="unattributed_energy_wh"
                    first="desc"
                    className="revenue-num"
                  >
                    Năng lượng không định danh
                  </SortTh>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => {
                  const empty =
                    r.csms_billed_session_count === 0 && r.unattributed_session_count === 0;
                  return (
                    <Table.Tr
                      key={r.key}
                      aria-label={rowLabel(r, groupBy)}
                      className={empty ? 'muted' : undefined}
                    >
                      <NameCell row={r} groupBy={groupBy} scope={scope} />
                      <Table.Td className="revenue-num">
                        {formatCount(r.csms_billed_session_count)}
                      </Table.Td>
                      <Table.Td className="revenue-num">
                        {formatKwh(r.csms_billed_energy_wh)}
                      </Table.Td>
                      <Table.Td className="revenue-num">
                        {formatVnd(r.csms_billed_revenue_vnd)}
                      </Table.Td>
                      <Table.Td className="revenue-num">
                        {formatCount(r.unattributed_session_count)}
                      </Table.Td>
                      <Table.Td className="revenue-num">
                        {formatKwh(r.unattributed_energy_wh)}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
              <Table.Tfoot>
                <Table.Tr aria-label="Tổng">
                  <Table.Th scope="row">Tổng cả kỳ</Table.Th>
                  <Table.Td className="revenue-num">
                    {formatCount(current.totals.csms_billed_session_count)}
                  </Table.Td>
                  <Table.Td className="revenue-num">
                    {formatKwh(current.totals.csms_billed_energy_wh)}
                  </Table.Td>
                  <Table.Td className="revenue-num">
                    {formatVnd(current.totals.csms_billed_revenue_vnd)}
                  </Table.Td>
                  <Table.Td className="revenue-num">
                    {formatCount(current.totals.unattributed_session_count)}
                  </Table.Td>
                  <Table.Td className="revenue-num">
                    {formatKwh(current.totals.unattributed_energy_wh)}
                  </Table.Td>
                </Table.Tr>
              </Table.Tfoot>
            </DataTable>
          )}
        </>
      ) : null}
    </>
  );
}
