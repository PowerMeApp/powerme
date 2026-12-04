/**
 * T236 — "Xem đầy đủ" on the customer page. The CSMS masks a driver's name, email, phone, plates
 * and RFID UIDs everywhere; the full values come only from POST …/users/{id}/pii-reveal (Admin, with
 * a reason, logged). The page keeps them in React state only and never masks anything itself.
 */
import { z } from 'zod';
import type { PiiField, PiiReveal } from '@powerme/shared';

export const PII_FIELDS: [PiiField, string][] = [
  ['full_name', 'Họ tên'],
  ['email', 'Email'],
  ['phone_number', 'Số điện thoại'],
  ['plate_numbers', 'Biển số xe'],
  ['rfid_uids', 'UID thẻ RFID'],
];
export const PII_LABEL = Object.fromEntries(PII_FIELDS) as Record<PiiField, string>;

const REASON_MIN = 10;
const REASON_MAX = 500;

export const revealSchema = z.object({
  fields: z
    .array(z.enum(['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids']))
    .min(1, 'Chọn ít nhất một trường'),
  reason: z
    .string()
    .trim()
    .min(REASON_MIN, `Lý do ít nhất ${REASON_MIN} ký tự`)
    .max(REASON_MAX, `Tối đa ${REASON_MAX} ký tự`),
});
export type RevealForm = z.input<typeof revealSchema>;
export type RevealValues = z.output<typeof revealSchema>;

/** What the page shows in place of the masked strings; merged over earlier reveals. */
export interface Revealed {
  full_name?: string;
  email?: string;
  phone_number?: string | null;
  plates?: Record<string, string>;
  uids?: Record<string, string>;
}

export function mergeReveal(prev: Revealed | null, r: PiiReveal): Revealed {
  const next: Revealed = { ...prev };
  if (r.full_name !== undefined) next.full_name = r.full_name;
  if (r.email !== undefined) next.email = r.email;
  if (r.phone_number !== undefined) next.phone_number = r.phone_number;
  if (r.plate_numbers)
    next.plates = Object.fromEntries(r.plate_numbers.map((v) => [v.vehicle_id, v.plate_number]));
  if (r.rfid_uids)
    next.uids = Object.fromEntries(r.rfid_uids.map((c) => [c.card_id, c.card_identifier]));
  return next;
}
