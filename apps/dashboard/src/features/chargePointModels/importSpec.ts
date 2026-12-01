/**
 * T173: file layout of the charge point model catalog, for "Nhập từ file", "Tải file mẫu" and
 * "Xuất danh sách". One row per model; guns are columns gun1_* / gun2_*; extras are
 * "Tên: giá trị; Tên: giá trị" in one cell.
 */
import type { AdminChargePointModel } from '@powerme/shared';
import { booleanCell, compact, connectorCell, numberCell, textCell } from '../../core/import/table';
import type { CatalogImportSpec } from '../../ui/ImportDialog';

export const MODEL_COLUMNS = [
  'code',
  'vendor',
  'series',
  'display_prefix',
  'rated_power_kw',
  'min_voltage_v',
  'max_voltage_v',
  'gun1_type',
  'gun1_max_a',
  'gun2_type',
  'gun2_max_a',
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
  const guns = [1, 2]
    .map((n) => ({
      type: connectorCell(r[`gun${n}_type`]),
      max_current_a: numberCell(r[`gun${n}_max_a`]),
    }))
    .filter((g) => g.type !== undefined || g.max_current_a !== undefined)
    .map((g) => compact(g));
  return compact({
    code: textCell(r['code']),
    vendor: textCell(r['vendor']),
    series: textCell(r['series']),
    display_prefix: textCell(r['display_prefix']),
    rated_power_kw: numberCell(r['rated_power_kw']),
    min_voltage_v: numberCell(r['min_voltage_v']),
    max_voltage_v: numberCell(r['max_voltage_v']),
    connectors: guns,
    is_active: booleanCell(r['is_active']),
    specs: parseSpecsCell(r['specs']),
  });
}

/** One model as a file row, in MODEL_COLUMNS order. */
export function modelCells(m: AdminChargePointModel): (string | number | boolean | null)[] {
  const [g1, g2] = m.connectors;
  return [
    m.code,
    m.vendor,
    m.series,
    m.display_prefix,
    m.rated_power_kw,
    m.min_voltage_v,
    m.max_voltage_v,
    g1?.type ?? '',
    g1?.max_current_a ?? '',
    g2?.type ?? '',
    g2?.max_current_a ?? '',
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
  templateRows: SEED,
};
