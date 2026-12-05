import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/widgets/history_filter_page.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/charging/presentation/charge_session_screen.dart';
import 'package:driver_app/features/history/presentation/owned_session_history_screen.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/presentation/api_vehicle_screens.dart';
import 'package:driver_app/features/profile/presentation/vehicle_visuals.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as sessions;

String _path(ProviderContainer c) => c
    .read(routerProvider)
    .routerDelegate
    .currentConfiguration
    .last
    .matchedLocation;

Future<void> _tapKey(WidgetTester tester, String key) =>
    sessions.tap(tester, find.byKey(Key(key)));

Future<void> _openVehicle(
  WidgetTester tester,
  ProviderContainer c,
  bool manage,
) async {
  c.read(routerProvider).push('/vehicles');
  await tester.pumpAndSettle();
  await _tapKey(tester, 'vehicle-detail-10');
  if (manage) await _tapKey(tester, 'manage-vehicle');
  expect(_path(c), '/vehicles/10${manage ? '/manage' : ''}');
  final historyButton = find.widgetWithText(
    OutlinedButton,
    'Lịch sử sạc của xe',
  );
  expect(
    tester.getTopLeft(find.byType(VehicleHero)).dy -
        tester.getBottomLeft(historyButton).dy,
    greaterThanOrEqualTo(16),
    reason: 'Vehicle history button must clear the hero on manage=$manage',
  );
  expect(tester.takeException(), isNull);
}

Future<void> _openHistory(WidgetTester tester, ProviderContainer c) async {
  await sessions.tap(tester, find.text('Lịch sử sạc của xe'));
  expect(tester.takeException(), isNull);
  expect(find.byType(OwnedSessionHistoryScreen), findsOneWidget);
  expect(_path(c), '/vehicles/10/history');
  expect(
    tester
        .widget<OwnedSessionHistoryScreen>(
          find.byType(OwnedSessionHistoryScreen),
        )
        .vehicleId,
    '10',
  );
}

Future<void> _month(WidgetTester tester) async {
  await sessions.tap(
    tester,
    find.byWidgetPredicate((w) => w is DropdownButtonFormField<int>).first,
  );
  await sessions.tap(tester, find.text('Tháng 2').last);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('powerme/discovery_sharing'),
          (_) async => false,
        );
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('powerme/discovery_sharing'),
          null,
        );
  });
  for (final root in ['/discover', '/history']) {
    for (final manage in [true, false]) {
      testWidgets(
        'vehicle history PUSH from $root manage=$manage retains fixed vehicle and Back',
        (tester) async {
          await sessions.viewport(tester, false);
          final api = sessions.fixtureWith(
            (r) async => switch (r.path) {
              'me' => reply(
                200,
                account(
                  id: '7',
                  vehicles: [
                    ownVehicle(),
                    ownVehicle(id: '10', model: leaf, isDefault: false),
                  ],
                ),
              ),
              'sessions' => reply(
                200,
                ownedPageJson([
                  for (var i = 78; i < 98; i++)
                    {
                      ...ownedSessionJson(
                        id: '$i',
                        status: 'closed',
                        stopped: true,
                      ),
                      'vehicle_id': '10',
                      'vehicle_label': 'Nissan Leaf',
                    },
                ]),
              ),
              'sessions/78/progress' => reply(
                200,
                externalProgress(status: 'closed', closed: true),
              ),
              _ => reply(503, {'error': 'unavailable'}),
            },
            overrideMe: true,
          );
          await sessions.login(tester, api);
          final c = sessions.container(tester);
          c.read(routerProvider).go(root);
          await tester.pumpAndSettle();
          await _openVehicle(tester, c, manage);
          final source = _path(c);
          for (var visit = 0; visit < 2; visit++) {
            final readsBefore = sessions.count(api, 'sessions');
            await _openHistory(tester, c);
            expect(
              api.requests
                  .where((r) => r.path == 'sessions')
                  .skip(readsBefore)
                  .every((r) => r.queryParameters['vehicle_id'] == '10'),
              isTrue,
            );
            expect(
              c.read(profileControllerProvider).profile.selectedVehicleId,
              '9',
            );
            await _tapKey(tester, 'open-history-filters');
            expect(find.text('Xe cố định: Nissan Leaf'), findsOneWidget);
            expect(find.text('Tất cả xe'), findsNothing);
            final reads = sessions.count(api, 'sessions');
            await _month(tester);
            expect(sessions.count(api, 'sessions'), reads);
            await tester.binding.handlePopRoute();
            await tester.pumpAndSettle();
            expect(find.byType(HistoryFilterPage), findsNothing);
            expect(_path(c), '/vehicles/10/history');
            expect(sessions.count(api, 'sessions'), reads);
            await _tapKey(tester, 'open-history-filters');
            await _month(tester);
            await _tapKey(tester, 'history-filter-apply');
            final applied = api.requests
                .lastWhere((r) => r.path == 'sessions')
                .queryParameters;
            expect(applied['vehicle_id'], '10');
            expect(applied['from'], matches(r'^\d{4}-01-31T17:00:00'));
            expect(applied['page'], 1);
            await _tapKey(tester, 'open-owned-session-78');
            expect(find.byType(ChargeSessionScreen), findsOneWidget);
            expect(tester.takeException(), isNull);
            await sessions.tap(tester, find.byTooltip('Quay lại'));
            expect(_path(c), '/vehicles/10/history');
            await sessions.reveal(
              tester,
              find.byKey(const Key('session-filter-summary')),
            );
            expect(
              tester
                  .widget<Text>(find.byKey(const Key('session-filter-summary')))
                  .data,
              startsWith('2/'),
            );
            await _tapKey(tester, 'open-history-filters');
            await _tapKey(tester, 'history-filter-reset');
            await _tapKey(tester, 'history-filter-apply');
            final reset = api.requests
                .lastWhere((r) => r.path == 'sessions')
                .queryParameters;
            expect(reset['vehicle_id'], '10');
            expect(reset.containsKey('from'), isFalse);
            expect(reset.containsKey('site_id'), isFalse);
            if (visit == 0) {
              await sessions.tap(tester, find.byTooltip('Quay lại'));
            } else {
              await tester.binding.handlePopRoute();
              await tester.pumpAndSettle();
            }
            expect(_path(c), source);
            expect(
              tester
                  .widget<ApiVehicleDetailScreen>(
                    find.byType(ApiVehicleDetailScreen),
                  )
                  .id,
              '10',
            );
            expect(
              tester
                  .widget<ApiVehicleDetailScreen>(
                    find.byType(ApiVehicleDetailScreen),
                  )
                  .manage,
              manage,
            );
            expect(
              c.read(profileControllerProvider).profile.selectedVehicleId,
              '9',
            );
            expect(tester.takeException(), isNull);
          }
          expect(
            api.requests.where((r) => r.method != 'GET').map((r) => r.path),
            ['auth/login'],
          );
          await tester.pumpWidget(const SizedBox());
        },
      );
    }
  }
  testWidgets(
    'vehicle history owner switch clears rows and rejects stale Apply',
    (tester) async {
      await sessions.viewport(tester, false);
      var owner = '7';
      final api = sessions.fixtureWith(
        (r) async => switch (r.path) {
          'me' => reply(
            200,
            account(
              id: owner,
              vehicles: [
                ownVehicle(),
                if (owner == '7')
                  ownVehicle(id: '10', model: leaf, isDefault: false),
              ],
            ),
          ),
          'sessions' => reply(
            200,
            ownedPageJson(
              owner == '7'
                  ? [
                      {
                        ...ownedSessionJson(),
                        'vehicle_id': '10',
                        'vehicle_label': 'Nissan Leaf',
                      },
                    ]
                  : [],
            ),
          ),
          _ => reply(503, {'error': 'unavailable'}),
        },
        overrideMe: true,
      );
      await sessions.login(tester, api);
      final c = sessions.container(tester);
      await _openVehicle(tester, c, true);
      await _openHistory(tester, c);
      await _tapKey(tester, 'open-history-filters');
      final staleApply = tester
          .widget<HistoryFilterPage>(find.byType(HistoryFilterPage))
          .onApply;
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      expect(find.byType(OwnedSessionHistoryScreen), findsNothing);
      owner = '8';
      await enterAccount(tester);
      c.read(routerProvider).push('/vehicles/10/history');
      await tester.pumpAndSettle();
      expect(_path(c), '/vehicles/10/history');
      expect(find.text('Chưa có phiên sạc.'), findsOneWidget);
      expect(find.byKey(const Key('open-owned-session-78')), findsNothing);
      final reads = sessions.count(api, 'sessions');
      staleApply();
      await tester.pumpAndSettle();
      expect(sessions.count(api, 'sessions'), reads);
      expect(find.byType(HistoryFilterPage), findsNothing);
      await _tapKey(tester, 'open-history-filters');
      expect(find.text('Xe cố định: Xe đã chọn'), findsOneWidget);
      expect(find.textContaining('Nissan Leaf'), findsNothing);
      expect(
        api.requests
            .lastWhere((r) => r.path == 'sessions')
            .queryParameters['vehicle_id'],
        '10',
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
