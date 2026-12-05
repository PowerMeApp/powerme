# T238 — booking dashboard

## Routes and permissions

| Area     | List                     | Detail                           | Permissions                                                   |
| -------- | ------------------------ | -------------------------------- | ------------------------------------------------------------- |
| Operator | `/operator/reservations` | `/operator/reservations/:number` | Assigned-site reads, operational notes, cancellation requests |
| Admin    | `/admin/reservations`    | `/admin/reservations/:number`    | Platform reads and operational notes; no cancellation         |

The implementation follows [the T238 API contract](../../docs/api/OPERATOR-ADMIN-API-HOP-DONG.md),
[OpenAPI](../../docs/api/operator-admin-api.openapi.yaml), and the implemented reservation handlers
and services. It reuses AppShell, role guards, FilterBar, DataTable, Pager, DetailTabs and ConfirmDialog.
Lists and all five related collections use server filters and pagination rather than detail previews.
Admin starts with a server-searched, paginated site chooser; clicking a site name scopes booking pages by site_id. The chooser lists accessible sites, including those without bookings. The breadcrumb returns to its search/page. Booking rows link human CP display codes directly to existing CP details via the additive charge_point_id projection; older responses without it remain plain text. Driver filtering uses actual IDs. Booking creation remains driver-only.
Credentials, PINs and unsupported driver-name searches are not exposed.

## Business states and consistency

- `fulfilled` means “Đã xác nhận tới trạm”, not charging completed. Delivery uncertainty and booking
  status remain distinct. Missing history is reported without fabricated records.
- Notes use PATCH `{operational_note,note_version}`. A version conflict preserves the draft and
  requires explicit rebase onto the latest version before saving.
- Operator cancellation uses POST `{reason}` with a stable intent key. Pending or uncertain results
  trigger GET reconciliation, never blind resend or a refund claim. A previous rejected receipt
  cannot unlock an uncertain newer attempt. Only definite rejection/offline permits another attempt,
  preserving the recorded reason.
- Read 403/404 removes stale detail; other refresh errors remove mutation controls. Cache scope uses
  user/operator/site identity, not access tokens. Booking polling pauses while hidden or unfocused.

## Design references

Approved private Stitch project `2972956355431721518`, session `14827339476768103144`:

- List image: `projects/2972956355431721518/files/50fb6b89ced2441daa997c61c62f6b29`.
- Detail/cancellation thumbnail: `projects/2972956355431721518/files/3320f112592d405391821d3f96c8ead7`.

These identify image resources, not full-screen IDs. The layout and modal structure were adapted
using existing PowerMe assets, Inter, dark tokens, teal and gold.

## Source research

Official maintained source reviewed on 2026-12-04:

- [RTK Query polling middleware](https://raw.githubusercontent.com/reduxjs/redux-toolkit/master/packages/toolkit/src/query/core/buildMiddleware/polling.ts).
- [RTK Query polling tests](https://raw.githubusercontent.com/reduxjs/redux-toolkit/master/packages/toolkit/src/query/tests/polling.test.tsx).
- [RTK Query tag invalidation](https://raw.githubusercontent.com/reduxjs/redux-toolkit/master/packages/toolkit/src/query/core/buildMiddleware/invalidationByTags.ts).
- [Redux Toolkit MIT license](https://raw.githubusercontent.com/reduxjs/redux-toolkit/master/LICENSE).
- [Mantine Modal source](https://raw.githubusercontent.com/mantinedev/mantine/master/packages/@mantine/core/src/components/Modal/Modal.tsx)
  and [MIT license](https://github.com/mantinedev/mantine/blob/master/LICENSE).

The URLs reference moving `master` branches; no commit SHA was recorded. Existing RTK Query was
selected over manual fetch/setInterval because it fits the authenticated store, centralizes API
errors and supports scoped invalidation without new dependencies. It still requires careful cache
identity and polling lifecycle; server authorization and idempotency remain authoritative. Local
visibility/focus gating avoids introducing global listeners across stores. Reusing ConfirmDialog
retains the established modal/focus behavior and reduces custom maintenance. Mantine's remote test
source was unavailable. No external source code was copied or executed for research.

## Validation

Dependencies restored from the committed lockfile with lifecycle scripts disabled; no manifest or
lockfile version changes. Verified environment: Node 24.22.1, Mantine 9.8.2, Redux Toolkit 2.15.0,
React 19.3.1, Vitest 5.1.2 and TypeScript 5.9.3.

Portable commands, with Node/npm on PATH:

```sh
# Repository root
npm ci --ignore-scripts --no-audit --no-fund
node node_modules/typescript/bin/tsc --noEmit -p apps/dashboard/tsconfig.json
npm run build -w @powerme/dashboard

# apps/dashboard
node ../../node_modules/vitest/vitest.mjs run test/reservations.test.tsx --reporter=dot
```

| Check                                       | Observed result              |
| ------------------------------------------- | ---------------------------- |
| Focused booking tests                       | 21 passed, 0 failed; exit 0  |
| Dashboard typecheck                         | Exit 0                       |
| Production build                            | Exit 0; large-chunk warnings |
| Changed-file formatting and diff whitespace | Passed                       |

Regression coverage includes role scope, exact queries, paging/filter reset, empty/error reads,
note conflict/rebase, token-refresh draft preservation, late-response identity, stale 404, StrictMode,
double-click protection, stable uncertain intents, uncertain 202 outcomes, old-receipt ambiguity,
definite-rejection retry, cancellation 409 variants and hidden polling.

Rendered fixture visuals were reviewed for the 1280px list, narrow detail and cancellation modal.
No visible overlap was observed; at 390px the detail had no page overflow and the modal fit.
Escape dismissed the modal and restored focus to “Yêu cầu hủy”. This is layout evidence only:
no real-backend smoke test, physical-device cancellation, real-money behavior, full suite, CI or
staging acceptance is claimed. Screenshots were inspected inline; no standalone image or test-log
artifacts are attached. Copy-only and documentation changes did not repeat implementation checks.
