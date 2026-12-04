/**
 * T173 "Nhập từ file" for an Admin catalog (Model trụ, Mẫu xe). One drop area (Mantine Dropzone)
 * takes the data three ways: drag an Excel .xlsx / .csv file onto it, click it to choose a file, or
 * focus it and paste (Ctrl+V)
 * cells copied from Excel / Google Sheets. All go through the same reader into rows keyed by the
 * header line, then straight into a dry run: the CSMS checks every row and says what saving would
 * do (thêm mới / cập nhật / không đổi) or why the row is wrong. "Lưu" is only on when no row has an
 * error; the CSMS then writes every row or none.
 */
import { Button, Group, Stack, Table } from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import { IconDownload, IconFileCheck, IconFileUpload, IconFileX } from '@tabler/icons-react';
import { useState, type ClipboardEvent } from 'react';
import type { ImportResult, ImportRowResult } from '@powerme/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FieldError } from '../components/Field';
import { errorMessage, useImportCatalogMutation, type ApiError } from '../core/api/api';
import { saveFile } from '../core/download/saveFile';
import { parseDelimited, readFileAs, toCsv, toRecords } from '../core/import/table';
import { readXlsx } from '../core/import/xlsx';
import { DataTable } from './DataTable';
import { StatusBadge } from './StatusBadge';

/** How one catalog maps file columns to request rows. */
export interface CatalogImportSpec {
  catalog: 'charge-point-models' | 'vehicle-models';
  /** Dialog title, e.g. "Nhập model trụ từ file". */
  title: string;
  /** Header names, in template order (lower case). */
  columns: readonly string[];
  /** Headers that must be present. */
  required: readonly string[];
  /** One record (header → cell text) → the JSON row the CSMS checks. */
  toRow: (record: Record<string, string>) => Record<string, unknown>;
  /** Template file name and its example rows (without the header). */
  templateName: string;
  templateRows: readonly (readonly (string | number | boolean | null)[])[];
}

const MAX_ROWS = 100;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const WRONG_TYPE = 'Chỉ nhận file .xlsx hoặc .csv (Excel cũ .xls: mở rồi lưu lại thành .xlsx)';
/** Excel workbooks and delimited text; Windows labels .csv as an Excel type, so both are listed. */
const ACCEPT = {
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'text/csv': ['.csv'],
  'application/vnd.ms-excel': ['.csv'],
  'text/tab-separated-values': ['.tsv'],
  'text/plain': ['.txt', '.csv', '.tsv'],
};
const ACTION: Record<NonNullable<ImportRowResult['action']>, readonly [string, string]> = {
  create: ['Thêm mới', 'ok'],
  update: ['Cập nhật', 'major'],
  unchanged: ['Không đổi', 'muted'],
};

/** Grid of cells → rows for the CSMS, or a message when the header line is unusable. */
export function rowsOf(
  spec: CatalogImportSpec,
  grid: string[][],
): { rows: Record<string, unknown>[] } | { error: string } {
  if (grid.length < 2) return { error: 'Cần dòng tiêu đề và ít nhất một dòng dữ liệu' };
  const { headers, records } = toRecords(grid);
  const missing = spec.required.filter((h) => !headers.includes(h));
  if (missing.length)
    return { error: `Thiếu cột: ${missing.join(', ')}. Hãy dùng đúng tiêu đề của file mẫu.` };
  const duplicates = headers.filter((h, i) => h && headers.indexOf(h) !== i);
  if (duplicates.length) return { error: `Cột trùng: ${duplicates.join(', ')}` };
  if (grid.slice(1).some((r) => r.some((cell, i) => cell.trim() && !headers[i])))
    return { error: 'Có dữ liệu ở cột không có tiêu đề' };
  const unknown = headers.filter((h) => h && !spec.columns.includes(h));
  if (unknown.length) return { error: `Cột lạ: ${unknown.join(', ')}` };
  if (records.length > MAX_ROWS) return { error: `Tối đa ${MAX_ROWS} dòng mỗi lần nhập` };
  const rows: Record<string, unknown>[] = [];
  for (const [i, record] of records.entries()) {
    try {
      rows.push(spec.toRow(record));
    } catch (e) {
      return { error: `Dòng ${i + 2}: ${e instanceof Error ? e.message : 'Dữ liệu không hợp lệ'}` };
    }
  }
  return { rows };
}

export function ImportDialog({
  spec,
  onDone,
  onCancel,
}: {
  spec: CatalogImportSpec;
  /** Saved: the message for the page. */
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  /** What was read last: a file name, or "Dữ liệu đã dán". */
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [send, { isLoading }] = useImportCatalogMutation();

  const reset = () => {
    setRows(null);
    setPreview(null);
    setError(null);
  };

  async function check(grid: string[][]) {
    const parsed = rowsOf(spec, grid);
    if ('error' in parsed) return setError(parsed.error);
    setRows(parsed.rows);
    const res = await send({ catalog: spec.catalog, rows: parsed.rows, dryRun: true });
    if ('error' in res) return setError(errorMessage(res.error));
    setPreview(res.data);
  }

  async function readFile(file: File | undefined) {
    reset();
    if (!file) return;
    setSourceName(file.name);
    // Windows labels both .csv and the old binary .xls "application/vnd.ms-excel": check the name.
    if (!/\.(xlsx|csv|tsv|txt)$/i.test(file.name)) return setError(WRONG_TYPE);
    try {
      const grid = /\.xlsx$/i.test(file.name)
        ? await readXlsx(await readFileAs(file, 'bytes'))
        : parseDelimited(await readFileAs(file, 'text'));
      await check(grid);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không đọc được file');
    }
  }

  function paste(e: ClipboardEvent<HTMLDivElement>) {
    const text = e.clipboardData.getData('text/plain');
    if (!text.trim()) return;
    e.preventDefault();
    reset();
    setSourceName('Dữ liệu đã dán');
    void check(parseDelimited(text));
  }

  async function save() {
    if (!rows) return;
    const res = await send({ catalog: spec.catalog, rows, dryRun: false });
    if ('error' in res) {
      const failed = (res.error as ApiError).importResult;
      if (failed) setPreview(failed);
      return setError(failed ? 'Có dòng lỗi, chưa lưu dòng nào' : errorMessage(res.error));
    }
    const r = res.data;
    onDone(`Đã nhập: ${r.created} thêm mới, ${r.updated} cập nhật, ${r.unchanged} không đổi`);
  }

  const bad = preview?.rows.filter((r) => r.errors.length).length ?? 0;
  const changes = preview ? preview.created + preview.updated : 0;
  const canSave = !!preview && bad === 0 && changes > 0;

  return (
    <ConfirmDialog
      title={spec.title}
      size={820}
      busy={isLoading}
      disabled={!canSave}
      confirmLabel={canSave ? `Lưu ${changes} dòng` : 'Lưu'}
      onCancel={onCancel}
      onConfirm={() => void save()}
    >
      <Group justify="flex-end">
        <Button
          type="button"
          size="compact-sm"
          variant="subtle"
          leftSection={<IconDownload size={14} aria-hidden="true" />}
          onClick={() =>
            saveFile(
              toCsv([[...spec.columns], ...spec.templateRows.map((r) => [...r])]),
              spec.templateName,
              'text/csv;charset=utf-8',
            )
          }
        >
          Tải file mẫu
        </Button>
      </Group>
      <Dropzone
        className="drop-zone"
        role="button"
        accept={ACCEPT}
        multiple={false}
        maxSize={MAX_FILE_BYTES}
        onDrop={(files) => void readFile(files[0])}
        onReject={(rejected) => {
          reset();
          setSourceName(rejected[0]?.file.name ?? null);
          setError(
            rejected[0]?.errors[0]?.code === 'file-too-large' ? 'File lớn hơn 5 MB' : WRONG_TYPE,
          );
        }}
        onPaste={paste}
        aria-label="Kéo thả file .xlsx hoặc .csv vào đây, bấm để chọn file, hoặc dán (Ctrl+V) các ô đã chép từ Excel"
        inputProps={{ 'aria-label': 'Chọn file .xlsx hoặc .csv' }}
      >
        <Stack align="center" gap={6}>
          <Dropzone.Accept>
            <IconFileCheck size={28} aria-hidden="true" />
          </Dropzone.Accept>
          <Dropzone.Reject>
            <IconFileX size={28} aria-hidden="true" />
          </Dropzone.Reject>
          <Dropzone.Idle>
            <IconFileUpload size={28} aria-hidden="true" />
          </Dropzone.Idle>
          <b>Kéo thả file Excel (.xlsx) hoặc .csv vào đây, hoặc bấm để chọn file</b>
          <span className="muted small">
            Hoặc chép các ô trong Excel (gồm dòng tiêu đề), bấm vào khung này rồi nhấn Ctrl+V
          </span>
          {sourceName && <span className="small">Đang dùng: {sourceName}</span>}
        </Stack>
      </Dropzone>
      <p className="muted small">
        Cột: {spec.columns.join(', ')}. Tối đa {MAX_ROWS} dòng. Dòng trùng mã với danh mục sẽ cập
        nhật dòng đó.
      </p>
      <FieldError message={error ?? undefined} />
      {preview && (
        <>
          <p>
            {preview.created} thêm mới · {preview.updated} cập nhật · {preview.unchanged} không đổi
            {bad > 0 && (
              <>
                {' '}
                · <b className="text-danger">{bad} dòng lỗi</b>
              </>
            )}
          </p>
          <DataTable label="Xem trước" minWidth={640}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">Dòng dữ liệu</Table.Th>
                <Table.Th scope="col">Mã</Table.Th>
                <Table.Th scope="col">Kết quả</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {preview.rows.map((r) => (
                <Table.Tr key={r.row} aria-label={`Dòng ${r.row}`}>
                  <Table.Td>{r.row}</Table.Td>
                  <Table.Td className="cell-title">{r.key || '—'}</Table.Td>
                  <Table.Td>
                    {r.action ? (
                      <StatusBadge tone={ACTION[r.action][1]}>{ACTION[r.action][0]}</StatusBadge>
                    ) : (
                      <ul className="form-error import-errors">
                        {r.errors.map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </DataTable>
          {bad === 0 && changes === 0 && <p className="muted">Không có gì thay đổi để lưu.</p>}
        </>
      )}
    </ConfirmDialog>
  );
}
