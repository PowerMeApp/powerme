# T250 / PR432 review correction

Separate from T254a. SessionTelemetryRepository.open now requires isLive from the controller's visibility generation. ApiSessionTelemetryRepository checks it after credential await and after delayed dial, immediately before first JWT send; stale socket closes without sending. Frame decoder/REST state/Stop/settlement unchanged. A successful open sets waiting (not connected) and notifies; first processed sample confirms measurements, with no subscription-ack claim.

flutter test --no-pub --concurrency=1 --reporter expanded test/session_telemetry_test.dart test/session_telemetry_socket_test.dart test/session_telemetry_widget_test.dart — 24/24 PASS exit0, including three new hide/dispose/reconnect cases. Combined final analyze --no-pub lib test integration_test — No issues found. Final incremental Android debug build passed after both task changes.

![Vietnamese expanded telemetry widget capture](t250-expanded-vi-widget.png)

Synthetic Flutter widget capture, 390x1100 logical pixels / PNG780x2200, SDK Roboto/MaterialIcons fonts. Explicit capture label; expanded power and SoC graphs. No device, real charging or native-surface claim. Capture assertion/export passed1/1, PNG visually inspected, temporary capture harness removed. Original outside-repo PNG retained at E:/Project/PowerMe/.review/t250-pr432/t250-expanded-vi-widget.png. No dependencies added for T250 and no publication.

Hermes: T250 files only: lib/features/charging/domain/session_telemetry.dart (open isLive contract), data/api_session_telemetry_repository.dart (pre-dial/pre-send liveness and stream guard), application/session_telemetry_controller.dart (callback, waiting and notify on open), test/session_telemetry_test.dart (fake signature,3 regressions, direct-call arguments), docs/t250-review-pr432.md and docs/t250-expanded-vi-widget.png. All charge_session_screen.dart working diff hunks belong to T254a, not this review fix. See external hermes-handoff.md for complete lists.
