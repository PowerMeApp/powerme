/**
 * "Trạm sạc" (admin, QA-25; under "Trạm & trụ" in the navigation): every station with its number of
 * charge points (the station page splits them by model and state). PowerMe runs one operating company, so stations belong to it and the
 * screen has no Operator filter. "Tạo trạm" opens its own page (/admin/sites/new,
 * AdminSiteCreatePage); "Thêm trụ" adds charge points by catalog model (registered, activated by
 * the Operator). T224: search by code, name or address (marks ignored), filters
 * "Trạng thái" and "Nhân viên phụ trách", "Xóa lọc", and paging (10 a page) all run on the CSMS
 * (GET /api/admin/v1/sites?q=&status=&has_operator=&page=&page_size=).
 * "Sửa" (T207) edits name, address and coordinates; the site code stays.
 * T246: column "Nhân viên phụ trách" (`operator_user`, the account running the station, T270). The
 * row actions sit in one "…" menu (Sửa, Thêm trụ, Gán / Đổi nhân viên with a name / email search,
 * Bỏ gán nhân viên, Tạm ngừng / Hoạt động lại); UI-43 "Gán trạm" lives here now. "Lịch sử gán"
 * is a tab of the station page, whose header has every action of the menu too.
 */
import { ActionIcon, Button, Loader, Menu, Table } from '@mantine/core';
import {
  IconDots,
  IconPencil,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconUserMinus,
  IconUserPlus,
} from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AdminSite, ProvisionSiteResult, SiteStatus } from '@powerme/shared';
import { ADMIN_SITE_PAGE_SIZE, useListAdminSitesQuery } from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { siteError } from '../../features/sites/format';
import {
  AddChargePointsDialog,
  EditSiteDialog,
  ProvisionResultDialog,
} from '../../features/sites/SiteDialogs';
import {
  AssignOperatorDialog,
  DetachAccountDialog,
  SiteAccountCell,
} from '../../features/sites/OperatorAccount';
import { SiteStatusBadge, SiteStatusDialog } from '../../features/sites/SiteStatus';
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
  ['true', 'Đã có nhân viên phụ trách'],
  ['false', 'Chưa có nhân viên phụ trách'],
];

type RowAction = 'edit' | 'add' | 'assign' | 'detach' | 'status';

function SiteRow({ site, onAction }: { site: AdminSite; onAction: (kind: RowAction) => void }) {
  const suspend = site.status === 'active';
  return (
    <Table.Tr aria-label={`Trạm ${site.site_code}`}>
      <Table.Td className="nowrap">
        <Link className="cell-title" to={`/admin/sites/${site.site_id}`}>
          {site.site_code}
        </Link>
      </Table.Td>
      <Table.Td>{site.site_name}</Table.Td>
      <Table.Td>
        <SiteStatusBadge status={site.status} />
      </Table.Td>
      <Table.Td>{site.address ?? dash}</Table.Td>
      <Table.Td>
        <SiteAccountCell site={site} />
      </Table.Td>
      <Table.Td className="nowrap">{site.charge_points}</Table.Td>
      <Table.Td>
        {/* One "…" menu per row so the actions never widen the table. */}
        <Menu position="bottom-end" withinPortal shadow="md">
          <Menu.Target>
            <ActionIcon
              variant="subtle"
              color="slate"
              aria-label={`Thao tác cho trạm ${site.site_code}`}
            >
              <IconDots size={18} aria-hidden="true" />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => onAction('edit')}>
              Sửa
            </Menu.Item>
            <Menu.Item leftSection={<IconPlus size={16} />} onClick={() => onAction('add')}>
              Thêm trụ
            </Menu.Item>
            <Menu.Item leftSection={<IconUserPlus size={16} />} onClick={() => onAction('assign')}>
              {site.operator_user ? 'Đổi nhân viên' : 'Gán nhân viên'}
            </Menu.Item>
            {site.operator_user && (
              <Menu.Item
                leftSection={<IconUserMinus size={16} />}
                onClick={() => onAction('detach')}
              >
                Bỏ gán nhân viên
              </Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item
              color={suspend ? 'red' : undefined}
              leftSection={suspend ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />}
              onClick={() => onAction('status')}
            >
              {suspend ? 'Tạm ngừng' : 'Hoạt động lại'}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Table.Td>
    </Table.Tr>
  );
}

type Dialog = { kind: RowAction; site: AdminSite } | null;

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
          label="Nhân viên phụ trách"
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
          minWidth={1040}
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
              <Table.Th scope="col">Nhân viên phụ trách</Table.Th>
              <SortTh by={sort} column="charge_points" first="desc">
                Số trụ
              </SortTh>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <SiteRow key={s.site_id} site={s} onAction={(kind) => setDialog({ kind, site: s })} />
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
      {dialog?.kind === 'assign' && (
        <AssignOperatorDialog site={dialog.site} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'detach' && dialog.site.operator_user && (
        <DetachAccountDialog
          site={dialog.site}
          current={dialog.site.operator_user}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'status' && (
        <SiteStatusDialog
          scope="admin"
          siteId={dialog.site.site_id}
          siteName={dialog.site.site_name}
          status={dialog.site.status}
          onClose={() => setDialog(null)}
        />
      )}
      {result && <ProvisionResultDialog result={result} onClose={() => setResult(null)} />}
    </>
  );
}
