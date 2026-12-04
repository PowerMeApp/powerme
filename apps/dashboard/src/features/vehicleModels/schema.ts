/**
 * QA-24 form rules (zod, D43), the same as the CSMS: brand 1–60, model name 1–80, optional battery
 * (0, 1000] kWh, range integer (0, 2000] km, DC power (0, 1000] kW; an https link of at most 500
 * characters is required for manufacturer / third-party sources; note at most 300.
 */
import type { AdminVehicleModel, VehicleModelInput } from '@powerme/shared';
import { z } from 'zod';
import { CONNECTOR_TYPES } from '../chargePoints/onboardSchema';
import { SOURCE_NEEDS_URL } from './format';

export const SPEC_SOURCES = ['manufacturer', 'third_party', 'estimate', 'unverified'] as const;
export const MAX_URL = 500;
export const MAX_NOTE = 300;

const optionalNumber = (max: number, message: string, integer = false) =>
  z
    .string()
    .trim()
    .refine((v) => {
      if (v === '') return true;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 && n <= max && (!integer || Number.isInteger(n));
    }, message);

export const vehicleModelSchema = z
  .object({
    brand: z.string().trim().min(1, 'Nhập hãng xe').max(60, 'Hãng xe tối đa 60 ký tự'),
    model_name: z.string().trim().min(1, 'Nhập tên mẫu xe').max(80, 'Tên mẫu xe tối đa 80 ký tự'),
    connector_type: z.enum(CONNECTOR_TYPES),
    battery_capacity_kwh: optionalNumber(1000, 'Dung lượng pin phải lớn hơn 0 và tối đa 1000 kWh'),
    rated_range_km: optionalNumber(2000, 'Tầm đi là số nguyên lớn hơn 0, tối đa 2000 km', true),
    max_ac_kw: optionalNumber(1000, 'Công suất AC phải lớn hơn 0 và tối đa 1000 kW'),
    max_dc_kw: optionalNumber(1000, 'Công suất DC phải lớn hơn 0 và tối đa 1000 kW'),
    spec_source: z.enum(SPEC_SOURCES),
    spec_source_url: z
      .string()
      .trim()
      .max(MAX_URL, `Link nguồn tối đa ${MAX_URL} ký tự`)
      .refine(
        (v) => v === '' || /^https:\/\/\S+$/i.test(v),
        'Link nguồn phải bắt đầu bằng https://',
      ),
    spec_source_note: z.string().trim().max(MAX_NOTE, `Ghi chú tối đa ${MAX_NOTE} ký tự`),
    is_active: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (SOURCE_NEEDS_URL.has(v.spec_source) && v.spec_source_url === '')
      ctx.addIssue({
        code: 'custom',
        path: ['spec_source_url'],
        message: 'Nguồn hãng công bố hoặc bên thứ ba cần link nguồn (https)',
      });
  });

export type VehicleModelForm = z.input<typeof vehicleModelSchema>;
export type VehicleModelValues = z.output<typeof vehicleModelSchema>;

export const EMPTY_FORM: VehicleModelForm = {
  brand: '',
  model_name: '',
  connector_type: 'ccs2',
  battery_capacity_kwh: '',
  rated_range_km: '',
  max_dc_kw: '',
  max_ac_kw: '',
  spec_source: 'manufacturer',
  spec_source_url: '',
  spec_source_note: '',
  is_active: true,
};

const str = (n: number | null) => (n === null ? '' : String(n));

export const formOf = (m: AdminVehicleModel): VehicleModelForm => ({
  brand: m.brand,
  model_name: m.model_name,
  connector_type: m.connector_type,
  battery_capacity_kwh: str(m.battery_capacity_kwh),
  rated_range_km: str(m.rated_range_km),
  max_dc_kw: str(m.max_dc_kw),
  max_ac_kw: str(m.max_ac_kw),
  spec_source: m.spec_source,
  spec_source_url: m.spec_source_url ?? '',
  spec_source_note: m.spec_source_note ?? '',
  is_active: m.is_active,
});

const num = (v: string) => (v.trim() === '' ? null : Number(v));
const text = (v: string) => (v.trim() === '' ? null : v.trim());

/** Request body of a valid form: empty numbers and texts → null. */
export const inputOf = (v: VehicleModelValues): Required<VehicleModelInput> => ({
  brand: v.brand.trim(),
  model_name: v.model_name.trim(),
  connector_type: v.connector_type,
  battery_capacity_kwh: num(v.battery_capacity_kwh),
  rated_range_km: num(v.rated_range_km),
  max_dc_kw: num(v.max_dc_kw),
  max_ac_kw: num(v.max_ac_kw),
  spec_source: v.spec_source,
  spec_source_url: text(v.spec_source_url),
  spec_source_note: text(v.spec_source_note),
  is_active: v.is_active,
});

/** Only the fields that differ from the model being edited (the PATCH body). */
export function changedFields(
  m: AdminVehicleModel,
  next: Required<VehicleModelInput>,
): Partial<VehicleModelInput> {
  const before: Required<VehicleModelInput> = {
    brand: m.brand,
    model_name: m.model_name,
    connector_type: m.connector_type,
    battery_capacity_kwh: m.battery_capacity_kwh,
    rated_range_km: m.rated_range_km,
    max_dc_kw: m.max_dc_kw,
    max_ac_kw: m.max_ac_kw,
    spec_source: m.spec_source,
    spec_source_url: m.spec_source_url,
    spec_source_note: m.spec_source_note,
    is_active: m.is_active,
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(next) as (keyof VehicleModelInput)[])
    if (next[k] !== before[k]) out[k] = next[k];
  return out as Partial<VehicleModelInput>;
}
