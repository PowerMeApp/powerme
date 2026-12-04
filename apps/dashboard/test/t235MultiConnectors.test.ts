import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AdminChargePointModel } from '@powerme/shared';
import { parseDelimited, toCsv, toRecords } from '../src/core/import/table';
import { readXlsx } from '../src/core/import/xlsx';
import {
  MODEL_COLUMNS,
  MODEL_IMPORT,
  modelCells,
  modelRowOf,
} from '../src/features/chargePointModels/importSpec';
import { EMPTY_MODEL, modelSchema } from '../src/features/chargePointModels/schema';
import { gunLabel } from '../src/features/chargePoints/connectorPolicy';
import { onboardSchema } from '../src/features/chargePoints/onboardSchema';
import { rowsOf } from '../src/ui/ImportDialog';

const connectors = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    connector_no: i + 1,
    connector_type: 'ccs2' as const,
    max_power_kw: '60',
  }));
const onboard = (count: number) => ({
  serial_number: 'SIM-235',
  site_id: '5',
  connectors: connectors(count),
});
const model = (count: number): AdminChargePointModel => ({
  id: '235',
  code: `T235-${count}`,
  vendor: 'Ruihua',
  series: 'D1',
  display_prefix: 'D1',
  rated_power_kw: 120,
  min_voltage_v: 150,
  max_voltage_v: 1000,
  connectors: Array.from({ length: count }, (_, i) => ({
    no: i + 1,
    type: i % 2 === 0 ? 'ccs2' : 'gbt',
    max_current_a: 200 + i,
  })),
  connector_type: 'ccs2',
  connector_count: count,
  max_current_a: 200 + count - 1,
  is_active: false,
  specs: { 'Cấp bảo vệ': 'IP55', Dây: '5 m, đen' },
  in_use: 0,
  updated_at: '2026-12-04T00:00:00Z',
});
const expectedRow = (m: AdminChargePointModel) => ({
  code: m.code,
  vendor: m.vendor,
  series: m.series,
  display_prefix: m.display_prefix,
  rated_power_kw: m.rated_power_kw,
  min_voltage_v: m.min_voltage_v,
  max_voltage_v: m.max_voltage_v,
  connectors: m.connectors.map(({ type, max_current_a }) => ({ type, max_current_a })),
  is_active: m.is_active,
  specs: m.specs,
});
const modelForm = (count: number) => ({
  ...EMPTY_MODEL,
  code: 'T235',
  series: 'D1',
  display_prefix: 'D1',
  rated_power_kw: '120',
  min_voltage_v: '150',
  max_voltage_v: '1000',
  guns: Array.from({ length: count }, () => ({ type: 'ccs2', max_current_a: '200' })),
});

// The old headers remain valid, even though newly downloaded templates have eight gun pairs.
const oldColumns = MODEL_COLUMNS.filter((h) => !/^gun[3-8]_/.test(h));
const gridFor = (count: number) => [[...MODEL_COLUMNS], modelCells(model(count)).map(String)];

describe('T235 form policy', () => {
  it.each([1, 4, 8])('accepts %i guns in model and onboarding forms', (count) => {
    expect(modelSchema.safeParse(modelForm(count)).success).toBe(true);
    expect(onboardSchema.safeParse(onboard(count)).success).toBe(true);
  });
  it.each([0, 9])('rejects %i guns in model and onboarding forms', (count) => {
    expect(modelSchema.safeParse(modelForm(count)).success).toBe(false);
    expect(onboardSchema.safeParse(onboard(count)).success).toBe(false);
  });
  it.each([0, 9, -1, 1.5])('rejects invalid physical connector ID %s', (no) => {
    const v = onboard(1);
    v.connectors[0]!.connector_no = no;
    expect(onboardSchema.safeParse(v).success).toBe(false);
  });
  it('rejects duplicate physical IDs and preserves valid sparse IDs', () => {
    const v = onboard(2);
    v.connectors[1]!.connector_no = 1;
    expect(onboardSchema.safeParse(v).success).toBe(false);
    v.connectors[1]!.connector_no = 8;
    expect(onboardSchema.parse(v).connectors.map((c) => c.connector_no)).toEqual([1, 8]);
  });
  it('shows A through H by physical number, without hiding an unexpected value', () => {
    expect(Array.from({ length: 8 }, (_, i) => gunLabel(i + 1))).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
    ]);
    expect(gunLabel(9)).toBe('9');
  });
});

describe('T235 CSV and Excel model catalogs', () => {
  it.each([2, 4, 8])('exports and reimports %i guns with active/specs fields intact', (count) => {
    const m = model(count);
    const cells = modelCells(m);
    expect(cells).toHaveLength(MODEL_COLUMNS.length);
    const csv = toCsv([[...MODEL_COLUMNS], cells]);
    expect(rowsOf(MODEL_IMPORT, parseDelimited(csv))).toEqual({ rows: [expectedRow(m)] });
  });
  it('accepts original two-gun CSV headers with no new columns', () => {
    const record = toRecords(gridFor(2)).records[0]!;
    const grid = [oldColumns, oldColumns.map((h) => record[h]!)];
    expect(rowsOf(MODEL_IMPORT, parseDelimited(toCsv(grid)))).toEqual({
      rows: [expectedRow(model(2))],
    });
  });
  it('exports every seed template row with the exact header length and old active/specs positions', () => {
    expect(MODEL_IMPORT.templateRows).toHaveLength(8);
    for (const row of MODEL_IMPORT.templateRows) {
      expect(row).toHaveLength(MODEL_COLUMNS.length);
      const record = toRecords([[...MODEL_COLUMNS], row.map(String)]).records[0]!;
      expect(record.is_active).toBe('true');
      expect(record.specs).toBe('');
      expect(modelRowOf(record)).toMatchObject({
        is_active: true,
        connectors: [
          { type: 'ccs2', max_current_a: expect.any(Number) },
          { type: 'ccs2', max_current_a: expect.any(Number) },
        ],
      });
      expect(record.gun3_type).toBe('');
      expect(record.gun8_max_a).toBe('');
    }
  });
  it('reads four/eight-gun Excel rows matching exported cells, including sparse trailing columns', async () => {
    const bytes = readFileSync(path.join(__dirname, 'fixtures/t235-multi-guns.xlsx'));
    const grid = await readXlsx(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    );
    expect(rowsOf(MODEL_IMPORT, grid)).toEqual({
      rows: [expectedRow(model(4)), expectedRow(model(8))],
    });
    const records = toRecords(grid).records;
    for (const [i, count] of [4, 8].entries()) {
      expect(records[i]).toEqual(toRecords(gridFor(count)).records[0]);
    }
  });
  it.each([0, 9])('refuses to truncate an invalid %i-gun export', (count) => {
    expect(() => modelCells(model(count))).toThrow('Model có từ 1 đến 8 súng');
  });
  it.each(['gun9_type', 'gun9_max_a', 'gun01_type'])(
    'rejects unexpected header %s, even if empty',
    (header) => {
      const grid = gridFor(8);
      grid[0]!.push(header);
      grid[1]!.push('');
      expect(rowsOf(MODEL_IMPORT, grid)).toEqual({ error: `Cột lạ: ${header}` });
      expect(() => modelRowOf({ ...toRecords(grid).records[0]! })).toThrow(`Cột lạ: ${header}`);
    },
  );
  it('rejects duplicate headers before they overwrite an earlier connector value', () => {
    const grid = gridFor(4);
    grid[0]!.push('GUN1_TYPE');
    grid[1]!.push('chademo');
    expect(rowsOf(MODEL_IMPORT, grid)).toEqual({ error: 'Cột trùng: gun1_type' });
  });
  it.each(['gun2_type', 'gun2_max_a', 'both'])(
    'rejects an incomplete gun or interior hole (%s)',
    (field) => {
      const grid = gridFor(4);
      const record = toRecords(grid).records[0]!;
      if (field === 'both') {
        record.gun2_type = '';
        record.gun2_max_a = '';
      } else record[field] = '';
      const bad = [[...MODEL_COLUMNS], MODEL_COLUMNS.map((h) => record[h]!)];
      expect(rowsOf(MODEL_IMPORT, bad)).toEqual({
        error: expect.stringMatching(/^Dòng 2:.*không để trống súng ở giữa/),
      });
    },
  );
  it('rejects data beyond the header instead of discarding an unnamed ninth gun', () => {
    const grid = gridFor(8);
    grid[1]!.push('ccs2', '200');
    expect(rowsOf(MODEL_IMPORT, grid)).toEqual({ error: 'Có dữ liệu ở cột không có tiêu đề' });
  });
});
