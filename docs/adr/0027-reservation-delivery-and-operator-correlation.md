# ADR 0027 — Reservation uncertainty and correlated operational cancellation

Status: implemented locally in unmerged T238; compatible simulator/firmware required.

## Context

ReserveNow transport failure cannot prove the device rejected the reservation.
Generic OCPP CancelReservation and the old custom cancelled receipt carry no actor.
BR-P28 requires Operator cancellation without a fee, while driver fees must remain.

## Decision

Persist reserve delivery and both cancellation intents before dispatch. Retain
credit on unknown outcomes, serialize first pending cancellation intent, and use
the existing recovery scheduler for bounded DB-backed expiry without resending.
Operator alone uses PowerMe vendor DataTransfer Cancel with a UUID actionId,
booking number and gun, echoed in reply or the persistent custom Outcome receipt.
Only matching evidence permits operational free voiding; generic receipts cannot
be adopted as Operator evidence. No nonstandard field is added to standard OCPP.

Unconfirmed reserve expiry has no no-show fee. A pending/unknown operational
cancellation expires voided without fee with an explicit unconfirmed cause/result;
rejected/offline attempts retain normal fee policy. If standard CancelReservation
is Accepted but its timestamped receipt never arrives, expiry voids without a fee
instead of charging a no-show. A correlated cancellation receipt can be up to one
second behind the request clock. The stored occurrence cannot precede that request.
An arrived receipt opens the short session-link window from its occurrence time.
Never refund settled fees or regress terminal state. Actual charger status remains
authoritative for discovery.

## Consequences

Compatible simulator/firmware is required. Unsupported vendor/message is rejected;
bare Accepted is unknown. Unknown delivery survives restart and may hold credit
until expiry. The API supplies safe in-app message codes, not push delivery.
PIN appears only in a live create response and is not stored in plaintext.

## Alternatives

Release on timeout was rejected because it can double-spend credit for a delivered
reservation. Timestamp-only actor inference and generic cancellation fallback were
rejected because delayed driver receipts cannot establish Operator causality.
No new dependency or upstream source copy is required. See the task record for the
pinned SteVe/MicroOcpp comparison and focused verification.
