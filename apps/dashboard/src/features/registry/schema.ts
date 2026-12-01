/**
 * Screen 29 "Đăng ký trụ" form rules (FE-15, D43: zod), the same as the CSMS (`parseRegisterBody`):
 * serial 3–25 of [A-Za-z0-9._-] after trimming, optional model of at most 20 characters, optional
 * rated power in kW.
 */
import { z } from 'zod';
import { serialField } from '../chargePoints/onboardSchema';
export const registerSchema = z.object({
  serial_number: serialField,
  model_code: z.string().min(1, 'Chọn model Ruihua'),
  site_id: z.string().regex(/^[1-9][0-9]*$/, 'Chọn trạm được giao'),
});
export type RegisterForm = z.input<typeof registerSchema>;
export type RegisterValues = z.output<typeof registerSchema>;
