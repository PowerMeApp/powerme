/**
 * "Trạm sạc" (admin, QA-25; under "Trạm & trụ" in the navigation): every station with its charge
 * point counts by model. PowerMe runs one operating company, so stations belong to it and the
 * screen has no Operator filter. "Tạo trạm" creates a station (coordinates typed or picked on the
 * map) with an optional order of charge points by catalog model; "Thêm trụ" adds more. The CSMS
 * returns each new password once. T173: search by code, name or address, and paging; both run in
 * the browser on the list the CSMS returns (≤ 500 stations) until T171 adds `q` / `page`.
 * "Sửa" (T207) edits name, address, coordinates and the VinFast flag; the site code stays.
 * T210: column "Tài khoản Operator" (the site's one account, joined by site_id in the browser).
 */
import { Button, Group, Loader, Table, VisuallyHidden } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { AdminSite, ProvisionSiteResult } from '@powerme/shared';
import { ADMIN_SITE_PAGE_SIZE, useListAdminSitesQuery } from '../../core/api/api';
import { matchesSearch, useDebounced } from '../../core/search/search';
import { modelsSummary, siteError } from '../../features/sites/format';
import {
  AddChargePointsDialog,
  CreateSiteDialog,
  EditSiteDialog,
  ProvisionResultDialog,
} from '../../features/sites/SiteDialogs';
import { SiteAccountCell, type AccountOutcome } from '../../features/sites/OperatorAccount';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';

const dash = <span className="muted">—</span>;

/** Sites whose code, name or address contains `q` (marks and case ignored). */
const matchSites = (sites: AdminSite[], q: string) =>
  sites.filter((s) => matchesSearch(q, [s.site_code, s.site_name, s.address]));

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
      <Table.Td>
        {site.site_name}
        {site.vinfast_only && <div className="muted small">Chỉ xe VinFast</div>}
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

type Dialog =
  { kind: 'create' } | { kind: 'add'; site: AdminSite } | { kind: 'edit'; site: AdminSite } | null;

export function AdminSitesPage() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [result, setResult] = useState<{
    r: ProvisionSiteResult;
    account?: AccountOutcome | undefined;
  } | null>(null);
  const { data, error, isLoading } = useListAdminSitesQuery();
  const shown = useMemo(() => matchSites(data?.items ?? [], q), [data, q]);
  const pages = pageCount(shown.length, ADMIN_SITE_PAGE_SIZE);
  if (data && shown.length > 0 && page > pages) setPage(pages);
  const first = (page - 1) * ADMIN_SITE_PAGE_SIZE;
  const rows = shown.slice(first, first + ADMIN_SITE_PAGE_SIZE);
  const done = (r: ProvisionSiteResult, account?: AccountOutcome) => {
    setDialog(null);
    setResult({ r, account });
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Trạm sạc' }]}
        title="Trạm sạc"
        subtitle="Dựng trạm và thêm trụ theo model trong danh mục"
        actions={
          <Button
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => setDialog({ kind: 'create' })}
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
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{siteError(error)}</Notice>
      ) : !data || shown.length === 0 ? (
        <EmptyState>{q ? 'Không có trạm nào khớp ô tìm kiếm.' : 'Chưa có trạm nào.'}</EmptyState>
      ) : (
        <DataTable
          minWidth={1200}
          footer={
            <Pager
              first={first + 1}
              last={first + rows.length}
              total={shown.length}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã trạm</Table.Th>
              <Table.Th scope="col">Tên trạm</Table.Th>
              <Table.Th scope="col">Địa chỉ</Table.Th>
              <Table.Th scope="col">Tài khoản Operator</Table.Th>
              <Table.Th scope="col">Số trụ (hoạt động / chờ kết nối / tổng)</Table.Th>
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
      {dialog?.kind === 'create' && (
        <CreateSiteDialog onDone={done} onCancel={() => setDialog(null)} />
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
      {result && (
        <ProvisionResultDialog
          result={result.r}
          account={result.account}
          onClose={() => setResult(null)}
        />
      )}
    </>
  );
}
