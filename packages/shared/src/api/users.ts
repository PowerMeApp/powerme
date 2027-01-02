/**
 * User accounts (UC-ADM-01/02, screen 28, FE-19; driver picker of screen 30, T161) — types only,
 * snake_case as on the wire. Sources: apps/csms/src/operator-api/admin-users.ts (list) and
 * admin-user-actions.ts (create, edit, role, lock / unlock).
 */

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
  /** T209 → T270: preferred site (the default `X-Site-Id`); null = none / not staff. */
  site_id?: string | null;
  site_code?: string | null;
  /** T246: every site the account runs (`sites.operator_user_id`), by site code; [] = none. */
  sites?: AssignedSite[];
  created_at: string;
  /** ADR-0035: master Admin (manages the other Admins). Always false for non-Admins. */
  is_master?: boolean;
  /** ADR-0035: false = waiting for the first successful login (chờ kích hoạt). */
  activated?: boolean;
}

/** T246: one site an Operator account runs. */
export interface AssignedSite {
  site_id: string;
  site_code: string;
  site_name: string;
}

/** T246: a site in GET /api/admin/v1/site-assignments, with its Operator company. */
export interface AssignmentSite extends AssignedSite {
  operator_id: string;
  operator_name: string;
}

/** T246: an Operator account in GET /api/admin/v1/site-assignments with the sites it runs. */
export interface AssignmentOperator {
  operator_user_id: string;
  operator_id: string;
  operator_name: string;
  full_name: string;
  email: string;
  account_status: UserAccountStatus;
  operator_status: string;
  sites: AssignmentSite[];
}

/** T270 → T246: GET /api/admin/v1/site-assignments (UI-43). */
export interface SiteAssignmentList {
  operators: AssignmentOperator[];
  unassigned_sites: AssignmentSite[];
}

/** T270: PUT /api/admin/v1/sites/{id}/operator — `null` unassigns. */
export interface SiteAssignmentResult {
  site_id: string;
  operator_user_id: string | null;
}

/** T270: one row of GET /api/admin/v1/sites/{id}/assignment-events, newest first. */
export interface SiteAssignmentEvent {
  id: string;
  site_id: string;
  operator_user_id: string | null;
  /** T246: the account's name and email (null if it no longer exists). */
  operator_name: string | null;
  operator_email: string | null;
  actor_id: string;
  /** T246: the Admin who did it. */
  actor_name: string | null;
  action: 'assign' | 'unassign';
  created_at: string;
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
  /** ADR-0035: set by the Admin and emailed to the user in the welcome email (password policy). */
  initial_password: string;
  /** ADR-0035: required when creating an Admin (the master Admin's own password). */
  current_password?: string;
} & (
  | { role: 'admin' }
  | {
      role: 'operator_staff';
      /** Required without `site_id` (T246); with it, it must be the site's Operator. */
      operator_id?: string;
      /** T246: optional; sites are assigned on the Gán trạm screen (UI-43). */
      site_id?: string;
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
  { role: 'admin' } | { role: 'operator_staff'; operator_id: string; site_id?: string }
) & {
  /** ADR-0035: required when the account is, or becomes, an Admin. */
  current_password?: string;
};

/** POST /api/admin/v1/users/{id}/lock | unlock | close (T228: kept in `user_status_events`) */
export interface NoteRequest {
  note: string;
  /** ADR-0035: required to lock / unlock another Admin. */
  current_password?: string;
}

/** GET|PATCH /api/auth/v1/me (ADR-0035): the signed-in Admin or Operator staff. */
export interface MyProfile {
  user_id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  role: 'operator_staff' | 'admin';
  account_status: UserAccountStatus;
  created_at: string;
  is_master: boolean;
  /** T272: the password an Admin set must be changed before any other call. */
  password_change_required: boolean;
  operator?: { id: string; legal_name: string | null };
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
}

/**
 * POST /api/admin/v1/users/{id}/password-reset (T272): email the owner a one-time reset link.
 * Operator staff: any Admin; an Admin: the master only. Body `{}`.
 */
export interface SendResetLinkResponse {
  status: 'accepted';
}

/** GET /api/admin/v1/audit-events (ADR-0035, master Admin only). */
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
