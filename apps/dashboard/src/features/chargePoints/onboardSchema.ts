/**
 * Screen 19 form rules (FE-02, D43: zod), the same as the CSMS (`parseOnboardBody` and
 * `ChargePointOnboardingService.validateConnectors`): serial 3–25 of [A-Za-z0-9._-] after trimming,
 * one of the Operator's stations, 1–8 connectors with unique physical IDs, optional power in kW.
 */
import { z } from 'zod';
import { MAX_CONNECTORS_PER_CP } from './connectorPolicy';

/** OCPP identity = Basic-auth user name (`serialField` in console.router.ts). */
export const SERIAL_RE = /^[A-Za-z0-9._-]{3,25}$/;
/** numeric(7, 2) columns (rated_power_kw, max_power_kw). */
export const MAX_KW = 99_999.99;

export const serialField = z
  .string()
  .trim()
  .regex(SERIAL_RE, 'Số seri 3–25 ký tự: chữ, số, dấu . _ -');

/** Optional kW as typed: empty, or a number above 0 and at most MAX_KW. */
export const optionalKw = (message: string) =>
  z
    .string()
    .trim()
    .refine((v) => {
      if (v === '') return true;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 && n <= MAX_KW;
    }, message);

export const CONNECTOR_TYPES = ['ccs2', 'chademo', 'gbt', 'type2'] as const;

/** Tên loại đầu nối trên màn 19 và hộp thoại sửa thông số (QA-23). */
export const CONNECTOR_LABEL: Record<(typeof CONNECTOR_TYPES)[number], string> = {
  ccs2: 'CCS2',
  chademo: 'CHAdeMO',
  gbt: 'GB/T',
  type2: 'Loại 2 (châu Âu)',
};

export const connectorNoSchema = z.number().int().min(1).max(MAX_CONNECTORS_PER_CP);

export const connectorListSchema = z
  .array(
    z.object({
      connector_no: connectorNoSchema,
      connector_type: z.enum(CONNECTOR_TYPES),
      max_power_kw: optionalKw('Công suất phải lớn hơn 0 kW'),
    }),
  )
  .min(1, 'Trụ có ít nhất 1 súng')
  .max(MAX_CONNECTORS_PER_CP, `Trụ có tối đa ${MAX_CONNECTORS_PER_CP} súng`)
  .superRefine((connectors, ctx) => {
    const seen = new Set<number>();
    connectors.forEach((c, i) => {
      if (seen.has(c.connector_no))
        ctx.addIssue({
          code: 'custom',
          path: [i, 'connector_no'],
          message: 'Số súng không được trùng',
        });
      seen.add(c.connector_no);
    });
  });

export const onboardSchema = z.object({
  serial_number: serialField,
  site_id: z.string().min(1, 'Chọn một trạm sạc'),
  connectors: connectorListSchema,
});

export type OnboardForm = z.input<typeof onboardSchema>;
export type OnboardValues = z.output<typeof onboardSchema>;
