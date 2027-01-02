/**
 * QA-25 — Admin dựng trạm và trụ theo model cho đơn vị vận hành. Types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/admin-sites.ts (contract §3.2b).
 */
import type { ChargePointLifecycle } from './monitoring.js';
import type { SiteStatus } from './siteStatus.js';

/** One site in GET /api/admin/v1/sites (decommissioned charge points not counted). */
export interface AdminSite {
  site_id: string;
  site_code: string;
  site_name: string;
  operator_id: string;
  operator_name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  /** T224: Hoạt động / Tạm ngừng. */
  status: SiteStatus;
  /** T270: an Operator account runs the site (`sites.operator_user_id`). */
  has_operator: boolean;
  /** T246: that account; null = not assigned. */
  operator_user?: { id: string; full_name: string; email: string } | null;
  charge_points: number;
  in_service: number;
  awaiting_connection: number;
  models: { model_code: string; count: number }[];
  created_at: string;
}

/** GET /api/admin/v1/sites — filtered and paged on the server (T224). */
export interface AdminSiteList {
  items: AdminSite[];
  total: number;
  page: number;
  page_size: number;
}

/** T224: query of GET /api/admin/v1/sites; `q` matches code, name or address, marks ignored. */
export interface AdminSiteQuery {
  q?: string;
  status?: SiteStatus;
  has_operator?: boolean;
  operator_id?: string;
  page?: number;
  /** 1–500, default 50. */
  page_size?: number;
}

/** One line of the order: a catalog model and how many charge points of it (total ≤ 20). */
export interface ProvisionItem {
  model_code: string;
  count: number;
}

/** POST /api/admin/v1/sites */
export interface CreateSiteRequest {
  operator_id: number;
  /** Province first, upper case, e.g. HCM-TD-03 (≤ 20 characters). */
  site_code: string;
  site_name: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  charge_points?: ProvisionItem[];
}

/**
 * T207 — PATCH /api/admin/v1/sites/{id}: any non-empty subset. `site_code` and `operator_id` cannot be
 * changed (BR-P53, 400). latitude / longitude go together; null clears them (and `address`).
 * 200 = the updated AdminSite.
 */
export interface UpdateSiteRequest {
  site_name?: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** POST /api/admin/v1/sites/{id}/charge-points */
export interface AddSiteChargePointsRequest {
  charge_points: ProvisionItem[];
}

/**
 * A charge point just registered at the site (WF-05 option A): `registered`, no printed code and no
 * password yet. The Operator activates it on screen 19, which issues both (password shown once).
 */
export interface ProvisionedChargePoint {
  charge_point_id: string;
  serial_number: string;
  model_code: string;
  lifecycle: Extract<ChargePointLifecycle, 'registered'>;
}

/** 201 of both POST routes. */
export interface ProvisionSiteResult {
  site: AdminSite;
  created: boolean;
  charge_points: ProvisionedChargePoint[];
}

/** One Vietmap address suggestion (GET /admin/v1/places/autocomplete → `{ items }`). */
export interface AddressSuggestion {
  ref_id: string;
  display: string;
  name: string;
  address: string;
}

/** GET /admin/v1/places/resolve?ref_id=: the suggestion with its coordinates. */
export interface ResolvedPlace extends AddressSuggestion {
  latitude: number;
  longitude: number;
}
