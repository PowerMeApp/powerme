/**
 * Model trụ (T173, admin only): the Ruihua charge point model catalog the admin picks from when
 * registering a charge point. Activation creates the connectors from each model's guns. "Thêm model"
 * and "Sửa" open one dialog; "Nhập từ file" takes pasted Excel cells, .csv or .xlsx; "Xuất danh sách"
 * downloads the catalog in the same layout. There is no delete: hiding keeps the charge points that
 * already use a model.
 */
import { Button, Group, Loader, Table } from '@mantine/core';
import { IconDownload, IconPlus, IconUpload } from '@tabler/icons-react';
import { useState } from 'react';
import type { AdminChargePointModel } from '@powerme/shared';
import { useListChargePointModelsQuery } from '../../core/api/api';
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
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';

type Dialog =
  { kind: 'create' } | { kind: 'edit'; model: AdminChargePointModel } | { kind: 'import' };

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

function ModelRow({ m, onEdit }: { m: AdminChargePointModel; onEdit: () => void }) {
  const extras = Object.entries(m.specs);
  return (
    <Table.Tr aria-label={`Model ${m.code}`} data-tone={m.is_active ? undefined : 'muted'}>
      <Table.Td className="cell-title">
        {m.code}{' '}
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
  const { data, error, isLoading, refetch } = useListChargePointModelsQuery();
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
              disabled={!data?.items.length}
              onClick={() =>
                saveFile(
                  toCsv([[...MODEL_COLUMNS], ...(data?.items ?? []).map(modelCells)]),
                  'model-tru.csv',
                  'text/csv;charset=utf-8',
                )
              }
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
        <EmptyState>Chưa có model trụ nào.</EmptyState>
      ) : (
        <DataTable minWidth={1040}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Model</Table.Th>
              <Table.Th scope="col">Súng</Table.Th>
              <Table.Th scope="col">Công suất (kW)</Table.Th>
              <Table.Th scope="col">Điện áp (V)</Table.Th>
              <Table.Th scope="col">Thông số thêm</Table.Th>
              <Table.Th scope="col">Trụ đang dùng</Table.Th>
              <Table.Th scope="col">Cập nhật</Table.Th>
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
