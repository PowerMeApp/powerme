/**
 * Screen 28 form rules (FE-19, D43: zod), the same as the CSMS (`admin-user-actions.ts`): email
 * ≤ 254, full name 1–100, optional phone (the server normalises it), initial password 8–128; staff
 * need an Operator (ADR-0035: no Chức vụ any more), and a new staff account needs its site (T209/T210,
 * BR-P58: the API answers 400 without `site_id`); lock / unlock need a note of 1–500 characters.
 */
import { z } from 'zod';

const roleFields = {
  role: z.enum(['operator_staff', 'admin']),
  operator_id: z.string(),
};

/** Operator and staff role are required only for operator staff. */
function staffNeedsOperator(
  v: { role: 'operator_staff' | 'admin'; operator_id: string },
  ctx: z.RefinementCtx,
) {
  if (v.role === 'operator_staff' && !v.operator_id)
    ctx.addIssue({ code: 'custom', path: ['operator_id'], message: 'Chọn đơn vị vận hành' });
}

/** Fields of a new account, shared with the Operator account of "Tạo trạm" (T210). */
const accountFields = {
  email: z.string().trim().max(254, 'Tối đa 254 ký tự').email('Email không hợp lệ'),
  full_name: z.string().trim().min(1, 'Nhập họ tên').max(100, 'Tối đa 100 ký tự'),
  phone_number: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\+?[0-9 .()-]{9,20}$/.test(v), 'Số điện thoại không hợp lệ'),
  // ADR-0035: set by the Admin and emailed to the person with their name and role.
  initial_password: z
    .string()
    .max(128, 'Tối đa 128 ký tự')
    .refine((v) => [...v].length >= 10, 'Ít nhất 10 ký tự'),
};

/** ADR-0035: the signed-in master Admin's own password, asked again for actions on Admins. */
const reauth = { current_password: z.string().max(128) };
const needsReauth = (ctx: z.RefinementCtx) =>
  ctx.addIssue({
    code: 'custom',
    path: ['current_password'],
    message: 'Nhập mật khẩu của bạn để xác nhận',
  });

export const createUserSchema = z
  .object({
    ...accountFields,
    ...roleFields,
    ...reauth,
    site_id: z.string(),
  })
  .superRefine((v, ctx) => {
    staffNeedsOperator(v, ctx);
    if (v.role === 'operator_staff' && !v.site_id)
      ctx.addIssue({ code: 'custom', path: ['site_id'], message: 'Chọn trạm' });
    if (v.role === 'admin' && !v.current_password) needsReauth(ctx);
  });
export type CreateUserForm = z.input<typeof createUserSchema>;
export type CreateUserValues = z.output<typeof createUserSchema>;

/** T210: the one Operator account of a new site (the Operator is the site's). */
export const operatorAccountSchema = z.object(accountFields);
export type OperatorAccountForm = z.input<typeof operatorAccountSchema>;

/** `site_id` is only shown for operator staff: '' = not assigned (T210). */
export const editUserSchema = z.object({
  site_id: z.string(),
  full_name: z.string().trim().min(1, 'Nhập họ tên').max(100, 'Tối đa 100 ký tự'),
  phone_number: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\+?[0-9 .()-]{9,20}$/.test(v), 'Số điện thoại không hợp lệ'),
});
export type EditUserForm = z.input<typeof editUserSchema>;

/** The account is, or becomes, an Admin → the password is asked (ADR-0035). */
export const roleSchema = z
  .object({ ...roleFields, ...reauth, admin_before: z.boolean() })
  .superRefine((v, ctx) => {
    staffNeedsOperator(v, ctx);
    if ((v.admin_before || v.role === 'admin') && !v.current_password) needsReauth(ctx);
  });
export type RoleForm = z.input<typeof roleSchema>;
export type RoleValues = z.output<typeof roleSchema>;

export const noteSchema = z.object({
  note: z.string().trim().min(1, 'Nhập ghi chú').max(500, 'Tối đa 500 ký tự'),
});
export type NoteForm = z.input<typeof noteSchema>;

/** Lock / unlock: a note, plus the password when the account is an Admin (ADR-0035). */
export const lockSchema = z
  .object({
    note: z.string().trim().min(1, 'Nhập ghi chú').max(500, 'Tối đa 500 ký tự'),
    ...reauth,
    /** ADR-0035: locking / unlocking an Admin asks for the password. */
    admin_target: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.admin_target && !v.current_password) needsReauth(ctx);
  });

export type LockForm = z.input<typeof lockSchema>;
