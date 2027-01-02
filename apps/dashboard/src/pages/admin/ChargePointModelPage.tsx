/**
 * One charge point model (`/admin/charge-point-models/:id`, Admin): its specs and the charge points
 * that use it (GET /admin/v1/charge-points?model_id=, paged and sorted by the CSMS). Tabs like the
 * charge point page: Thông số | Súng (each gun in order: letter, connector type, max current) |
 * Trụ đang dùng.
 */
import { Button, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CatalogConnector } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useAdminRegistryQuery,
  useChargePointModelQuery,
  type ApiError,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { gunsShort, modelError } from '../../features/chargePointModels/format';
import { ModelDialog } from '../../features/chargePointModels/ModelDialog';
import { gunLabel } from '../../features/chargePoints/connectorPolicy';
import { LIFECYCLE } from '../../features/chargePoints/format';
import { CONNECTOR_LABEL } from '../../features/vehicleModels/format';
import { InfoList } from '../../features/payments/detail';
import { serverPage } from '../../features/payments/format';
import { usePage } from '../../features/payments/PaymentTabs';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';
import { StatusBadge } from '../../ui/StatusBadge';

const CRUMBS = [{ label: 'Trạm & trụ' }, { label: 'Model trụ', to: '/admin/charge-point-models' }];
/** Columns the API can sort by. */
const SORT_COLUMNS = ['serial_number', 'display_code', 'site_name', 'lifecycle'];

export function ChargePointModelPage() {
  const { id = '' } = useParams();
  const { currentData: m, error, isFetching, refetch } = useChargePointModelQuery(id);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<Note>(null);
  if (!m && isFetching) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!m) {
    const missing = (error as ApiError | undefined)?.status === 404;
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: missing ? 'Không tìm thấy' : `#${id}` }]} />
        <Notice tone={missing ? 'warn' : 'error'} role="alert">
          {missing ? 'Không tìm thấy model này.' : modelError(error)}
        </Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader
        crumbs={[...CRUMBS, { label: m.code }]}
        title={`Model ${m.code}`}
        badges={!m.is_active && <StatusBadge tone="muted">Đã ẩn</StatusBadge>}
        subtitle={`${m.vendor} · ${m.series} · ${m.in_use} trụ đang dùng`}
        actions={
          <Button
            onClick={() => {
              setNote(null);
              setEditing(true);
            }}
          >
            Sửa
          </Button>
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <DetailTabs
        label="Thông tin model"
        tabs={[
          {
            value: 'info',
            label: 'Thông số',
            content: (
              <InfoList
                rows={[
                  ['Hãng', m.vendor],
                  ['Dòng sản phẩm', m.series],
                  ['Mã in trên trụ', `PM-${m.display_prefix}`],
                  ['Súng', gunsShort(m.connectors)],
                  ['Công suất', `${m.rated_power_kw} kW`],
                  ['Điện áp', `${m.min_voltage_v}–${m.max_voltage_v} V`],
                  ...Object.entries(m.specs),
                  ['Cập nhật', when(m.updated_at)],
                ]}
              />
            ),
          },
          {
            value: 'guns',
            label: 'Súng',
            count: m.connectors.length,
            content: <ModelGuns guns={m.connectors} />,
          },
          {
            value: 'charge-points',
            label: 'Trụ đang dùng',
            count: m.in_use,
            content: <ModelChargePoints id={m.id} />,
          },
        ]}
      />
      {editing && (
        <ModelDialog
          model={m}
          onDone={(text) => {
            setEditing(false);
            if (text) setNote({ tone: 'ok', text });
          }}
          onCancel={() => setEditing(false)}
          onStale={() => void refetch()}
        />
      )}
    </>
  );
}

/** One row per gun, in activation order (gun 1 → A). */
function ModelGuns({ guns }: { guns: CatalogConnector[] }) {
  return (
    <DataTable label="Súng của model" minWidth={520}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Súng</Table.Th>
          <Table.Th scope="col">Loại đầu nối</Table.Th>
          <Table.Th scope="col">Dòng tối đa (A)</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {guns.map((g) => (
          <Table.Tr key={g.no} aria-label={`Súng ${gunLabel(g.no)}`}>
            <Table.Td className="cell-title">Súng {gunLabel(g.no)}</Table.Td>
            <Table.Td>{CONNECTOR_LABEL[g.type] ?? g.type}</Table.Td>
            <Table.Td>{g.max_current_a}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}

function ModelChargePoints({ id }: { id: string }) {
  const sort = useSort(SORT_COLUMNS);
  const query = { modelId: id, ...(sort.value ? { sort: sort.value } : {}) };
  const [page, setPage] = usePage(query);
  const { data, error } = useAdminRegistryQuery({ ...query, page });
  if (!data)
    return error ? (
      <Notice tone="error">{errorMessage(error)}</Notice>
    ) : (
      <Loader size="sm" aria-label="Đang tải…" />
    );
  if (data.total === 0) return <EmptyState>Chưa có trụ nào dùng model này.</EmptyState>;
  const pager = serverPage(data);
  return (
    <DataTable
      label="Trụ dùng model"
      minWidth={680}
      footer={pager.pages > 1 ? <Pager {...pager} onPage={setPage} /> : undefined}
    >
      <Table.Thead>
        <Table.Tr>
          <SortTh by={sort} column="serial_number">
            Số sê-ri
          </SortTh>
          <SortTh by={sort} column="display_code">
            Mã trụ
          </SortTh>
          <SortTh by={sort} column="site_name">
            Trạm
          </SortTh>
          <SortTh by={sort} column="lifecycle">
            Vòng đời
          </SortTh>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {data.items.map((cp) => (
          <Table.Tr key={cp.id} aria-label={`Trụ ${cp.serial_number}`}>
            <Table.Td>
              <Link className="cell-title" to={`/admin/charge-points/${cp.id}`}>
                {cp.serial_number}
              </Link>
            </Table.Td>
            <Table.Td>{cp.display_code ?? '—'}</Table.Td>
            <Table.Td>
              {cp.site ? <Link to={`/admin/sites/${cp.site.id}`}>{cp.site.site_name}</Link> : '—'}
            </Table.Td>
            <Table.Td>
              <StatusBadge>{LIFECYCLE[cp.lifecycle]}</StatusBadge>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
