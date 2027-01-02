import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/charging/data/idle_progress_json.dart';
import 'package:driver_app/features/charging/presentation/live_idle_panel.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 'session_telemetry_test.dart' show TestTelemetry;
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as journey;
import 't250_idle_fixture.dart';
import 'support/push_notifications_fakes.dart' show MessagingFake;

Map<String, dynamic> liveSnapshot(
  String state, {
  String origin = 'app_qr',
  bool noFee = false,
}) {
  final stopped = const {'closed', 'final', 'no-fee'}.contains(state);
  final time = switch (state) {
    'waiting' => '02:25:00',
    'grace' => '02:39:50',
    _ => '02:50:00',
  };
  return {
    ...externalProgress(
      origin: origin,
      status: stopped ? 'reconciled' : 'paused',
      closed: stopped,
      statement: stopped,
    ),
    'billing_mode': origin == 'app_qr' ? 'timed' : null,
    'limit_value': origin == 'app_qr' ? 30 : null,
    'elapsed_seconds': 1800,
    'idle': noFee
        ? null
        : idleJson(state: state, time: time, provisional: !stopped),
    'notices': [
      if (state == 'waiting') noticeJson('vehicle_paused', '02:20:00'),
      if (state != 'waiting')
        noticeJson('charging_ended', '02:30:00', applies: !noFee),
      if (state == 'grace') noticeJson('idle_grace_ending', '02:38:00'),
      if (state == 'accruing') noticeJson('idle_fee_started', '02:40:00'),
    ],
  };
}

Map<String, dynamic> liveStatement({bool noFee = false}) => {
  'session_id': '78',
  'driver_id': '7',
  'energy_wh': 1200,
  'amount_vnd': 8400,
  'earned_points': 8,
  'created_at': '2026-12-10T02:51:00Z',
  'idle_fee': noFee
      ? null
      : {'state': 'final', 'amount_vnd': 10000, 'minutes': 20},
  'total_vnd': noFee ? 8400 : 18400,
};

Future<void> openLive(
  WidgetTester tester,
  DriverApiFixture fixture, {
  AppLanguage language = AppLanguage.vietnamese,
  GlobalKey? boundaryKey,
  String origin = 'app_qr',
  MessagingFake? messaging,
}) async {
  final app = ApiApp(
    config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
    httpAdapter: fixture,
    noticeLedger: FixtureNoticeLedger(),
    pushMessaging: messaging,
    telemetryRepository: TestTelemetry(),
  );
  await tester.pumpWidget(
    boundaryKey == null ? app : RepaintBoundary(key: boundaryKey, child: app),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
  final container = journey.container(tester);
  journey.localize(container, language);
  final scope = container.read(authScopeProvider);
  container
      .read(selectedChargeSessionProvider.notifier)
      .select(summary(scope, origin: origin), target: (scope: scope, id: '78'));
  container.read(routerProvider).go('/charge-session');
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'disabled notifications retain live banner; no-fee correction removes fee warnings',
    (tester) async {
      await journey.viewport(tester, false);
      var snapshot = liveSnapshot('grace');
      final messaging = MessagingFake()
        ..enabled = false
        ..authorized = false;
      final api = journey.fixtureWith(
        (r) async => switch (r.path) {
          'me/push-device' => reply(204, {}),
          'sessions/78/progress' => reply(200, snapshot),
          _ => throw StateError('Unexpected ${r.path}'),
        },
      );
      await openLive(tester, api, messaging: messaging);
      expect(
        find.byKey(const Key('charging-notifications-warning')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('live-idle-notice')), findsOneWidget);
      expect(messaging.registrations, 0);
      snapshot = {
        ...snapshot,
        'notices': [
          noticeJson('charging_ended', '02:30:00', applies: false),
          noticeJson('idle_grace_ending', '02:38:00'),
        ],
      };
      await journey.tick(tester);
      expect(find.byKey(const Key('live-idle-panel')), findsNothing);
      expect(
        find.byKey(const Key('charging-notifications-warning')),
        findsNothing,
      );
      expect(find.byKey(const Key('idle-countdown')), findsNothing);
      expect(find.textContaining('Rút súng'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    },
  );
  for (final language in AppLanguage.values) {
    for (final narrow in [false, true]) {
      testWidgets('live idle states stay reachable $language narrow=$narrow', (
        tester,
      ) async {
        await journey.viewport(tester, narrow);
        var snapshot = liveSnapshot('waiting');
        final api = journey.fixtureWith(
          (r) async => switch (r.path) {
            'sessions/78/progress' => reply(200, snapshot),
            'sessions/78/statement' => reply(200, liveStatement()),
            _ => throw StateError('Unexpected ${r.path}'),
          },
        );
        await openLive(tester, api, language: language);
        expect(find.byKey(const Key('idle-countdown')), findsOneWidget);
        for (final state in ['grace', 'accruing', 'closed', 'final']) {
          snapshot = liveSnapshot(state);
          await journey.tick(tester);
          await journey.reveal(
            tester,
            find.byKey(const Key('live-idle-panel')),
          );
          expect(tester.takeException(), isNull);
          if (state == 'grace') {
            expect(
              find.textContaining(
                language == AppLanguage.vietnamese
                    ? 'Sắp hết thời gian miễn phí.'
                    : 'The free period is ending.',
              ),
              findsOneWidget,
            );
          }
          if (state == 'accruing') {
            final detail = find.text(
              language == AppLanguage.vietnamese
                  ? 'Chi tiết phí và bậc'
                  : 'Fee and rate details',
            );
            await journey.tap(tester, detail);
            await journey.reveal(
              tester,
              find.text(
                language == AppLanguage.vietnamese ? 'Trần phí' : 'Fee cap',
              ),
            );
            expect(tester.takeException(), isNull);
          }
        }
        final count = journey.count(api, 'sessions/78/progress');
        await journey.tick(tester, const Duration(seconds: 20));
        expect(journey.count(api, 'sessions/78/progress'), count);
        expect(
          api.requests.where((r) => r.method == 'POST').map((r) => r.path),
          ['auth/login'],
        );
        await tester.pumpWidget(const SizedBox());
        await tester.pump();
      });
    }
  }
  testWidgets(
    'stale live data hides countdown and banner; null no-fee does not promise fees',
    (tester) async {
      await journey.viewport(tester, false);
      var fail = false;
      var snapshot = liveSnapshot('grace');
      final api = journey.fixtureWith(
        (r) async => switch (r.path) {
          'sessions/78/progress' =>
            fail ? reply(503, {'error': 'unavailable'}) : reply(200, snapshot),
          'sessions/78/statement' => reply(200, liveStatement()),
          _ => throw StateError('Unexpected ${r.path}'),
        },
      );
      await openLive(tester, api);
      fail = true;
      await journey.tick(tester);
      expect(find.byKey(const Key('idle-countdown')), findsNothing);
      expect(find.byKey(const Key('live-idle-notice')), findsNothing);
      expect(find.textContaining('Dữ liệu gần nhất.'), findsOneWidget);
      fail = false;
      snapshot = liveSnapshot('no-fee', noFee: true);
      await journey.tick(tester);
      expect(find.byKey(const Key('live-idle-panel')), findsNothing);
      expect(find.textContaining('Rút súng'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    },
  );
  testWidgets(
    'countdown keeps elapsed across widget rebuilds, zero never infers a fee',
    (tester) async {
      var elapsed = const Duration(seconds: 30);
      final idle = decodeIdleProgress(idleJson());
      Widget panel() => MaterialApp(
        theme: powerMeTheme(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: LiveIdlePanel(
              idle: idle,
              notice: null,
              fresh: true,
              elapsed: () => elapsed,
              copy: const AppCopy(AppLanguage.vietnamese),
              dismiss: () {},
            ),
          ),
        ),
      );
      await tester.pumpWidget(panel());
      expect(find.text('04:30'), findsOneWidget);
      elapsed = const Duration(seconds: 60);
      await tester.pumpWidget(panel());
      expect(find.text('04:00'), findsOneWidget);
      elapsed = const Duration(minutes: 6);
      await tester.pump(const Duration(seconds: 1));
      expect(find.text('00:00'), findsOneWidget);
      expect(find.text('Trong thời gian miễn phí'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
