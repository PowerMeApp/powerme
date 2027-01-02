import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/charging/application/session_telemetry_controller.dart';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/charging/presentation/session_telemetry_panel.dart';
import 'package:driver_app/features/charging/presentation/charge_session_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as journey;
import 'session_telemetry_test.dart' show TestTelemetry, target, sample, batch;

void main() {
  for (final language in AppLanguage.values) {
    testWidgets('three server reasons and missing SoC localize: $language', (
      tester,
    ) async {
      await journey.viewport(tester, true);
      final source = TestTelemetry();
      final c = SessionTelemetryController(
        source,
        target,
        now: () => DateTime.utc(2026, 12, 22, 9),
      );
      c.setVisible(true);
      await tester.pump();
      final vi = language == AppLanguage.vietnamese;
      final reasons = [
        (
          'battery_nearly_full',
          vi
              ? 'Pin gần đầy nên công suất sạc giảm.'
              : 'Charging power is lower because the battery is nearly full.',
        ),
        (
          'station_limiting_power',
          vi
              ? 'Trụ đang giới hạn công suất do nhiệt độ cao.'
              : 'The charger is limiting power because of high temperature.',
        ),
        (
          'station_sharing_power',
          vi
              ? 'Trụ đang chia sẻ công suất với phiên sạc khác.'
              : 'The charger is sharing power with another charging session.',
        ),
      ];
      for (final (index, reason) in reasons.indexed) {
        source.connections.single.events.add(
          batch([
            {
              ...sample('${index + 1}', reason: reason.$1, tick: index),
              'received_at': DateTime.utc(
                2026,
                12,
                22,
                8,
                59,
                30 + index,
              ).toIso8601String(),
              'cp_timestamp': DateTime.utc(
                2026,
                12,
                22,
                8,
                59,
                30 + index,
              ).toIso8601String(),
            },
          ]),
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: powerMeTheme(),
            home: Scaffold(
              body: SingleChildScrollView(
                child: SessionTelemetryPanel(
                  controller: c,
                  copy: AppCopy(language),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text(reason.$2), findsOneWidget);
        expect(find.text(reason.$1), findsNothing);
        expect(
          find.text(vi ? 'Chưa có số đo' : 'No measurement'),
          findsOneWidget,
        );
      }
      await journey.tap(
        tester,
        find.byKey(const Key('session-telemetry-charts')),
      );
      expect(find.byKey(const Key('session-power-chart')), findsOneWidget);
      expect(find.byKey(const Key('session-soc-chart')), findsNothing);
      expect(tester.takeException(), isNull);
      c.dispose();
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets(
    'TC-F21-04 no sample for 30 s: last values stay with their measurement time, nothing extrapolated',
    (tester) async {
      await journey.viewport(tester, true);
      final measured = DateTime.utc(2026, 12, 22, 9);
      var now = measured;
      final source = TestTelemetry();
      final c = SessionTelemetryController(source, target, now: () => now);
      c.setVisible(true);
      await tester.pump();
      await tester.pumpWidget(
        MaterialApp(
          theme: powerMeTheme(),
          home: Scaffold(
            body: SingleChildScrollView(
              child: ListenableBuilder(
                listenable: c,
                builder: (_, _) => SessionTelemetryPanel(
                  controller: c,
                  copy: const AppCopy(AppLanguage.vietnamese),
                ),
              ),
            ),
          ),
        ),
      );
      source.connections.single.events.add(
        batch([
          sample('1'),
          sample('2', measure: 'SoC', value: '35', unit: 'Percent'),
        ]),
      );
      void expectLastSample() {
        expect(find.text('50 kW'), findsOneWidget);
        expect(find.text('35 %'), findsOneWidget);
        // The age is shown as the time of the last sample (09:00 UTC).
        expect(find.text('Số đo gần nhất: 16:00:00 (ICT)'), findsOneWidget);
        expect(c.points, hasLength(1));
        expect(c.current!.receivedAt, measured);
        expect((c.current!.powerKw, c.current!.soc), (50, 35));
      }

      await tester.pump();
      expectLastSample();
      for (var second = 5; second <= 30; second += 5) {
        now = measured.add(Duration(seconds: second));
        await tester.pump(const Duration(seconds: 5));
      }
      expectLastSample();
      c.dispose();
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  for (final (mode, origin, limit) in [
    ('full', 'app_qr', null),
    ('timed', 'app_qr', 30),
    ('energy_kwh', 'app_qr', 10000),
    ('amount_vnd', 'app_qr', 50000),
    (null, 'rfid', null),
  ]) {
    for (final lang in AppLanguage.values) {
      testWidgets(
        'T250 $origin $mode $lang: REST SoC fallback, charts, disconnect, end',
        (tester) async {
          await journey.viewport(tester, lang == AppLanguage.vietnamese);
          var snapshot = {
            ...externalProgress(origin: origin),
            'billing_mode': mode,
            'limit_value': limit,
            'ev_info': {'soc_now': 42.0, 'bulk_soc': 80},
          };
          final fixture = journey.fixtureWith(
            (r) async => switch (r.path) {
              'sessions' => reply(
                200,
                ownedPageJson([ownedSessionJson(origin: origin)]),
              ),
              'sessions/78/progress' => reply(200, snapshot),
              _ => throw StateError('Unexpected route'),
            },
          );
          final telemetry = TestTelemetry();
          await tester.pumpWidget(
            ApiApp(
              config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
              httpAdapter: fixture,
              telemetryRepository: telemetry,
            ),
          );
          await tester.pumpAndSettle();
          await enterAccount(tester);
          final container = journey.container(tester);
          journey.localize(container, lang);
          final scope = container.read(authScopeProvider);
          container
              .read(selectedChargeSessionProvider.notifier)
              .select(
                summary(scope, origin: origin),
                target: (scope: scope, id: '78'),
              );
          container.read(routerProvider).go('/charge-session');
          await tester.pumpAndSettle();
          final panel = find.byType(SessionTelemetryPanel);
          final readout = find.byType(ChargeSessionReadout);
          Future<void> expectReadoutSoc(bool shown) async {
            await journey.reveal(tester, readout);
            expect(tester.widget<ChargeSessionReadout>(readout).showSoc, shown);
            await journey.reveal(tester, panel);
          }

          await journey.reveal(tester, panel);
          expect(telemetry.calls, hasLength(1));
          final waiting = lang == AppLanguage.vietnamese
              ? 'Đang chờ số đo mới từ trụ.'
              : 'Waiting for new measurements from the charger.';
          expect(find.text(waiting), findsOneWidget);
          await expectReadoutSoc(true);
          expect(tester.widget<SessionTelemetryPanel>(panel).showSoc, isFalse);
          final con = telemetry.connections.single;
          final time = DateTime.now().toUtc().toIso8601String();
          Map<String, Object?> live(
            String id, {
            String? reason,
            bool soc = false,
          }) => {
            ...sample(
              id,
              measure: soc ? 'SoC' : 'Power.Active.Import',
              unit: soc ? 'Percent' : 'W',
              value: soc ? '43' : '25000',
              reason: reason,
            ),
            'received_at': time,
            'cp_timestamp': time,
          };
          con.events.add(batch([live('1')]));
          await tester.pumpAndSettle();
          await expectReadoutSoc(true);
          con.events.add(batch([live('2', soc: true)]));
          await tester.pumpAndSettle();
          await expectReadoutSoc(false);
          expect(tester.widget<SessionTelemetryPanel>(panel).showSoc, isTrue);
          await journey.tap(
            tester,
            find.byKey(const Key('session-telemetry-charts')),
          );
          expect(find.byKey(const Key('session-power-chart')), findsOneWidget);
          expect(find.byKey(const Key('session-soc-chart')), findsOneWidget);
          await con.end();
          await tester.pumpAndSettle();
          expect(
            find.textContaining(
              lang == AppLanguage.vietnamese
                  ? 'Mất kết nối số đo.'
                  : 'Measurement connection lost.',
            ),
            findsOneWidget,
          );
          await expectReadoutSoc(true);
          snapshot = {
            ...externalProgress(
              origin: origin,
              status: mode == 'full' && lang == AppLanguage.english
                  ? 'failed'
                  : 'closed',
              closed: !(mode == 'full' && lang == AppLanguage.english),
            ),
            'billing_mode': mode,
            'limit_value': limit,
          };
          await journey.tick(tester);
          expect(find.byType(SessionTelemetryPanel), findsNothing);
          expect(
            fixture.requests.where((r) => r.path.endsWith('/stop')),
            isEmpty,
          );
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
}
