import 'package:driver_app/app/composition/api_app.dart';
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
import 'support/push_notifications_fakes.dart';

void main() {
  for (final language in AppLanguage.values) {
    for (final narrow in [false, true]) {
      testWidgets(
        'cold FCM sign in, correct route/back and disabled charging warning $language/$narrow',
        (tester) async {
          await journey.viewport(tester, narrow);
          final messaging = MessagingFake()
            ..initial = notice(session: '79')
            ..authorized = false;
          final fixture = journey.fixtureWith(
            (r) async => switch (r.path) {
              'me/push-device' => reply(204, {}),
              'sessions/79/progress' => reply(200, {
                ...externalProgress(origin: 'app_qr'),
                'session_id': '79',
              }),
              'sessions' => reply(200, ownedPageJson([])),
              _ => reply(503, {'error': 'unavailable'}),
            },
          );
          await tester.pumpWidget(
            ApiApp(
              config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
              httpAdapter: fixture,
              pushMessaging: messaging,
              noticeLedger: LedgerFake(),
            ),
          );
          await tester.pumpAndSettle();
          expect(journey.path(tester), '/login');
          expect(messaging.prompts, 0);
          await enterAccount(tester);
          final c = journey.container(tester);
          journey.localize(c, language);
          await tester.pumpAndSettle();
          expect(journey.path(tester), '/history/session');
          expect(c.read(confirmedChargeSessionProvider)!.id, '79');
          expect(
            find.byKey(const Key('charging-notifications-warning')),
            findsOneWidget,
          );
          expect(
            find.text(
              language == AppLanguage.vietnamese
                  ? 'Thông báo đang tắt hoặc bị chặn. Phí chiếm chỗ vẫn áp dụng.'
                  : 'Notifications are off or blocked. Idle fees still apply.',
            ),
            findsOneWidget,
          );
          final stop = find.byKey(const Key('request-stop-charging'));
          expect(stop, findsOneWidget);
          expect(tester.getSize(stop).height, greaterThanOrEqualTo(48));
          messaging.taps.add(notice(session: '79'));
          await tester.pumpAndSettle();
          expect(journey.count(fixture, 'sessions/79/progress'), 2);
          await tester.binding.handlePopRoute();
          await tester.pumpAndSettle();
          expect(c.read(noticeChargeSessionProvider), isNull);
          expect(c.read(confirmedChargeSessionProvider), isNull);
          expect(journey.path(tester), '/scan');
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
        },
      );
      testWidgets(
        'foreground alert validates ownership and opens its session $language/$narrow',
        (tester) async {
          await journey.viewport(tester, narrow);
          final messaging = MessagingFake();
          var driver = '7';
          final fixture = journey.fixtureWith(
            (r) async => switch (r.path) {
              'me' => reply(200, account(id: driver)),
              'me/push-device' => reply(204, {}),
              'sessions/78/progress' =>
                driver == '7'
                    ? reply(200, externalProgress())
                    : reply(404, {'error': 'not_found'}),
              'sessions' => reply(200, ownedPageJson([])),
              _ => reply(503, {'error': 'unavailable'}),
            },
            overrideMe: true,
          );
          await tester.pumpWidget(
            ApiApp(
              config: ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
              httpAdapter: fixture,
              pushMessaging: messaging,
              noticeLedger: LedgerFake(),
            ),
          );
          await tester.pumpAndSettle();
          await enterAccount(tester);
          final c = journey.container(tester);
          journey.localize(c, language);
          await tester.pumpAndSettle();
          messaging.received.add(notice(kind: 'idle_fee_started'));
          await tester.pumpAndSettle();
          expect(find.byKey(const Key('push-session-banner')), findsOneWidget);
          await tester.tap(
            find.text(
              language == AppLanguage.vietnamese ? 'Xem phiên' : 'View session',
            ),
          );
          await tester.pumpAndSettle();
          expect(journey.path(tester), '/history/session');
          expect(c.read(confirmedChargeSessionProvider)!.id, '78');
          c.read(authControllerProvider.notifier).signOut();
          await tester.pumpAndSettle();
          driver = '8';
          await enterAccount(tester);
          messaging.taps.add(notice(kind: 'idle_fee_started'));
          await tester.pumpAndSettle();
          expect(journey.path(tester), '/discover');
          expect(c.read(confirmedChargeSessionProvider), isNull);
          expect(find.byKey(const Key('push-session-banner')), findsOneWidget);
          expect(find.textContaining('78'), findsNothing);
          expect(tester.takeException(), isNull);
          await tester.pumpWidget(const SizedBox.shrink());
          await tester.pump();
        },
      );
    }
  }
}
