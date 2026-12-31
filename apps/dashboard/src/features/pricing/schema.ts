/**
 * Screen 24 form rules (FE-06, D43: zod), the same as the CSMS (`tariff-plans.ts`).
 * Tariff plan: 1–24 periods of band / HH:MM–HH:MM|24:00 / price ≥ 0 / weekdays that on each weekday
 * cover the whole day with no gap or overlap (BR-P02, BR-P66).
 * Promotion: code A–Z 0–9 _ - (3–20), percent 0–100 or fixed VND ≥ 0, end after start.
 */
import { z } from 'zod';
import { weekdayIssues, type LabPeriodForm } from '../pricing-lab/model';
import { BANDS, END_RE, START_RE } from './bands';

const price = (message: string) =>
  z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v)), message);

const periodsSchema = z
  .array(
    z.object({
      band: z.enum(BANDS),
      time_start: z.string().trim().regex(START_RE, 'Giờ dạng HH:MM'),
      time_end: z.string().trim().regex(END_RE, 'Giờ dạng HH:MM hoặc 24:00'),
      price_per_kwh_vnd: price('Giá là số nguyên VND, không âm'),
      days: z.array(z.number().int().min(1).max(7)).min(1, 'Chọn ít nhất một thứ'),
    }),
  )
  .min(1, 'Cần ít nhất một khung giờ')
  .max(24, 'Tối đa 24 khung giờ');

/**
 * BR-P66: on each weekday the bands cover the whole day. Each problem is reported on the row that
 * causes it and names its weekday(s) when it is not on every day.
 */
export function checkWeekdays(
  v: { periods: readonly Pick<LabPeriodForm, 'time_start' | 'time_end' | 'days'>[] },
  ctx: z.RefinementCtx,
) {
  const byPath = new Map<string, { path: (string | number)[]; messages: string[] }>();
  for (const issue of weekdayIssues(v.periods)) {
    const path =
      issue.index === null ? ['periods', 'root'] : ['periods', issue.index, issue.field!];
    const key = path.join('.');
    const hit = byPath.get(key);
    if (hit) hit.messages.push(issue.message);
    else byPath.set(key, { path, messages: [issue.message] });
  }
  for (const { path, messages } of byPath.values())
    ctx.addIssue({ code: 'custom', path, message: messages.join('; ') });
}

/**
 * T210c "Tạo / Sửa biểu giá": a name, the bands, and (only when saving and applying at once) the
 * start date. Same name rule as the CSMS: 1–80 characters after trimming.
 */
export const tariffPlanSchema = z
  .object({
    /** Earliest day depends on the scope (site: tomorrow, default: today); checked in the sheet. */
    effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Chọn ngày áp dụng'),
    periods: periodsSchema,
  })
  .superRefine(checkWeekdays);

export type TariffPlanForm = z.input<typeof tariffPlanSchema>;
export type TariffPlanValues = z.output<typeof tariffPlanSchema>;

export const promotionSchema = z
  .object({
    promotion_code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9_-]{3,20}$/, 'Mã 3–20 ký tự: chữ in hoa, số, _ -'),
    discount_type: z.enum(['percent', 'fixed_vnd']),
    discount_value: price('Giá trị là số nguyên, không âm'),
    valid_from: z.string().min(1, 'Chọn thời điểm bắt đầu'),
    valid_to: z.string().min(1, 'Chọn thời điểm kết thúc'),
  })
  .superRefine((v, ctx) => {
    if (v.discount_type === 'percent' && Number(v.discount_value) > 100)
      ctx.addIssue({ code: 'custom', path: ['discount_value'], message: 'Phần trăm từ 0 đến 100' });
    if (v.valid_from && v.valid_to && new Date(v.valid_to) <= new Date(v.valid_from))
      ctx.addIssue({ code: 'custom', path: ['valid_to'], message: 'Kết thúc phải sau bắt đầu' });
  });

export type PromotionForm = z.input<typeof promotionSchema>;
export type PromotionValues = z.output<typeof promotionSchema>;
