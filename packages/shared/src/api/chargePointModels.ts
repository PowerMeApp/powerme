/**
 * T173 — Ruihua charge point model catalog (Admin, migration 0039):
 *   GET   /api/admin/v1/charge-point-models[?active=true]  → { items: AdminChargePointModel[] }
 *   POST  /api/admin/v1/charge-point-models                ChargePointModelInput → 201
 *   PATCH /api/admin/v1/charge-point-models/{id}           Partial<ChargePointModelInput> → 200
 *   POST  /api/admin/v1/charge-point-models/import         see catalogImport.ts
 * A model used by a charge point (`in_use` > 0) only changes `is_active` and `specs`.
 */
import type { ConnectorType } from './onboarding.js';

/** One gun, in order: activation creates connector `no` with this type. */
export interface CatalogConnector {
  no: number;
  type: ConnectorType;
  max_current_a: number;
}

export interface ChargePointModelInput {
  code: string;
  vendor: string;
  series: string;
  /** PM-{display_prefix}-{tỉnh}-{nnnn}, 1–6 of [A-Z0-9]. */
  display_prefix: string;
  rated_power_kw: number;
  min_voltage_v: number;
  max_voltage_v: number;
  /** 1–8 guns; `no` is the position (1 through 8). */
  connectors: Omit<CatalogConnector, 'no'>[];
  /** Display-only catalogue extras. */
  specs?: Record<string, string>;
  is_active?: boolean;
}

export interface AdminChargePointModel {
  id: string;
  code: string;
  vendor: string;
  series: string;
  display_prefix: string;
  rated_power_kw: number;
  min_voltage_v: number;
  max_voltage_v: number;
  connectors: CatalogConnector[];
  /** Summaries kept for the driver app: gun 1 type, number of guns, largest current. */
  connector_type: ConnectorType;
  connector_count: number;
  max_current_a: number;
  specs: Record<string, string>;
  is_active: boolean;
  /** Charge points registered with this model (not decommissioned). */
  in_use: number;
  updated_at: string;
}
