# ADR-0024 — Road-nearest suggestions without SoC

Status: accepted for local implementation by explicit user authorization, 29/11/2026.

## Context

Previously missing SoC returned a null charging estimate and a straight-line-compatible list. The user now requires actual road-distance selection while keeping privacy and bounded provider calls.

## Decision

Use explicit selection_mode=road_nearest independently of the SoC model. Before pagination, choose at most six compatible eligible stations by straight-line distance/ID after existing filters. Do not invent a radius when SoC and radius are absent; scope can be the full matching database. Route the complete shortlist through existing Vietmap/cache/deadline/budget guards after DB transaction release. Sort successful road summaries by distance, duration, ID; default/Flutter page size three, total at most six routed candidates.

Missing origin/consent or any incomplete route batch produces an explicit unavailable state, not a brief nearest fallback. SoC smart ordering is superseded by ADR-0025. Flutter requires mode plus provider provenance for Nearby by road; legacy responses remain unconfirmed compatible lists. Consent requires explicit submit; blank battery does not bypass it. Candidate policy lives behind a collapsed details arrow.

## Consequences and alternatives

No global nearest-road guarantee: a road-shorter station can lie outside the six straight-line candidates. Provider failure sacrifices availability of a nearest list to preserve truthful provenance; partial winners and hidden Haversine fallback were rejected. Unbounded per-station calls, new provider SDK and SoC/target assumptions for blank battery were rejected. No new dependency, migration or scheduler. Production latency/accuracy/quota remain unmeasured.

Pinned official source/test comparison and actual verification: [task report](../tasks/mb-road-nearest.md).

Current suggestion authority: [ADR-0025](0025-arrival-soc-optional-energy.md), replacing default target80/brief-road fallback with optional target_soc_percent (requires current SoC < target <=100, no default); active-session bulk80 remains unchanged.

## Review compatibility amendment — 30/11/2026

The PR298 review supersedes the strict missing-SoC/consent behavior above: ignore target_soc_percent when soc_percent is absent (old APKs send 80). Without route consent or origin, preserve the ordinary paginated discovery list; do not set road selection/provenance or call the provider. With consent and origin, incomplete routes still produce explicit unavailable. No default target is introduced for current-SoC requests.
