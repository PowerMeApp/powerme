/**
 * "Trạm sạc" (admin, QA-25; under "Trạm & trụ" in the navigation): every station with its charge
 * point counts by model. PowerMe runs one operating company, so stations belong to it and the
 * screen has no Operator filter. "Tạo trạm" opens its own page (/admin/sites/new,
 * AdminSiteCreatePage); "Thêm trụ" adds charge points by catalog model (registered, activated by
 * the Operator). T224: search by code, name or address (marks ignored), filters
 * "Trạng thái" and "Tài khoản Operator", "Xóa lọc", and paging (10 a page) all run on the CSMS
 * (GET /api/admin/v1/sites?q=&status=&has_operator=&page=&page_size=).
 * "Sửa" (T207) edits name, address and coordinates; the site code stays.
 * T210: column "Tài khoản Operator" (the site's one account, joined by site_id in the browser).
 */
import { Button, Group, Loader, Table, VisuallyHidden } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AdminSite, ProvisionSiteResult, SiteStatus } from '@powerme/shared';
import { ADMIN_SITE_PAGE_SIZE, useListAdminSitesQuery } from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { modelsSummary, siteError } from '../../features/sites/format';
import {
  AddChargePointsDialog,
  EditSiteDialog,
  ProvisionResultDialog,
} from '../../features/sites/SiteDialogs';
import { SiteAccountCell } from '../../features/sites/OperatorAccount';
import { SiteStatusControl } from '../../features/sites/SiteStatus';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['site_code', 'site_name', 'status', 'charge_points'];

const dash = <span className="muted">—</span>;

const STATUS_OPTIONS: readonly (readonly ['' | SiteStatus, string])[] = [
  ['', 'Tất cả'],
  ['active', 'Hoạt động'],
  ['suspended', 'Tạm ngừng'],
];
const OPERATOR_OPTIONS: readonly (readonly ['' | 'true' | 'false', string])[] = [
  ['', 'Tất cả'],
  ['true', 'Đã có Operator'],
  ['false', 'Chưa có Operator'],
];

function SiteRow({
  site,
  onAdd,
  onEdit,
}: {
  site: AdminSite;
  onAdd: () => void;
  onEdit: () => void;
}) {
  return (
    <Table.Tr aria-label={`Trạm ${site.site_code}`}>
      <Table.Td className="nowrap">
        <Link className="cell-title" to={`/admin/sites/${site.site_id}`}>
          {site.site_code}
        </Link>
      </Table.Td>
      <Table.Td>{site.site_name}</Table.Td>
      <Table.Td>
        <SiteStatusControl
          scope="admin"
          siteId={site.site_id}
          siteName={site.site_name}
          status={site.status}
        />
      </Table.Td>
      <Table.Td>{site.address ?? dash}</Table.Td>
      <Table.Td>
        <SiteAccountCell siteId={site.site_id} />
      </Table.Td>
      <Table.Td className="nowrap">
        <span title="Đang hoạt động / chờ kết nối / tổng">
          {site.in_service} / {site.awaiting_connection} / {site.charge_points}
        </span>
      </Table.Td>
      <Table.Td>{site.models.length ? modelsSummary(site.models) : dash}</Table.Td>
      <Table.Td>
        <Group gap="xs" wrap="nowrap">
          <Button size="compact-sm" variant="default" onClick={onEdit}>
            Sửa
          </Button>
          <Button size="compact-sm" variant="default" onClick={onAdd}>
            Thêm trụ
          </Button>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

type Dialog = { kind: 'add'; site: AdminSite } | { kind: 'edit'; site: AdminSite } | null;

export function AdminSitesPage() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const [status, setStatus] = useState<'' | SiteStatus>('');
  const [hasOperator, setHasOperator] = useState<'' | 'true' | 'false'>('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [result, setResult] = useState<ProvisionSiteResult | null>(null);
  const { data, error, isLoading } = useListAdminSitesQuery({
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(hasOperator ? { has_operator: hasOperator === 'true' } : {}),
    page,
    page_size: ADMIN_SITE_PAGE_SIZE,
    ...(sort.value ? { sort: sort.value } : {}),
  });
  const filtered = !!(q || status || hasOperator);
  const pages = pageCount(data?.total ?? 0, ADMIN_SITE_PAGE_SIZE);
  // Rows left the last page (a filter elsewhere, a change): go back to the last one.
  if (data && data.total > 0 && page > pages) setPage(pages);
  const first = (page - 1) * ADMIN_SITE_PAGE_SIZE;
  const rows = data?.items ?? [];
  const done = (r: ProvisionSiteResult) => {
    setDialog(null);
    setResult(r);
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Trạm sạc' }]}
        title="Trạm sạc"
        subtitle="Dựng trạm và thêm trụ theo model trong danh mục"
        actions={
          <Button
            component={Link}
            to="/admin/sites/new"
            leftSection={<IconPlus size={16} aria-hidden="true" />}
          >
            Tạo trạm
          </Button>
        }
      />
      <FilterBar>
        <SearchInput
          label="Tìm trạm"
          value={search}
          maxLength={48}
          placeholder="Mã trạm, tên hoặc địa chỉ"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Tài khoản Operator"
          value={hasOperator}
          options={OPERATOR_OPTIONS}
          onChange={(v) => {
            setHasOperator(v);
            setPage(1);
          }}
        />
        <ClearFiltersButton
          active={filtered || !!search}
          onClear={() => {
            setSearch('');
            setStatus('');
            setHasOperator('');
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{siteError(error)}</Notice>
      ) : !data || rows.length === 0 ? (
        <EmptyState>{filtered ? 'Không có trạm nào khớp bộ lọc.' : 'Chưa có trạm nào.'}</EmptyState>
      ) : (
        <DataTable
          minWidth={1200}
          footer={
            <Pager
              first={first + 1}
              last={first + rows.length}
              total={data.total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="site_code">
                Mã trạm
              </SortTh>
              <SortTh by={sort} column="site_name">
                Tên trạm
              </SortTh>
              <SortTh by={sort} column="status">
                Trạng thái
              </SortTh>
              <Table.Th scope="col">Địa chỉ</Table.Th>
              <Table.Th scope="col">Tài khoản Operator</Table.Th>
              <SortTh by={sort} column="charge_points" first="desc">
                Số trụ (hoạt động / chờ kết nối / tổng)
              </SortTh>
              <Table.Th scope="col">Model</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Thao tác</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <SiteRow
                key={s.site_id}
                site={s}
                onAdd={() => setDialog({ kind: 'add', site: s })}
                onEdit={() => setDialog({ kind: 'edit', site: s })}
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {dialog?.kind === 'add' && (
        <AddChargePointsDialog site={dialog.site} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === 'edit' && (
        <EditSiteDialog
          site={dialog.site}
          onDone={() => setDialog(null)}
          onCancel={() => setDialog(null)}
        />
      )}
      {result && <ProvisionResultDialog result={result} onClose={() => setResult(null)} />}
    </>
  );
}
