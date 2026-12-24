# T243 — local input validation evidence

Scope: suggestion battery inputs and widget regressions in `apps/mobile`.

Routine bug fix: inspected existing requirements index/SRS references, screens/architecture, PKG-3 and charging workflow references, existing formatter/domain validation and widget fixtures. Latest explicit T243 input limits and existing approved target-80 UI override govern this repair. No new feature or copied external source; no dependency/license changes.

Changed production behavior: both fields reject an invalid whole edit without filtering characters out, clamping or changing the previous selection. Digits with one optional dot/comma are accepted, including `25.5`/`25,5`; clearing and separator-only intermediate drafts retain existing behavior. Parsed values must be finite and within current 0..100 or target 0..80. Existing submit checks independently reject missing current with a target, target <= current and target >80.

Widget coverage in `test/driver_discovery_widget_test.dart`: new platform editing-value regression exercises both fields, invalid replacement/paste values, preserved old TextEditingValue/selection, negative/signed/scientific/nonfinite/text/mixed-separator input, bounds, comma/dot decimals and clearing. The existing full-range test now injects malformed controller text directly to retain independent submit-validation coverage. Existing target ordering/cap, zero/decimal request serialization, blank/full-range searches, consent and late-response tests are retained.

## Original targeted validation

Commands ran from `apps/mobile`:

- `dart format lib/features/stations/presentation/api_suggestions_screen.dart test/driver_discovery_widget_test.dart` — success, test file formatted.
- `flutter test --no-pub --concurrency=1 --reporter expanded test/driver_discovery_widget_test.dart test/arrival_energy_test.dart` — exit 0, 18/18 passed.
- `flutter analyze --no-pub lib test integration_test` — exit 0, No issues found (61.6 seconds).
- `git diff --check` — exit 0; existing `.gitignore` line-ending warning only.

No full suite, build, emulator/device, real clipboard/native IME, staging API or live charge/payment verification. Widget input simulates platform replacement edits; no native paste claim.

## Other numeric fields — read-only audit

| File under `lib/` | Existing behavior observed | Finding |
| --- | --- | --- |
| `features/charging/presentation/charge_start_panel.dart` | Numeric keyboard; TextFormField validator calls `parseChargeLimit`; domain parser accepts positive bounded integer limits or kWh with comma/dot and up to three decimals, converted to integer Wh. | No edit-time formatter. Invalid drafts can be entered; form/domain reject invalid limits. |
| `features/payments/presentation/credit_top_up_screen.dart` | Amount and redemption-points fields use numeric keyboards. Controller uses `parseTopUpInteger` (1..15 ASCII digits after trim), amount 50,000..2,000,000 VND, points zero or minimum/quote cap. | No edit-time formatter. Existing controller validity gates remain responsible for acceptance. |
| `features/charging/presentation/charging_screens.dart` | Older charging-limit field uses numeric keyboard. `ChargingController.prepare` parses comma/dot, rejects absent/nonfinite/nonpositive non-auto limits before preparation. | No edit-time formatter; no changes made. |
| `features/stations/presentation/station_actions_screens.dart` | Older suggestion battery/target fields use numeric keyboards and int.tryParse; blank becomes null, invalid nonblank becomes -1 before existing repository/controller flow. | No edit-time formatter; decimals are not accepted by this older integer parse. No changes made. |

Phone inputs in onboarding/profile use `TextInputType.phone`, outside percentage/quantity semantics; inspected only and left unchanged. Other numeric fields were inspected only; their implementation was unchanged.

## PR evidence verification

- `flutter test --no-pub test/driver_discovery_widget_test.dart` — exit 0, **16/16 passed**.
- `flutter analyze --no-pub lib/features/stations/presentation/api_suggestions_screen.dart test/driver_discovery_widget_test.dart` — exit 0, **No issues found**.
- Synthetic Flutter widget capture — **1/1 passed**. The VI form shows current battery **25,5%** and optional target **80%**, with both fields visible and the charging-need disclosure expanded. No smart-search request was submitted. Installed SDK fonts were used; the PNG was visually inspected.

![Vietnamese battery inputs — synthetic widget capture](t243-pin-vi.png)

The temporary capture harness was removed. This is widget-fixture evidence, not native-device, clipboard/IME, staging or live-provider verification. Implementation and the existing regression test were unchanged during PR evidence preparation. T243-only sections in README, screens and architecture contain no personal or local absolute paths; unrelated document sections were left untouched.
