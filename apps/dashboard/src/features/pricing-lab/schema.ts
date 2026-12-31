/**
 * T257 Pricing Lab draft form (D43: zod), the same rules as the CSMS draft routes: 1–24 bands,
 * band / HH:MM–HH:MM|24:00 / whole price 0–100 000 ₫ / at least one weekday, and on EACH weekday
 * the bands that apply cover 00:00–24:00 with no gap or overlap. Each problem shows on the row that
 * causes it and names the day. The old "Tạo biểu giá" form keeps its own schema
 * (`features/pricing/schema.ts`, one shared day).
 */
import { z } from 'zod';
import { BANDS, END_RE, START_RE } from '../pricing/schema';
import { MAX_PRICE_VND, weekdayIssues } from './model';

const priceText = z
  .string()
  .trim()
  .refine(
    (v) => /^\d+$/.test(v) && Number(v) <= MAX_PRICE_VND,
    'Giá là số nguyên từ 0 đến 100.000 ₫',
  );

export const labDraftSchema = z
  .object({
    effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Chọn ngày dự kiến áp dụng'),
    periods: z
      .array(
        z.object({
          band: z.enum(BANDS),
          time_start: z.string().trim().regex(START_RE, 'Giờ dạng HH:MM'),
          time_end: z.string().trim().regex(END_RE, 'Giờ dạng HH:MM hoặc 24:00'),
          price_per_kwh_vnd: priceText,
          days: z.array(z.number().int().min(1).max(7)).min(1, 'Chọn ít nhất một thứ'),
        }),
      )
      .min(1, 'Cần ít nhất một khung giờ')
      .max(24, 'Tối đa 24 khung giờ'),
  })
  .superRefine((v, ctx) => {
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
  });

export type LabDraftForm = z.input<typeof labDraftSchema>;
export type LabDraftValues = z.output<typeof labDraftSchema>;
