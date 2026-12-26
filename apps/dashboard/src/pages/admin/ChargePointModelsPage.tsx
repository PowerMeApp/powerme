/**
 * Model trụ (T173, admin only): the Ruihua charge point model catalog the admin picks from when
 * registering a charge point. Activation creates the connectors from each model's guns. "Thêm model"
 * and "Sửa" open one dialog; "Nhập từ file" takes pasted Excel cells, .csv or .xlsx; "Xuất danh sách"
 * downloads the catalog in the same layout. There is no delete: hiding keeps the charge points that
 * already use a model. The CSMS searches,
 * filters, sorts and pages; the export asks for every model that matches. A code opens the model page.
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { IconDownload, IconPlus, IconUpload } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AdminChargePointModel } from '@powerme/shared';
import {
  useChargePointModelPageQuery,
  useLazyAllChargePointModelsQuery,
  type ChargePointModelFilter,
} from '../../core/api/api';
import { MAX_SEARCH, useDebounced } from '../../core/search/search';
import { saveFile } from '../../core/download/saveFile';
import { toCsv } from '../../core/import/table';
import { gunsLong, modelError } from '../../features/chargePointModels/format';
import {
  MODEL_COLUMNS,
  MODEL_IMPORT,
  modelCells,
} from '../../features/chargePointModels/importSpec';
import { ModelDialog } from '../../features/chargePointModels/ModelDialog';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ImportDialog } from '../../ui/ImportDialog';
import { Notice, type Note } from '../../ui/Notice';
import { ClearFiltersButton, FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Pager } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';
import { usePage } from '../../features/payments/PaymentTabs';
import { serverPage } from '../../features/payments/format';
import { CONNECTOR_LABEL } from '../../features/vehicleModels/format';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['code', 'rated_power_kw', 'in_use', 'updated_at'];

type Dialog =
  { kind: 'create' } | { kind: 'edit'; model: AdminChargePointModel } | { kind: 'import' };

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

function ModelRow({ m, onEdit }: { m: AdminChargePointModel; onEdit: () => void }) {
  const extras = Object.entries(m.specs);
  return (
    <Table.Tr aria-label={`Model ${m.code}`} data-tone={m.is_active ? undefined : 'muted'}>
      <Table.Td className="cell-title">
        <Link to={`/admin/charge-point-models/${m.id}`}>{m.code}</Link>{' '}
        {!m.is_active && (
          <StatusBadge tone="muted" size="sm">
            Đã ẩn
          </StatusBadge>
        )}
        <div className="muted small">
          {m.vendor} · {m.series} · mã in PM-{m.display_prefix}
        </div>
      </Table.Td>
      <Table.Td>{gunsLong(m.connectors)}</Table.Td>
      <Table.Td>{m.rated_power_kw}</Table.Td>
      <Table.Td className="nowrap">
        {m.min_voltage_v}–{m.max_voltage_v}
      </Table.Td>
      <Table.Td>
        {extras.length ? (
          extras.map(([k, v]) => (
            <div key={k} className="small">
              {k}: {v}
            </div>
          ))
        ) : (
          <span className="muted">—</span>
        )}
      </Table.Td>
      <Table.Td>{m.in_use}</Table.Td>
      <Table.Td className="nowrap">{day(m.updated_at)}</Table.Td>
      <Table.Td>
        <Button type="button" size="compact-sm" variant="light" onClick={onEdit}>
          Sửa
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

export function ChargePointModelsPage() {
  const [search, setSearch] = useState('');
  const [connector, setConnector] = useState('');
  const [active, setActive] = useState<'' | 'true' | 'false'>('');
  const q = useDebounced(search.trim());
  const sort = useSort(SORT_COLUMNS);
  const filter: ChargePointModelFilter = {
    ...(q ? { q } : {}),
    ...(connector ? { connector_type: connector } : {}),
    ...(active ? { active } : {}),
    ...(sort.value ? { sort: sort.value } : {}),
  };
  const [page, setPage] = usePage(filter);
  const { data, error, isLoading, refetch } = useChargePointModelPageQuery({ ...filter, page });
  const [loadAll, all] = useLazyAllChargePointModelsQuery();
  const filtered = !!(q || connector || active);
  const pager = data ? serverPage(data) : undefined;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [note, setNote] = useState<Note>(null);
  const open = (d: Dialog) => {
    setNote(null);
    setDialog(d);
  };
  const done = (text: string | null) => {
    setDialog(null);
    if (text) setNote({ tone: 'ok', text });
  };

  /** Every model matching the filters, not only this page. */
  async function exportAll() {
    setNote(null);
    const res = await loadAll(filter);
    if (!res.data) return setNote({ tone: 'error', text: modelError(res.error) });
    saveFile(
      toCsv([[...MODEL_COLUMNS], ...res.data.items.map(modelCells)]),
      'model-tru.csv',
      'text/csv;charset=utf-8',
    );
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trạm & trụ' }, { label: 'Model trụ' }]}
        title="Model trụ"
        subtitle="Admin chọn model khi đăng ký trụ; kích hoạt trụ tạo súng theo model. Model đã có trụ dùng chỉ đổi được ẩn/hiện và thông số thêm."
        actions={
          <Group gap="sm">
            <Button
              variant="default"
              leftSection={<IconDownload size={16} aria-hidden="true" />}
              disabled={!data?.total || all.isFetching}
              onClick={() => void exportAll()}
            >
              Xuất danh sách
            </Button>
            <Button
              variant="default"
              leftSection={<IconUpload size={16} aria-hidden="true" />}
              onClick={() => open({ kind: 'import' })}
            >
              Nhập từ file
            </Button>
            <Button
              leftSection={<IconPlus size={16} aria-hidden="true" />}
              onClick={() => open({ kind: 'create' })}
            >
              Thêm model
            </Button>
          </Group>
        }
      />
      <FilterBar>
        <SearchInput
          label="Tìm model"
          placeholder="Mã, hãng hoặc dòng sản phẩm"
          value={search}
          maxLength={MAX_SEARCH}
          onChange={setSearch}
        />
        <SelectFilter
          label="Loại súng"
          value={connector}
          options={[['', 'Tất cả'], ...Object.entries(CONNECTOR_LABEL)]}
          onChange={setConnector}
        />
        <SelectFilter
          label="Hiển thị"
          value={active}
          options={[
            ['', 'Tất cả'],
            ['true', 'Đang hiển thị'],
            ['false', 'Đã ẩn'],
          ]}
          onChange={setActive}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setSearch('');
            setConnector('');
            setActive('');
          }}
        />
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{modelError(error)}</Notice>
      ) : data && data.items.some((m) => !m.id || !m.connectors || !m.specs) ? (
        // A CSMS older than T173 (no migration 0039) lists models without id / guns / extras.
        <Notice tone="error">
          Máy chủ CSMS đang chạy bản cũ, chưa có danh mục model mới (migration 0039). Hãy khởi động
          lại CSMS để áp migration rồi tải lại trang.
        </Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có model nào khớp bộ lọc.' : 'Chưa có model trụ nào.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={1040}
          footer={pager && pager.pages > 1 ? <Pager {...pager} onPage={setPage} /> : undefined}
        >
          <Table.Thead>
            <Table.Tr>
              <SortTh by={sort} column="code">
                Model
              </SortTh>
              <Table.Th scope="col">Súng</Table.Th>
              <SortTh by={sort} column="rated_power_kw" first="desc">
                Công suất (kW)
              </SortTh>
              <Table.Th scope="col">Điện áp (V)</Table.Th>
              <Table.Th scope="col">Thông số thêm</Table.Th>
              <SortTh by={sort} column="in_use" first="desc">
                Trụ đang dùng
              </SortTh>
              <SortTh by={sort} column="updated_at" first="desc">
                Cập nhật
              </SortTh>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((m) => (
              <ModelRow key={m.id} m={m} onEdit={() => open({ kind: 'edit', model: m })} />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <ModelDialog
          key={dialog.kind === 'edit' ? dialog.model.id : 'create'}
          {...(dialog.kind === 'edit' ? { model: dialog.model } : {})}
          onDone={done}
          onCancel={() => setDialog(null)}
          onStale={() => void refetch()}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog spec={MODEL_IMPORT} onDone={done} onCancel={() => setDialog(null)} />
      )}
    </>
  );
}
