/**
 * User accounts (UC-ADM-01/02, screen 28, FE-19; driver picker of screen 30, T161) — types only,
 * snake_case as on the wire. Sources: apps/csms/src/operator-api/admin-users.ts (list) and
 * admin-user-actions.ts (create, edit, role, lock / unlock).
 */
import type { StaffRole } from './auth.js';

export type UserAccountStatus = 'active' | 'suspended' | 'closed';

/** One row of GET /api/admin/v1/users (OpenAPI `UserAccount`). */
export interface UserAccount {
  id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  role: 'driver' | 'operator_staff' | 'admin';
  account_status: UserAccountStatus;
  operator: { id: string; legal_name: string } | null;
  staff_role: 'manager' | 'technician' | null;
  /** T209 (BR-P58): site of an operator_staff account; null = not assigned / not staff. */
  site_id?: string | null;
  site_code?: string | null;
  created_at: string;
  /** ADR-0034: master Admin (manages the other Admins). Always false for non-Admins. */
  is_master?: boolean;
  /** ADR-0034: false = invited, no password yet. */
  password_set?: boolean;
}

/** GET /api/admin/v1/users (OpenAPI `UserAccountPage`). */
export interface UserAccountPage {
  items: UserAccount[];
  total: number;
  page: number;
  page_size: number;
}

export type UserRole = UserAccount['role'];

/** GET /api/admin/v1/users filters; omitted = all. `q`: name / email contains, or phone equals. */
export interface UserQuery {
  /** T228: `staff_all` = operator_staff or admin (the staff screen). */
  role?: UserRole | 'staff_all';
  account_status?: UserAccountStatus;
  operator_id?: string;
  q?: string;
}

/** POST /api/admin/v1/users — staff or admin only (drivers sign up themselves, BR-P05). */
export type CreateStaffUserRequest = {
  email: string;
  full_name: string;
  phone_number?: string | null;
  /** ADR-0034: optional; without it the account gets an invite email to set its own password. */
  initial_password?: string;
  /** ADR-0034: required when creating an Admin (the master Admin's own password). */
  current_password?: string;
} & (
  | { role: 'admin' }
  | {
      role: 'operator_staff';
      operator_id: string;
      staff_role: StaffRole;
      /** T209 (BR-P58): required for operator_staff (400 without it); the account is the site's. */
      site_id: string;
    }
);

/** PATCH /api/admin/v1/users/{id} — at least one field; `phone_number: null` clears it. */
export interface UpdateUserRequest {
  full_name?: string;
  phone_number?: string | null;
  /** T209: assign / move (id) or clear (null) the site of an operator_staff account. */
  site_id?: string | null;
  current_password?: string;
}

/** PUT /api/admin/v1/users/{id}/role */
export type SetRoleRequest = (
  | { role: 'admin' }
  | { role: 'operator_staff'; operator_id: string; staff_role: StaffRole; site_id?: string }
) & {
  /** ADR-0034: required when the account is, or becomes, an Admin. */
  current_password?: string;
};

/** POST /api/admin/v1/users/{id}/lock | unlock | close (T228: kept in `user_status_events`) */
export interface NoteRequest {
  note: string;
  /** ADR-0034: required to lock / unlock another Admin. */
  current_password?: string;
}

/** PUT /api/admin/v1/users/{id}/master (ADR-0034, master Admin only). */
export interface SetMasterRequest {
  is_master: boolean;
  current_password: string;
}

/** GET|PATCH /api/auth/v1/me (ADR-0034): the signed-in Admin or Operator staff. */
export interface MyProfile {
  user_id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  role: 'operator_staff' | 'admin';
  account_status: UserAccountStatus;
  created_at: string;
  is_master: boolean;
  operator?: { id: string; legal_name: string | null };
  staff_role?: StaffRole | null;
  /** Stations this Operator staff may work on. */
  sites?: { id: string; site_code: string; site_name: string }[];
  current_site_id?: string | null;
}

export interface UpdateMyProfileRequest {
  full_name?: string;
  phone_number?: string | null;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
}

/** PUT /api/auth/v1/me/password → a new token pair (every other session is signed out). */
export interface TokenPair {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
}

export interface ResetPasswordRequest {
  token: string;
  new_password: string;
}

export interface ResetPasswordResponse {
  status: 'password_set';
  email: string;
  /** true = first password, set from an invite. */
  invite: boolean;
}

/** GET /api/admin/v1/audit-events (ADR-0034, master Admin only). */
export interface AuditEvent {
  id: string;
  action: string;
  detail: Record<string, string | number | boolean | null>;
  ip: string | null;
  created_at: string;
  actor: { id: string; email: string | null; role: string } | null;
  target: { id: string; email: string | null; role: string } | null;
}

export interface AuditEventPage {
  items: AuditEvent[];
  total: number;
  page: number;
  page_size: number;
}
