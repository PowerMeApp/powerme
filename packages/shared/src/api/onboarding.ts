/**
 * Charge Point Onboarding (UC-OPS-01, screen 19, FE-02) — types only, snake_case as on the wire.
 * Sources: apps/csms/src/operator-api/operator-sites.ts (GET /operator/v1/sites) and
 * charge-point-onboarding.ts (POST /operator/v1/charge-points/{id}/activate, BE-44).
 */
import type { SiteStatus } from './siteStatus.js';

/** One Charging Station of the caller's Operator (OpenAPI `Site`). */
export interface Site {
  region_id?: string;
  id: string;
  site_code: string;
  site_name: string;
  address: string | null;
  /** T224: Hoạt động / Tạm ngừng. */
  status: SiteStatus;
  latitude: number | null;
  longitude: number | null;
}

/** GET /api/operator/v1/sites (OpenAPI `SitePage`). */
export interface SitePage {
  items: Site[];
  total: number;
  page: number;
  page_size: number;
}

export type ConnectorType = 'ccs2' | 'chademo' | 'gbt' | 'type2';

/** 201 — the password is shown once and never again (BR-P49). */
export interface OnboardResult {
  charge_point_id: string;
  display_code: string;
  lifecycle: 'awaiting_connection';
  ocpp_url: string;
  identity: string;
  password: string;
  /** QA-13: chỉ có khi môi trường có simulator (staging) — dashboard hiện nút "Nối bằng simulator". */
  simulator_available?: true;
  /** QA-16: có simulator → true khi simulator đã nhận trụ ở "Chờ kích hoạt" (không gửi mật khẩu). */
  simulator_pending?: boolean;
}

/** QA-13: POST /operator/v1/charge-points/{id}/simulator — 200. */
export interface SimulatorConnectResult {
  identity: string;
  /** Cấu hình gửi simulator, vd. "dc120:120/60". */
  spec: string;
}
