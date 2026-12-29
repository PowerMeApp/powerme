import { Link } from 'react-router';
import { Pagination, TextInput, Select } from '@mantine/core';
/**
 * Mẫu xe (QA-24, admin only): the vehicle model catalog drivers pick from, with each model's specs,
 * where they come from and the confidence the CSMS computes from source + completeness. "Thêm mẫu
 * xe" and "Sửa" open one dialog; there is no delete, hiding (is_active = false) keeps the vehicles
 * drivers already added.
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { IconDownload, IconPlus, IconUpload } from '@tabler/icons-react';
import { useState } from 'react';
import type { AdminVehicleModel } from '@powerme/shared';
import { useAdminVehicleModelsQuery } from '../../core/api/api';
import { saveFile } from '../../core/download/saveFile';
import { toCsv } from '../../core/import/table';
import {
  CONFIDENCE,
  confidenceTitle,
  CONNECTOR_LABEL,
  SOURCE_LABEL,
  vehicleModelError,
} from '../../features/vehicleModels/format';
import {
  VEHICLE_COLUMNS,
  VEHICLE_IMPORT,
  vehicleCells,
} from '../../features/vehicleModels/importSpec';
import { VehicleModelDialog } from '../../features/vehicleModels/VehicleModelDialog';
import { ImportDialog } from '../../ui/ImportDialog';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { SortTh, useSort } from '../../ui/sort';
import { StatusBadge } from '../../ui/StatusBadge';

type Dialog = { kind: 'create' } | { kind: 'edit'; model: AdminVehicleModel } | { kind: 'import' };

const dash = <span className="muted">—</span>;
const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');
const amount = (n: number | null) => (n === null ? dash : n.toLocaleString('vi-VN'));

function ModelRow({ m, onEdit }: { m: AdminVehicleModel; onEdit: () => void }) {
  const name = `${m.brand} ${m.model_name}`;
  const [level, tone] = CONFIDENCE[m.spec_confidence.level];
  return (
    <Table.Tr aria-label={`Mẫu xe ${name}`} data-tone={m.is_active ? undefined : 'muted'}>
      <Table.Td className="cell-title">
        <Link to={`/admin/vehicle-models/${m.vehicle_model_id}`}>{name}</Link>{' '}
        {!m.is_active && (
          <StatusBadge tone="muted" size="sm">
            Đã ẩn
          </StatusBadge>
        )}
      </Table.Td>
      <Table.Td>{CONNECTOR_LABEL[m.connector_type] ?? m.connector_type}</Table.Td>
      <Table.Td>{amount(m.battery_capacity_kwh)}</Table.Td>
      <Table.Td>{amount(m.rated_range_km)}</Table.Td>
      <Table.Td>{amount(m.max_dc_kw)}</Table.Td>
      <Table.Td>
        {m.spec_source_url ? (
          <a href={m.spec_source_url} target="_blank" rel="noopener noreferrer">
            {SOURCE_LABEL[m.spec_source]}
          </a>
        ) : (
          SOURCE_LABEL[m.spec_source]
        )}
        {m.spec_source_note && <div className="muted small">{m.spec_source_note}</div>}
      </Table.Td>
      <Table.Td>
        <StatusBadge tone={tone} title={confidenceTitle(m.spec_confidence)}>
          {level}
        </StatusBadge>
      </Table.Td>
      <Table.Td>{m.vehicles_in_use}</Table.Td>
      <Table.Td className="nowrap">
        {m.specs_updated_at ? day(m.specs_updated_at) : dash}
        {m.specs_updated_by_name && <div className="muted small">{m.specs_updated_by_name}</div>}
      </Table.Td>
      <Table.Td>
        <Button type="button" size="compact-sm" variant="light" onClick={onEdit}>
          Sửa
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

/** Columns the API can sort by. */
const SORT_COLUMNS = [
  'model_name',
  'battery_capacity_kwh',
  'rated_range_km',
  'max_dc_kw',
  'vehicles_in_use',
  'specs_updated_at',
];

export function VehicleModelsPage() {
  const [page, setPage] = useState(1),
    [query, setQuery] = useState(''),
    [active, setActive] = useState(''),
    [connector, setConnector] = useState('');
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const { data, error, isLoading, refetch } = useAdminVehicleModelsQuery(
    new URLSearchParams({
      page: String(page),
      page_size: '20',
      ...(query ? { q: query } : {}),
      ...(active ? { is_active: active } : {}),
      ...(connector ? { connector_type: connector } : {}),
      ...sort.value,
    }).toString(),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [note, setNote] = useState<Note>(null);

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Mẫu xe' }]}
        title="Mẫu xe"
        subtitle="Tài xế chọn một mẫu xe trong danh sách; gợi ý trạm và ước tính dùng các thông số này. Mức tin cậy tính từ nguồn và độ đủ thông số."
        actions={
          <Group gap="sm">
            <Button
              variant="default"
              leftSection={<IconDownload size={16} aria-hidden="true" />}
              disabled={!data?.items.length}
              onClick={() =>
                saveFile(
                  toCsv([[...VEHICLE_COLUMNS], ...(data?.items ?? []).map(vehicleCells)]),
                  'mau-xe.csv',
                  'text/csv;charset=utf-8',
                )
              }
            >
              Xuất trang hiện tại
            </Button>
            <Button
              variant="default"
              leftSection={<IconUpload size={16} aria-hidden="true" />}
              onClick={() => {
                setNote(null);
                setDialog({ kind: 'import' });
              }}
            >
              Nhập từ file
            </Button>
            <Button
              leftSection={<IconPlus size={16} aria-hidden="true" />}
              onClick={() => {
                setNote(null);
                setDialog({ kind: 'create' });
              }}
            >
              Thêm mẫu xe
            </Button>
          </Group>
        }
      />
      <Group mb="md" align="end">
        <TextInput
          label="Tìm mẫu xe"
          placeholder="Hãng hoặc tên mẫu"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <Select
          label="Hiển thị"
          value={active}
          onChange={(v) => {
            setActive(v ?? '');
            setPage(1);
          }}
          data={[
            { value: '', label: 'Tất cả' },
            { value: 'true', label: 'Đang hiển thị' },
            { value: 'false', label: 'Đã ẩn' },
          ]}
        />
        <Select
          label="Đầu nối"
          value={connector}
          onChange={(v) => {
            setConnector(v ?? '');
            setPage(1);
          }}
          data={[
            { value: '', label: 'Tất cả' },
            ...Object.entries(CONNECTOR_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
      </Group>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{vehicleModelError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {query || active || connector
            ? 'Không có mẫu xe nào khớp bộ lọc.'
            : 'Chưa có mẫu xe nào.'}
        </EmptyState>
      ) : (
        <DataTable minWidth={1100}>
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="model_name">
                Mẫu xe
              </SortTh>
              <Table.Th scope="col">Đầu nối</Table.Th>
              <SortTh by={sort} column="battery_capacity_kwh" first="desc">
                Pin (kWh)
              </SortTh>
              <SortTh by={sort} column="rated_range_km" first="desc">
                Tầm đi (km)
              </SortTh>
              <SortTh by={sort} column="max_dc_kw" first="desc">
                DC tối đa (kW)
              </SortTh>
              <Table.Th scope="col">Nguồn</Table.Th>
              <Table.Th scope="col">Tin cậy</Table.Th>
              <SortTh by={sort} column="vehicles_in_use" first="desc">
                Xe đang dùng
              </SortTh>
              <SortTh by={sort} column="specs_updated_at" first="desc">
                Cập nhật
              </SortTh>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((m) => (
              <ModelRow
                key={m.vehicle_model_id}
                m={m}
                onEdit={() => {
                  setNote(null);
                  setDialog({ kind: 'edit', model: m });
                }}
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {data && (
        <Group justify="space-between" mt="md">
          <span>
            {data.total} mẫu xe · Trang {page}
          </span>
          <Pagination
            value={page}
            onChange={setPage}
            total={Math.max(1, Math.ceil(data.total / 20))}
          />
        </Group>
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          spec={VEHICLE_IMPORT}
          onDone={(text) => {
            setDialog(null);
            setNote({ tone: 'ok', text });
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <VehicleModelDialog
          key={dialog.kind === 'edit' ? dialog.model.vehicle_model_id : 'create'}
          {...(dialog.kind === 'edit' ? { model: dialog.model } : {})}
          onDone={(text) => {
            setDialog(null);
            if (text) setNote({ tone: 'ok', text });
          }}
          onCancel={() => setDialog(null)}
          onStale={() => void refetch()}
        />
      )}
    </>
  );
}
