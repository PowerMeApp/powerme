/**
 * Charge point registry (admin) — types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/charge-point-onboarding.ts (GET|POST /admin/v1/charge-points).
 */
import type { ChargePointLifecycle } from './monitoring.js';

/** One registered charge point; never carries a password or hash. */
export interface RegistryChargePoint {
  id: string;
  serial_number: string;
  display_code: string | null;
  model: string | null;
  /** Catalogue model; null for a charge point registered without one. */
  model_id: string | null;
  firmware_version: string | null;
  rated_power_kw: number | null;
  /** YYYY-MM-DD */
  warranty_until: string | null;
  lifecycle: ChargePointLifecycle;
  is_online: boolean;
  free_vend_tag: string | null;
  operator: { id: string; legal_name: string } | null;
  site: { id: string; site_code: string; site_name: string } | null;
  created_at: string;
}

/** GET /api/admin/v1/charge-points — newest first. */
export interface RegistryChargePointPage {
  items: RegistryChargePoint[];
  total: number;
  page: number;
  page_size: number;
}

/** POST /api/admin/v1/charge-points */
export interface RegisterDeviceRequest {
  serial_number: string;
  model_code: string;
  site_id: number;
}

export interface ChangeChargePointSiteRequest {
  site_id: number;
}

/**
 * PUT /api/admin/v1/charge-points/{id}/free-vend-tag (T196, UC-ADM-05): the idTag the charge point
 * sends for a free-vend session; `null` turns free vend off. Answers the RegistryChargePoint row.
 */
export interface FreeVendTagRequest {
  free_vend_tag: string | null;
}
