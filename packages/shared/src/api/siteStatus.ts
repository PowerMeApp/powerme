/**
 * T224 — trạm Hoạt động / Tạm ngừng, lịch sử trạng thái và sự cố của cả trạm (Admin và Operator).
 * Types only, snake_case as on the wire. Source: apps/csms/src/operator-api/site-status.ts.
 */
import type { FaultKind, FaultListStatus, FaultSeverity, FaultStatus } from './faults.js';
import type { AvailabilityWarningCode } from './chargePointHistory.js';

/** `sites.status`: reversible, a site is never deleted (history and revenue stay). */
export type SiteStatus = 'active' | 'suspended';
export type SiteStatusAction = 'suspend' | 'resume';

/** POST /api/{admin|operator}/v1/sites/{id}/suspend | resume — reason 1–500 characters. */
export interface SiteStatusRequest {
  reason: string;
}

/** One row of GET …/sites/{id}/status-events (newest first). */
export interface SiteStatusEvent {
  id: string;
  from_status: SiteStatus;
  to_status: SiteStatus;
  actor_user_id: string;
  actor_name: string;
  actor_email: string;
  reason: string;
  at: string;
}

export interface SiteStatusEventList {
  items: SiteStatusEvent[];
}

/**
 * 200 of suspend / resume. Errors: 400 `invalid_input` (reason), 404 `site_not_found`,
 * 409 `site_already_suspended` | `site_already_active` | `site_has_running_session`.
 */
export interface SiteStatusResult {
  site_id: string;
  status: SiteStatus;
  event: SiteStatusEvent;
  /** The site changed, but one or more charge points did not confirm the OCPP command. */
  warnings?: AvailabilityWarningCode[];
}

/** One FaultEvent of GET …/sites/{id}/faults (any charge point of the site, newest first). */
export interface SiteFault {
  id: string;
  event_no: number;
  kind: FaultKind;
  charge_point_id: string;
  charge_point_serial: string;
  display_code: string | null;
  /** 0 = whole charge point; null = unknown connector. */
  connector_no: number | null;
  error_code: string | null;
  severity: FaultSeverity;
  hint: string;
  status: FaultStatus;
  raised_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  report_count: number;
}

/** Query of GET …/sites/{id}/faults; `from` / `to` are Vietnam days (YYYY-MM-DD), both included. */
export interface SiteFaultQuery {
  status?: FaultListStatus;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface SiteFaultList {
  items: SiteFault[];
  total: number;
  page: number;
  page_size: number;
}
