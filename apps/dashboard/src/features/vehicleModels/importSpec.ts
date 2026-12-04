/**
 * T173: file layout of the vehicle model catalog (QA-24), for "Nhập từ file", "Tải file mẫu" and
 * "Xuất danh sách". One row per model, matched on brand + model_name.
 */
import type { AdminVehicleModel } from '@powerme/shared';
import { booleanCell, compact, connectorCell, numberCell, textCell } from '../../core/import/table';
import type { CatalogImportSpec } from '../../ui/ImportDialog';

export const VEHICLE_COLUMNS = [
  'brand',
  'model_name',
  'connector_type',
  'battery_capacity_kwh',
  'rated_range_km',
  'max_dc_kw',
  'max_ac_kw',
  'connector_mappings',
  'spec_source',
  'spec_source_url',
  'spec_source_note',
  'is_active',
] as const;

/** "Hãng công bố" or "manufacturer" → the API value; unknown text stays as typed. */
function sourceCell(cell: string | undefined): string | undefined {
  const t = textCell(cell);
  if (!t) return undefined;
  const map: Record<string, string> = {
    'hãng công bố': 'manufacturer',
    'bên thứ ba': 'third_party',
    'ước lượng': 'estimate',
    'chưa xác minh': 'unverified',
  };
  return map[t.toLowerCase()] ?? t.toLowerCase();
}

export function vehicleRowOf(r: Record<string, string>): Record<string, unknown> {
  return compact({
    brand: textCell(r['brand']),
    model_name: textCell(r['model_name']),
    connector_type: connectorCell(r['connector_type']),
    battery_capacity_kwh: numberCell(r['battery_capacity_kwh']),
    rated_range_km: numberCell(r['rated_range_km']),
    max_dc_kw: numberCell(r['max_dc_kw']),
    max_ac_kw: numberCell(r['max_ac_kw']),
    ...(r['connector_mappings']?.trim()
      ? { connector_mappings: parseMappings(r['connector_mappings']) }
      : {}),
    spec_source: sourceCell(r['spec_source']),
    spec_source_url: textCell(r['spec_source_url']),
    spec_source_note: textCell(r['spec_source_note']),
    is_active: booleanCell(r['is_active']),
  });
}

export const vehicleCells = (m: AdminVehicleModel): (string | number | boolean | null)[] => [
  m.brand,
  m.model_name,
  m.connector_type,
  m.battery_capacity_kwh,
  m.rated_range_km,
  m.max_dc_kw,
  m.max_ac_kw,
  '',
  m.spec_source,
  m.spec_source_url,
  m.spec_source_note,
  m.is_active,
];

export const VEHICLE_IMPORT: CatalogImportSpec = {
  catalog: 'vehicle-models',
  title: 'Nhập mẫu xe từ file',
  columns: VEHICLE_COLUMNS,
  required: ['brand', 'model_name', 'connector_type', 'spec_source'],
  toRow: vehicleRowOf,
  templateName: 'mau-xe.csv',
  // One example row: replace it with real figures and a source before importing. To edit the
  // current catalog, use "Xuất danh sách" instead and import that file back.
  templateRows: [
    [
      'Hãng VD',
      'Mẫu xe VD',
      'ccs2',
      60,
      400,
      100,
      '',
      '',
      'unverified',
      '',
      'Dòng ví dụ: sửa hoặc xoá trước khi nhập',
      false,
    ],
  ],
};

function parseMappings(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
