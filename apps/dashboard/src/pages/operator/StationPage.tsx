/**
 * Station page (FE-07; detail page outside SRS Table 5, reached from screens 18, 20 and 25):
 * one Charging Station of the signed-in staff's Operator — its charge points with live status
 * (same data and rules as screen 18: GET /api/operator/v1/charge-points?site_id=, polled every
 * 5 s), each linking to its own page (screen 20), and the station's revenue (T108). T173: the
 * station's details come from the Operator's station list (GET /operator/v1/sites), so a station
 * without charge points opens too; one of another Operator is "not found". The only
 * search is in the revenue filters below (Nghĩa 20/11); the charge point list always shows all.
 * T224: the shared tabs; the Operator suspends / resumes its own station and sees its account.
 */
import { Anchor, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type { SiteStatus } from '@powerme/shared';
import { Link, useParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useOperatorChargePointsQuery,
  useOperatorMeQuery,
  useOperatorSitesQuery,
} from '../../core/api/api';
import { usePage } from '../../features/payments/PaymentTabs';
import { StationView } from '../../features/sites/StationView';
import { matchesSearch } from '../../core/search/search';
import { SiteStatusBadge } from '../../features/sites/SiteStatus';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Pager, useClientPage } from '../../ui/Pager';
import { PageHeader } from '../../ui/PageHeader';
import { Notice } from '../../ui/Notice';
import { LIST_POLL_MS } from './ChargePointListPage';

const CRUMBS = [{ label: 'Trạm & trụ' }];

const STATUS_OPTIONS: readonly (readonly ['' | SiteStatus, string])[] = [
  ['', 'Tất cả'],
  ['active', 'Hoạt động'],
  ['suspended', 'Tạm ngừng'],
];

/**
 * T246: "Trạm sạc" of the menu: the list of the stations assigned to the account, each code opening
 * its page — always the list, even with one station (Nghĩa 31/12). Like the other lists: search by
 * code, name or address (marks ignored), a "Trạng thái" filter, "Xóa lọc" and 10 rows a page, all
 * in the browser (the API returns the account's stations whole).
 */
export function AssignedStationsPage() {
  const sites = useOperatorSitesQuery();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | SiteStatus>('');
  const items = sites.data?.items ?? [];
  const rows = items.filter(
    (s) =>
      (!status || s.status === status) && matchesSearch(q, [s.site_code, s.site_name, s.address]),
  );
  const client = useClientPage(rows);
  if (sites.isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (sites.error && !sites.data) return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  const filtered = !!(q.trim() || status);
  return (
    <>
      <Breadcrumbs items={[...CRUMBS, { label: 'Trạm sạc' }]} />
      <PageHeader title="Trạm được giao" subtitle={`${items.length} trạm. Chọn mã trạm để mở.`} />
      <FilterBar>
        <SearchInput
          label="Tìm trạm"
          value={q}
          maxLength={48}
          placeholder="Mã trạm, tên hoặc địa chỉ"
          onChange={(v) => {
            setQ(v);
            client.reset();
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(v) => {
            setStatus(v);
            client.reset();
          }}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setQ('');
            setStatus('');
            client.reset();
          }}
        />
      </FilterBar>
      {rows.length === 0 ? (
        <EmptyState>Không có trạm nào khớp ô tìm kiếm và bộ lọc.</EmptyState>
      ) : (
        <DataTable label="Trạm được giao" minWidth={640} footer={<Pager {...client.pagerProps} />}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã trạm</Table.Th>
              <Table.Th scope="col">Tên trạm</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Địa chỉ</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {client.pageRows.map((s) => (
              <Table.Tr key={s.id} aria-label={`Trạm ${s.site_code}`}>
                <Table.Td className="nowrap">
                  <Link className="cell-title" to={`/operator/stations/${s.id}`}>
                    {s.site_code}
                  </Link>
                </Table.Td>
                <Table.Td>{s.site_name}</Table.Td>
                <Table.Td>
                  <SiteStatusBadge status={s.status} />
                </Table.Td>
                <Table.Td>{s.address ?? <span className="muted">—</span>}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

export function StationPage() {
  const { id = '' } = useParams();
  const { data: me } = useOperatorMeQuery();
  // T173: the station comes from the Operator's station list, so one without charge points opens too.
  const sites = useOperatorSitesQuery();
  const site = sites.data?.items.find((s) => s.id === id);
  // T246: any assigned station opens directly (`site_id` on its queries; no current station).
  const ownSite = Boolean(site);
  const [page, setPage] = usePage({ id });
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    { page, siteId: id },
    { skip: !ownSite, pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );

  if (isLoading || sites.isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{errorMessage(error)}</Notice>;
  if (sites.error && !sites.data) return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  if (!site || !ownSite)
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy trạm sạc này trong phạm vi tài khoản của bạn.
        </Notice>
        <Anchor component={Link} to="/operator/stations">
          Về trạm được giao
        </Anchor>
      </>
    );

  return (
    <StationView
      scope="operator"
      siteId={id}
      site={site}
      chargePoints={data}
      onPage={setPage}
      crumbs={CRUMBS}
      chargePointHref={(cpId) => `/operator/charge-points/${cpId}`}
      pricingHref={`/operator/tariffs?site=${id}`}
      infoRows={[
        [
          'Tài khoản nhân viên vận hành',
          me ? `${me.email} · ${me.full_name}` : <span className="muted">—</span>,
        ],
      ]}
      emptyText="Trạm chưa có trụ sạc nào. Trụ hiện ở đây sau khi được kích hoạt."
    />
  );
}
