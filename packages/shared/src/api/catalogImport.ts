/**
 * T173 — bulk import shared by the two Admin catalogs ("Model trụ" and "Mẫu xe"):
 *   POST /api/admin/v1/charge-point-models/import[?dry_run=1]  { rows: ChargePointModelInput[] }
 *   POST /api/admin/v1/vehicle-models/import[?dry_run=1]       { rows: VehicleModelInput[] }
 * `dry_run=1` validates and reports what each row would do, writing nothing. Without it the CSMS
 * writes every row in one transaction, or nothing (422 `import_invalid`) when any row has an error.
 */

/** What saving the row does: a new entry, a change to an existing one, or nothing. */
export type ImportAction = 'create' | 'update' | 'unchanged';

export interface ImportRowResult {
  /** 1-based position in `rows`. */
  row: number;
  /** `code` (charge point model) or "brand model_name" (vehicle model). */
  key: string;
  /** null when the row has errors. */
  action: ImportAction | null;
  /** Vietnamese messages; empty when the row is valid. */
  errors: string[];
}

export interface ImportResult {
  dry_run: boolean;
  rows: ImportRowResult[];
  created: number;
  updated: number;
  unchanged: number;
}
