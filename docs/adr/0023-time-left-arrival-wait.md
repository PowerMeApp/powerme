# ADR-0023 — Structured estimates and arrival wait

Status: accepted for local implementation by explicit user instruction, 29/11/2026.
Related: SRS §3.7, BR-P32/P40/P41, ADR-0015/0017, Driver API §3/20.

## Context

SRS's previous suggestion paragraph retained fixed wait 0/5/30 and deferred session wait after MVP.
The user now authorizes the extension. Time-left was a planned contract; QA-18 supplies battery and
capability evidence, while session limits, receipt clocks and history already exist.

## Decision

Use a shared pure estimator and read-only endpoint/progress service. All estimates carry kind,
target, timestamp, range and quality. Ranges are outward-rounded, uncalibrated and never promises.
The generic DC constant-to-80 branch is a bulk_soc milestone, not a full-charge endpoint. Full taper
to 100% remains unsupported; missing data falls through with explicit reasons. Canonical tariff and
remaining budget govern money projections; no flat-rate substitute across tariff changes.

Station search uses four set queries over the complete candidate set: metadata, recent valid history,
recent telemetry and cumulative energy aggregates. It supports guarded single-epoch energy, timed,
SoC milestone and history; canonical cost batch is explicitly unavailable. Calling the single billing
reader once per candidate was rejected. Full cost support remains in endpoint/progress.

Only usable target=charging_end can reduce arrival wait: max(0,range-ETA). Keep brief sources for
bulk_soc/unknown/Finishing. Select the best connector both initially and after road ETA; legacy
est_wait_min is the upper bound. A zero estimate does not alter Available or imply unplugging.
Preserve reach, consent, shortlist/provider budget, cache/deadline and fallback behavior.

## Consequences and alternatives

No dependencies, migration, financial mutation, background scheduler or client ranking math.
History survivor conditioning is explicit and may bias estimates; NFR coverage remains unmeasured.
Four queries do not imply constant row cost: history windows and cumulative meter aggregates can
read large sets. Existing session/meter indexes are reused; synthetic EXPLAIN is local evidence only.
Production cardinality/index tuning and staging p95 remain pending.

Rejected: arbitrary ±20% ranges; simulated manufacturer curves; 80% milestone as connector-free;
client countdowns; hidden 0/5/30 masquerading as measured history; per-candidate canonical billing I/O.


## Flutter boundary

Pure Dart estimate types and shared optional decoders carry source/target/quality/as-of. Invalid or
future estimate extensions degrade to unknown without discarding valid status/billing payloads.
Time-left uses five-minute bounds; fractional waits round outward only for display. Old scalar waits
retain an explicit unknown-source label on expansion. User-approved mobile UX defaults to a short
summary plus chevron (≥48dp, button/expanded/tap semantics); source/as-of/occupancy expand on tap.
The 80% milestone remains visible when collapsed. A list shows one labelled busy connector; detail
uses the selected timestamped snapshot, and both progress layouts use existing scoped polling.
No per-card network/timer, client countdown or rank/money calculation. Generic date formatting lives
in core; shared widgets do not import feature presentation. Calibration limits stay in docs.
Mobile fixture evidence and pending native/staging/NFR checks are recorded in the phase 3 report.

Current suggestion authority: [ADR-0025](0025-arrival-soc-optional-energy.md), replacing default target80/brief-road fallback with optional target_soc_percent (requires current SoC < target <=100, no default); active-session bulk80 remains unchanged.

Split boundary: this slice supplies tested batch/wait helpers. Discovery wiring and ranking land in stacked PR2; mobile consumers land in PR3. Historical validation below describes the aggregate source PR, not fresh checks of this intermediate slice. Requirements approval remains pending An.
