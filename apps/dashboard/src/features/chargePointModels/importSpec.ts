/**
 * T173: file layout of the charge point model catalog, for "Nhập từ file", "Tải file mẫu" and
 * "Xuất danh sách". One row per model; guns are columns gun1_* through gun8_*; extras are
 * "Tên: giá trị; Tên: giá trị" in one cell.
 */
import type { AdminChargePointModel } from '@powerme/shared';
import { booleanCell, compact, connectorCell, numberCell, textCell } from '../../core/import/table';
import { MAX_CONNECTORS_PER_CP } from '../chargePoints/connectorPolicy';
import type { CatalogImportSpec } from '../../ui/ImportDialog';

export const MODEL_COLUMNS = [
  'code',
  'vendor',
  'series',
  'display_prefix',
  'rated_power_kw',
  'min_voltage_v',
  'max_voltage_v',
  ...Array.from({ length: MAX_CONNECTORS_PER_CP }, (_, i) => [
    `gun${i + 1}_type`,
    `gun${i + 1}_max_a`,
  ]).flat(),
  'is_active',
  'specs',
] as const;

/** "IP55; Dây sạc: 5 m" ← { "Cấp bảo vệ": "IP55", ... } and back. */
const specsCell = (specs: Record<string, string>) =>
  Object.entries(specs)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');

function parseSpecsCell(cell: string | undefined): Record<string, string> | string | undefined {
  const t = (cell ?? '').trim();
  if (!t) return undefined;
  const out: Record<string, string> = {};
  for (const part of t.split(';')) {
    if (!part.trim()) continue;
    const i = part.indexOf(':');
    if (i <= 0) return t; // not "name: value": the CSMS reports it
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function modelRowOf(r: Record<string, string>): Record<string, unknown> {
  const unknown = Object.keys(r).filter((h) => /^gun/i.test(h) && !MODEL_COLUMNS.includes(h));
  if (unknown.length) throw new Error(`Cột lạ: ${unknown.join(', ')}`);
  const guns = Array.from({ length: MAX_CONNECTORS_PER_CP }, (_, i) => ({
    type: connectorCell(r[`gun${i + 1}_type`]),
    max_current_a: numberCell(r[`gun${i + 1}_max_a`]),
  }));
  while (guns.length && guns.at(-1)?.type === undefined && guns.at(-1)?.max_current_a === undefined)
    guns.pop();
  if (!guns.length || guns.some((g) => g.type === undefined || g.max_current_a === undefined))
    throw new Error('Mỗi súng cần loại và dòng tối đa; không để trống súng ở giữa');
  return compact({
    code: textCell(r['code']),
    vendor: textCell(r['vendor']),
    series: textCell(r['series']),
    display_prefix: textCell(r['display_prefix']),
    rated_power_kw: numberCell(r['rated_power_kw']),
    min_voltage_v: numberCell(r['min_voltage_v']),
    max_voltage_v: numberCell(r['max_voltage_v']),
    connectors: guns.map((g) => compact(g)),
    is_active: booleanCell(r['is_active']),
    specs: parseSpecsCell(r['specs']),
  });
}

/** One model as a file row, in MODEL_COLUMNS order. */
export function modelCells(m: AdminChargePointModel): (string | number | boolean | null)[] {
  if (m.connectors.length < 1 || m.connectors.length > MAX_CONNECTORS_PER_CP)
    throw new Error(`Model có từ 1 đến ${MAX_CONNECTORS_PER_CP} súng`);
  return [
    m.code,
    m.vendor,
    m.series,
    m.display_prefix,
    m.rated_power_kw,
    m.min_voltage_v,
    m.max_voltage_v,
    ...Array.from({ length: MAX_CONNECTORS_PER_CP }, (_, i) => [
      m.connectors[i]?.type ?? '',
      m.connectors[i]?.max_current_a ?? '',
    ]).flat(),
    m.is_active,
    specsCell(m.specs),
  ];
}

/**
 * The template: the 8 Ruihua models seeded by migration 0034 (catalogue Ruihua 2026 p.15 for YJ-EU,
 * D1 manual V1.1 §1.4 for D1). Two-gun models with different gun types (e.g. YJ-EUG, CCS2 + GB/T) go
 * in gun2_type; take their figures from the manufacturer's sheet.
 */
const SEED: (string | number | boolean | null)[][] = [
  ...([60, 80, 120, 160] as const).map((kw) => [
    `RHDC${kw}K-D1`,
    'Ruihua',
    'D1',
    'D1',
    kw,
    150,
    1000,
    'ccs2',
    kw === 160 ? 250 : 200,
    'ccs2',
    kw === 160 ? 250 : 200,
    true,
    '',
  ]),
  ...([60, 80, 120, 160] as const).map((kw) => [
    `RHDC${kw}K-YJ-EU`,
    'Ruihua',
    'YJ-EU',
    'YJ',
    kw,
    200,
    1000,
    'ccs2',
    200,
    'ccs2',
    200,
    true,
    '',
  ]),
];

export const MODEL_IMPORT: CatalogImportSpec = {
  catalog: 'charge-point-models',
  title: 'Nhập model trụ từ file',
  columns: MODEL_COLUMNS,
  required: [
    'code',
    'vendor',
    'series',
    'display_prefix',
    'rated_power_kw',
    'min_voltage_v',
    'max_voltage_v',
    'gun1_type',
    'gun1_max_a',
  ],
  toRow: modelRowOf,
  templateName: 'mau-model-tru.csv',
  // Seed rows retain their original two-gun layout; pad before is_active and specs.
  templateRows: SEED.map((row) => [
    ...row.slice(0, 11),
    ...Array((MAX_CONNECTORS_PER_CP - 2) * 2).fill(''),
    ...row.slice(11),
  ]),
};
