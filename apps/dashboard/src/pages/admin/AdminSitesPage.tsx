/**
 * "Trạm & trụ" (admin, QA-25): every site of the platform with its charge point counts by model,
 * filtered by Operator. "Tạo trạm" creates a site for a customer Operator with N charge points by
 * catalog model in one step; "Thêm trụ" adds more. The CSMS returns each new password once.
 * "Sửa" (T207) edits name, address, coordinates and the VinFast flag; the site code stays.
 */
import { Button, Group, Loader, Table, VisuallyHidden } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import type { AdminSite, ProvisionSiteResult } from '@powerme/shared';
import { useAdminOperatorsQuery, useListAdminSitesQuery } from '../../core/api/api';
import { modelsSummary, siteError } from '../../features/sites/format';
import {
  AddChargePointsDialog,
  CreateSiteDialog,
  EditSiteDialog,
  ProvisionResultDialog,
} from '../../features/sites/SiteDialogs';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';

const dash = <span className="muted">—</span>;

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
      <Table.Td className="cell-title nowrap">{site.site_code}</Table.Td>
      <Table.Td>
        {site.site_name}
        {site.vinfast_only && <div className="muted small">Chỉ xe VinFast</div>}
      </Table.Td>
      <Table.Td>{site.operator_name}</Table.Td>
      <Table.Td>{site.address ?? dash}</Table.Td>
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
  const [operatorId, setOperatorId] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [result, setResult] = useState<ProvisionSiteResult | null>(null);
  const operators = useAdminOperatorsQuery().data?.items ?? [];
  const { data, error, isLoading } = useListAdminSitesQuery(
    operatorId ? { operatorId } : undefined,
  );
  const done = (r: ProvisionSiteResult) => {
    setDialog(null);
    setResult(r);
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }]}
        title="Trạm & trụ"
        subtitle="Dựng trạm cho đơn vị vận hành và thêm trụ theo model trong danh mục"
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
        <SelectFilter
          label="Đơn vị vận hành"
          value={operatorId}
          options={[['', 'Tất cả'], ...operators.map((o) => [o.id, o.legal_name] as const)]}
          onChange={setOperatorId}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{siteError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>{operatorId ? 'Đơn vị này chưa có trạm nào.' : 'Chưa có trạm nào.'}</EmptyState>
      ) : (
        <DataTable minWidth={1040}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã trạm</Table.Th>
              <Table.Th scope="col">Tên trạm</Table.Th>
              <Table.Th scope="col">Đơn vị vận hành</Table.Th>
              <Table.Th scope="col">Địa chỉ</Table.Th>
              <Table.Th scope="col">Số trụ (hoạt động / chờ kết nối / tổng)</Table.Th>
              <Table.Th scope="col">Model</Table.Th>
              <Table.Th scope="col">
                <VisuallyHidden>Thao tác</VisuallyHidden>
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((s) => (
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
      {result && <ProvisionResultDialog result={result} onClose={() => setResult(null)} />}
    </>
  );
}
