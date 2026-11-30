# Time-left phase 3 — Flutter payloads and presentation

Scope: existing mobile UI on the isolated feature branch, preserving backend WIP. No commit, push, PR, deployment, dependency change, provider call or financial/charging write. Branch matched freshly fetched origin/main at f928cce before the slice.

## Implementation

Shared pure Dart estimate types and optional JSON decoders preserve server source/target/quality/as-of. Invalid or future extensions fail independently of valid status/billing payloads. Time-left bounds are finite, nonnegative, ordered and multiples of five; fractional arrival bounds retain precision in domain and round outward only for display. Equal bounds have a single readable label. No raw basis/fallback codes or calibration warnings in product UI.

Station connectors/search hits and ChargeProgress carry typed estimates. withStartContext retains the same estimate object. All readouts default to a short summary plus chevron, with ≥48dp hit target and button/expanded/tap semantics. Source/as-of/occupancy appear only on expansion; the 80% milestone remains in the collapsed summary. Widget-owned disclosure state adds no request or timer. Discovery renders one labelled busy connector; detail retains per-connector evidence; suggestions preserve server ranking and distinguish structured arrival waits from old scalar waits with unknown source. Both active-progress layouts use the existing poll/refresh lifecycle. 80% is a battery milestone, never full charge/end/availability. No card-level request/timer or client money/ranking/ETA subtraction. Detail is a timestamped selected snapshot, refreshed by search/reselection.

## Changed files

Paths below are repository-relative; backend phase 2 WIP was preserved without code changes in this continuation.

- Shared models/decoding/UI: `apps/mobile/lib/core/domain/charging_estimate.dart`, `core/api/charging_estimate_json.dart`, `core/l10n/update_time.dart`, `core/widgets/charging_estimate_readout.dart` (the latter three under the same mobile lib root).
- Stations: domain `station.dart`/`station_discovery.dart`, data `api_station_repository.dart`, presentation `api_discovery_screen.dart`/`api_station_detail_screen.dart`/`api_suggestions_screen.dart`/`station_copy.dart` under `apps/mobile/lib/features/stations`.
- Charging: domain `charge_session.dart`, data `api_charge_session_repository.dart`, presentation `charge_session_readout.dart` under `apps/mobile/lib/features/charging`.
- Tests under `apps/mobile/test`: `time_left_test.dart`, `time_left_api_test.dart`, `driver_discovery_fixture.dart`, `driver_discovery_widget_test.dart`, `support/ui_consistency_fixture.dart`, `ui_consistency_test.dart`, `t146_session_widget_test.dart`. The shared reveal helper selects exactly one visible vertical scrollable; RFID assertions/timeouts and product billing behavior are unchanged.
- Capture: `apps/mobile/tool/capture_time_left_test.dart`.
- Canonical docs: mobile `README.md`, `docs/screens.md`, `docs/architecture.md`; repository `docs/requirements/report3-srs.md`, `docs/api/DRIVER-API-HOP-DONG.md`, `docs/api/driver-api.openapi.yaml`, `docs/adr/0023-time-left-arrival-wait.md`, and this report.

## Research and architecture

[Phase 1](mb-time-left-phase1.md#source-research-before-feature-code) records pinned evcc/SAP code/tests, license, security, fit and tradeoffs. Mobile reuses the existing Riverpod scoped-read/cancellation pattern and its pinned primary-source comparison in architecture.md. No upstream code copied or new package installed. PKG-3/CD-1/SD-1a/b interfaces and dependency direction remain. Generic ICT formatting moved to core; core widgets do not import feature presentation. Canonical screens.md/architecture.md, API/OpenAPI, SRS and ADR-0023 describe the extension.

## Verification

- Focused parser/domain/API/lifecycle/disclosure/discovery/UI regression group: **56 passed**. Tests cover finite/ordered/five-minute bounds, fractional arrival display, missing/null/invalid/future estimates, old-server unknown-source fallback, start-context preservation, no request on toggle, poll/hidden-route guards, default collapse, toggle semantics and VI/EN 320/390 × 100/200% layouts.
- Final UI capture: **8 cases passed, 64 PNGs**, four screens in collapsed/expanded state across the same eight language/size/scale profiles. Existing SDK fonts and brand assets loaded; representative VI 390/100% and EN 320/200% frames visually inspected. No estimate overflow observed; expanded content remains scrollable. Existing EN/200% bottom-tab label crowding is outside this slice; no unrelated redesign. Fixture keyboard is dismissed before capture, so these frames do not prove keyboard-visible submission.
- Final Flutter analysis: **no issues**. Format verification: **241 files, zero changes**.
- OpenAPI **0.24.0**, **491 local references resolved**; no dependency lockfile changes. Original checkout remained clean.

- Time-left/RFID unknown-label regression: **39 passed**. Time-left unknown wording is distinct from unavailable cost; no billing assertions were loosened.

- Full Flutter suite on the final product UI: **508 passed**. A subsequent test-helper-only change explicitly selects the visible vertical scrollable; **21 T146/RFID checks passed** afterward, including narrow RFID pending/posted, polling, cancellation and scope cases. Full suite was not repeated solely for that helper change.
- Latest analyzer/format verification after the helper correction is recorded in the mobile README; no product or billing changes accompanied it.

Portable commands are in mobile README. No real Vietmap calls or staging writes. Backend phase 2 checkpoint remains in its own report; mobile fixture checks do not re-prove PostgreSQL/CSMS integration. NFR-RES-03 70% coverage and staging p95 remain unmeasured. Station amount-mode canonical batch projection remains explicitly unsupported; endpoint/progress retain canonical cost support. No Android/iOS/native/hardware, live GPS or charging/payment effect claim.
