# ADR-0026 — Site price schedule overrides the Operator default

| | |
|---|---|
| Status | Accepted (Ân, 02/12/2026); built by QA-29 (#341, Trí) and T209 (Ân) |
| Date | 02/12/2026 |
| Decided by | WP1 (Ân); code WP2 (Trí, QA-29) |
| Related | BR-P02, BR-P18, BR-P45, BR-P58, T209, QA-29, migrations 0040 and 0041, ADR-0013 |

## Context

Before 02/12/2026 a price schedule (3 time bands, `tariff_periods`) belonged to an Operator and priced
every site of that Operator. Operators run sites in different areas with different costs, and T209
(BR-P58) gives each site exactly one Operator account that works only on that site. A single price per
Operator no longer fits either fact.

## Decision

1. `tariff_periods.site_id` (migration 0040): NULL = the Operator default schedule; set = that site's own
   schedule.
2. **Site overrides company:** on a Vietnam calendar day, a site is priced with its own schedule if one
   is in force that day, else with the Operator default. One rule (`sessions/tariff-scope.ts`
   `tariffScope`) is used by the driver price preview and station search, the start reserve, the RFID
   credit protection, settlement (`tariffWindows`) and time-left.
3. A site's own schedule starts tomorrow at the earliest, so the price of a day that is already running
   never changes.
4. **Who writes (T209):** the site's Operator account writes only its own site
   (`PUT /api/operator/v1/tariffs?site_id=<own site>`; another site 404, no `site_id` 400
   `site_id_required`). The Admin writes the Operator default and any site
   (`/api/admin/v1/operators/{id}/tariffs[?site_id=]`).
5. Promotions stay per Operator: Operator accounts read them, only the Admin writes them. Per-site
   promotions are not built.

## Consequences

**Gains:**

- Each site can price for its area; sites without their own schedule keep the default unchanged
  (no backfill, old rows stay `site_id` NULL).
- The preview, the reserve and the settlement use the same rule, so the shown maximum price still
  equals the price used to reserve credit (BR-P18).

**Costs:**

- The rule adds a `NOT EXISTS` sub-query to every tariff lookup.
- No DB check that `site_id` belongs to the row's `operator_id`; the API keeps it.
- The dashboard pricing screen still offers Operators an edit of the default, which now answers 400
  (dashboard follow-up T210, Nghĩa).

## Options considered and rejected

| Option | Why rejected |
|---|---|
| Keep one schedule per Operator | Does not fit sites in different areas (Ân 02/12) |
| Only per-site schedules, no default | Every new site would need a schedule before it could charge |
| Mix site and default bands on one day | Hard to explain to drivers; a day uses one schedule |
| Per-site promotions now | Needs a migration and promotion rules that were not applied in money then (K6, closed by ADR-0038); left out |
