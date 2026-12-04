/**
 * T173 "Model trụ" form rules (zod, D43), the same as the CSMS (`admin-charge-point-models.ts`,
 * `checkModel`): code 2–20 of [A-Za-z0-9._-], vendor ≤ 20, series ≤ 10, printed-code prefix 1–6 of
 * [A-Z0-9], power > 0 kW, min voltage < max voltage (whole volts ≤ 2000), 1–8 guns each with a type
 * and a whole current > 0 A, at most 20 "name: value" extras.
 */
import type { AdminChargePointModel, ChargePointModelInput } from '@powerme/shared';
import { z } from 'zod';
import { MAX_CONNECTORS_PER_CP } from '../chargePoints/connectorPolicy';
import { CONNECTOR_TYPES } from '../chargePoints/onboardSchema';

export const MAX_SPECS = 20;

const positive = (message: string, integer: boolean, max: number) =>
  z
    .string()
    .trim()
    .refine((v) => {
      const n = Number(v.replace(',', '.'));
      return (
        v !== '' && Number.isFinite(n) && n > 0 && n <= max && (!integer || Number.isInteger(n))
      );
    }, message);

/** "Cấp bảo vệ: IP55" lines → object; null when a line has no ":" or there are too many. */
export function parseSpecs(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i <= 0) return null;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (!k || k.length > 40 || v.length > 200) return null;
    out[k] = v;
  }
  return Object.keys(out).length > MAX_SPECS ? null : out;
}

export const specsText = (specs: Record<string, string>) =>
  Object.entries(specs)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

export const modelSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{2,20}$/, 'Mã model 2–20 ký tự chữ, số, ".", "_" hoặc "-"'),
    vendor: z.string().trim().min(1, 'Nhập hãng').max(20, 'Hãng tối đa 20 ký tự'),
    series: z.string().trim().min(1, 'Nhập dòng máy').max(10, 'Dòng máy tối đa 10 ký tự'),
    display_prefix: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{1,6}$/, 'Tiền tố 1–6 ký tự viết HOA hoặc số'),
    rated_power_kw: positive('Công suất phải lớn hơn 0 kW', false, 10000),
    min_voltage_v: positive('Điện áp là số nguyên từ 1 đến 2000 V', true, 2000),
    max_voltage_v: positive('Điện áp là số nguyên từ 1 đến 2000 V', true, 2000),
    guns: z
      .array(
        z.object({
          type: z.enum(CONNECTOR_TYPES),
          max_current_a: positive('Dòng tối đa là số nguyên lớn hơn 0 A', true, 2000),
        }),
      )
      .min(1, 'Model có ít nhất 1 súng')
      .max(MAX_CONNECTORS_PER_CP, `Model có tối đa ${MAX_CONNECTORS_PER_CP} súng`),
    specs: z
      .string()
      .refine(
        (v) => parseSpecs(v) !== null,
        `Mỗi dòng dạng "Tên: giá trị", tối đa ${MAX_SPECS} dòng`,
      ),
    is_active: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const lo = Number(v.min_voltage_v);
    const hi = Number(v.max_voltage_v);
    if (lo > 0 && hi > 0 && lo >= hi)
      ctx.addIssue({
        code: 'custom',
        path: ['max_voltage_v'],
        message: 'Điện áp cao nhất phải lớn hơn thấp nhất',
      });
  });

export type ModelForm = z.input<typeof modelSchema>;
export type ModelValues = z.output<typeof modelSchema>;

export const EMPTY_MODEL: ModelForm = {
  code: '',
  vendor: 'Ruihua',
  series: '',
  display_prefix: '',
  rated_power_kw: '',
  min_voltage_v: '',
  max_voltage_v: '',
  guns: [{ type: 'ccs2', max_current_a: '' }],
  specs: '',
  is_active: true,
};

export const modelFormOf = (m: AdminChargePointModel): ModelForm => ({
  code: m.code,
  vendor: m.vendor,
  series: m.series,
  display_prefix: m.display_prefix,
  rated_power_kw: String(m.rated_power_kw),
  min_voltage_v: String(m.min_voltage_v),
  max_voltage_v: String(m.max_voltage_v),
  guns: m.connectors.map((g) => ({ type: g.type, max_current_a: String(g.max_current_a) })),
  specs: specsText(m.specs),
  is_active: m.is_active,
});

const n = (v: string) => Number(v.trim().replace(',', '.'));

/** Request body of a valid form. */
export const modelInputOf = (v: ModelValues): Required<ChargePointModelInput> => ({
  code: v.code.trim(),
  vendor: v.vendor.trim(),
  series: v.series.trim(),
  display_prefix: v.display_prefix.trim(),
  rated_power_kw: n(v.rated_power_kw),
  min_voltage_v: n(v.min_voltage_v),
  max_voltage_v: n(v.max_voltage_v),
  connectors: v.guns.map((g) => ({ type: g.type, max_current_a: n(g.max_current_a) })),
  specs: parseSpecs(v.specs) ?? {},
  is_active: v.is_active,
});

/** Only the fields that differ from the model being edited (the PATCH body). */
export function changedModelFields(
  m: AdminChargePointModel,
  next: Required<ChargePointModelInput>,
): Partial<ChargePointModelInput> {
  const before: Required<ChargePointModelInput> = {
    code: m.code,
    vendor: m.vendor,
    series: m.series,
    display_prefix: m.display_prefix,
    rated_power_kw: m.rated_power_kw,
    min_voltage_v: m.min_voltage_v,
    max_voltage_v: m.max_voltage_v,
    connectors: m.connectors.map((g) => ({ type: g.type, max_current_a: g.max_current_a })),
    specs: m.specs,
    is_active: m.is_active,
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(next) as (keyof ChargePointModelInput)[])
    if (JSON.stringify(next[k]) !== JSON.stringify(before[k])) out[k] = next[k];
  return out as Partial<ChargePointModelInput>;
}
