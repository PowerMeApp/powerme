import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/charging/application/charge_session_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as journey;
import 'session_completion_test.dart' show Alerts;

void main() {
  for (final (mode, origin, limit) in [
    ('full', 'app_qr', null),
    ('timed', 'app_qr', 30),
    ('energy_kwh', 'app_qr', 10000),
    ('amount_vnd', 'app_qr', 50000),
    (null, 'rfid', null),
  ]) {
    for (final language in AppLanguage.values) {
      testWidgets(
        'T254a $origin $mode $language reuses progress and banners off screen',
        (tester) async {
          await journey.viewport(tester, language == AppLanguage.vietnamese);
          var snapshot = {
            ...externalProgress(origin: origin),
            'billing_mode': mode,
            'limit_value': limit,
          };
          final fixture = journey.fixtureWith(
            (r) async => switch (r.path) {
              'sessions/78/progress' => reply(200, snapshot),
              _ => reply(503, {'error': 'unavailable'}),
            },
          );
          final alerts = Alerts()..enabled = false;
          await tester.pumpWidget(
            ApiApp(
              config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
              httpAdapter: fixture,
              completionAlerts: alerts,
            ),
          );
          await tester.pumpAndSettle();
          await enterAccount(tester);
          expect(journey.count(fixture, 'sessions'), 0);
          final container = journey.container(tester);
          journey.localize(container, language);
          final scope = container.read(authScopeProvider);
          container
              .read(selectedChargeSessionProvider.notifier)
              .select(
                summary(scope, origin: origin),
                target: (scope: scope, id: '78'),
              );
          container.read(routerProvider).go('/charge-session');
          await tester.pumpAndSettle();
          expect(journey.count(fixture, 'sessions/78/progress'), 1);
          expect(alerts.preparations, 1);
          expect(alerts.shows, 0);
          snapshot = {
            ...externalProgress(origin: origin, status: 'closed', closed: true),
            'billing_mode': mode,
            'limit_value': limit,
          };
          container.read(routerProvider).go('/profile');
          await tester.pumpAndSettle();
          await journey.tick(tester);
          expect(journey.path(tester), '/profile');
          expect(journey.count(fixture, 'sessions'), 0);
          expect(alerts.shows, 1);
          expect(alerts.claims, 1);
          final banner = find.byKey(const Key('session-completion-banner'));
          expect(banner, findsOneWidget);
          expect(
            find.textContaining(
              language == AppLanguage.vietnamese
                  ? 'Phiên sạc đã kết thúc tại trụ.'
                  : 'Your session ended at the charger.',
            ),
            findsOneWidget,
          );
          final count = journey.count(fixture, 'sessions/78/progress');
          await tester.pump(const Duration(seconds: 30));
          expect(journey.count(fixture, 'sessions/78/progress'), count);
          expect(alerts.shows, 1);
          await tester.tap(
            find.text(language == AppLanguage.vietnamese ? 'Đóng' : 'Dismiss'),
          );
          await tester.pumpAndSettle();
          expect(banner, findsNothing);
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
        },
      );
    }
  }
}
