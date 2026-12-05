import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/widgets/history_filter_page.dart';
import 'package:driver_app/core/widgets/history_transaction_row.dart';
import 'package:driver_app/features/charging/presentation/charge_session_screen.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/history/presentation/owned_session_history_screen.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/domain/station.dart';
import 'package:driver_app/features/stations/presentation/api_station_detail_screen.dart';
import 'package:driver_app/features/stations/presentation/tariff_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show enterAccount;
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as sessions;

const _station = Station(
  id: '4',
  name: 'Trạm PowerMe',
  address: null,
  status: StationStatus.available,
  quality: DataQuality.observed,
  updatedAt: null,
  availableCount: 0,
  connectors: [],
);

Future<void> _openStationHistory(
  WidgetTester tester,
  ProviderContainer c,
) async {
  c.read(selectedDiscoveryStationProvider.notifier).select(_station);
  c.read(routerProvider).push('/station/4');
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
  final button = find.ancestor(
    of: find.text('Lịch sử sạc của tôi tại trạm'),
    matching: find.byWidgetPredicate((w) => w is OutlinedButton),
  );
  await sessions.reveal(tester, button);
  expect(
    tester.getTopLeft(find.byType(TariffCard)).dy -
        tester.getBottomLeft(button).dy,
    closeTo(16, .1),
  );
  await sessions.tap(tester, button);
  expect(tester.takeException(), isNull);
  expect(find.byType(OwnedSessionHistoryScreen), findsOneWidget);
  expect(_path(c), '/station/4/history');
}

Future<void> _tapKey(WidgetTester tester, String key) =>
    sessions.tap(tester, find.byKey(Key(key)));

String _path(ProviderContainer c) => c
    .read(routerProvider)
    .routerDelegate
    .currentConfiguration
    .last
    .matchedLocation;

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
  for (final variant in [
    (false, false),
    (false, true),
    (true, false),
    (true, true),
  ]) {
    final (scoped, systemBack) = variant;
    testWidgets(
      'historical session Back restores source list scoped=$scoped system=$systemBack',
      (tester) async {
        await sessions.viewport(tester, false);
        final api = sessions.fixtureWith(
          (r) async => switch (r.path) {
            'sessions' => reply(
              200,
              ownedPageJson([
                for (var i = 78; i < 98; i++) ownedSessionJson(id: '$i'),
              ]),
            ),
            'sessions/78/progress' => reply(
              200,
              externalProgress(status: 'closed', closed: true),
            ),
            _ => reply(503, {'error': 'unavailable'}),
          },
        );
        await sessions.login(tester, api);
        final c = sessions.container(tester);
        if (scoped) {
          await _openStationHistory(tester, c);
        } else {
          c.read(routerProvider).go('/history');
          await tester.pumpAndSettle();
        }
        await _tapKey(tester, 'open-history-filters');
        await sessions.tap(
          tester,
          find
              .byWidgetPredicate((w) => w is DropdownButtonFormField<int>)
              .first,
        );
        await sessions.tap(tester, find.text('Tháng 2').last);
        await _tapKey(tester, 'history-filter-apply');
        final row = tester.widget<HistoryTransactionRow>(
          find.byKey(const Key('open-owned-session-78')),
        );
        final source = _path(c);
        final position = tester
            .state<ScrollableState>(find.byType(Scrollable).first)
            .position;
        position.jumpTo(250);
        await tester.pumpAndSettle();
        final offset = position.pixels;
        row.onTap!();
        await tester.pumpAndSettle();
        expect(find.byType(ChargeSessionScreen), findsOneWidget);
        expect(tester.takeException(), isNull);
        if (systemBack) {
          await tester.binding.handlePopRoute();
          await tester.pumpAndSettle();
        } else {
          await sessions.tap(tester, find.byTooltip('Quay lại'));
        }
        expect(_path(c), source);
        expect(find.byType(OwnedSessionHistoryScreen), findsOneWidget);
        expect(
          tester
              .state<ScrollableState>(find.byType(Scrollable).first)
              .position
              .pixels,
          closeTo(offset, .1),
        );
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
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }
  for (final root in ['/discover', '/history']) {
    testWidgets('station detail PUSH from $root retains scope and Back', (
      tester,
    ) async {
      await sessions.viewport(tester, false);
      final api = sessions.fixtureWith(
        (r) async => r.path == 'sessions'
            ? reply(200, ownedPageJson([ownedSessionJson()]))
            : reply(503, {'error': 'unavailable'}),
      );
      await sessions.login(tester, api);
      final c = sessions.container(tester);
      final router = c.read(routerProvider);
      router.go(root);
      await tester.pumpAndSettle();
      for (var visit = 0; visit < 2; visit++) {
        await _openStationHistory(tester, c);
        expect(
          api.requests
              .lastWhere((r) => r.path == 'sessions')
              .queryParameters['site_id'],
          '4',
        );
        await _tapKey(tester, 'open-history-filters');
        expect(find.text('Trạm cố định: Trạm PowerMe'), findsOneWidget);
        expect(find.text('Tất cả trạm'), findsNothing);
        final reads = sessions.count(api, 'sessions');
        await sessions.tap(
          tester,
          find
              .byWidgetPredicate((w) => w is DropdownButtonFormField<int>)
              .first,
        );
        await sessions.tap(tester, find.text('Tháng 2').last);
        expect(sessions.count(api, 'sessions'), reads);
        await _tapKey(tester, 'history-filter-apply');
        final applied = api.requests
            .lastWhere((r) => r.path == 'sessions')
            .queryParameters;
        expect(applied['site_id'], '4');
        expect(applied['from'], matches(r'^\d{4}-01-31T17:00:00'));
        expect(applied['page'], 1);
        await _tapKey(tester, 'open-history-filters');
        await _tapKey(tester, 'history-filter-reset');
        await _tapKey(tester, 'history-filter-apply');
        final reset = api.requests
            .lastWhere((r) => r.path == 'sessions')
            .queryParameters;
        expect(reset['site_id'], '4');
        expect(reset.containsKey('from'), isFalse);
        expect(reset.containsKey('vehicle_id'), isFalse);
        await _tapKey(tester, 'open-history-filters');
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(find.byType(HistoryFilterPage), findsNothing);
        expect(_path(c), '/station/4/history');
        await sessions.tap(tester, find.byTooltip('Quay lại'));
        expect(_path(c), '/station/4');
        expect(find.byType(ApiStationDetailScreen), findsOneWidget);
        expect(c.read(selectedDiscoveryStationProvider), same(_station));
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(_path(c), root);
        expect(tester.takeException(), isNull);
      }
      expect(api.requests.where((r) => r.method != 'GET').map((r) => r.path), [
        'auth/login',
      ]);
      await tester.pumpWidget(const SizedBox());
    });
  }

  testWidgets(
    'station history owner switch clears rows and rejects stale Apply',
    (tester) async {
      await sessions.viewport(tester, false);
      var owner = '7';
      final api = sessions.fixtureWith(
        (r) async => r.path == 'me'
            ? reply(200, account(id: owner))
            : r.path == 'sessions'
            ? reply(
                200,
                ownedPageJson(owner == '7' ? [ownedSessionJson()] : []),
              )
            : reply(503, {'error': 'unavailable'}),
        overrideMe: true,
      );
      await sessions.login(tester, api);
      final c = sessions.container(tester);
      await _openStationHistory(tester, c);
      await _tapKey(tester, 'open-history-filters');
      final staleApply = tester
          .widget<HistoryFilterPage>(find.byType(HistoryFilterPage))
          .onApply;
      c.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      owner = '8';
      await enterAccount(tester);
      expect(c.read(selectedDiscoveryStationProvider), isNull);
      await _openStationHistory(tester, c);
      expect(find.text('Chưa có phiên sạc.'), findsOneWidget);
      final reads = sessions.count(api, 'sessions');
      staleApply();
      await tester.pumpAndSettle();
      expect(sessions.count(api, 'sessions'), reads);
      expect(find.byType(HistoryFilterPage), findsNothing);
      await _tapKey(tester, 'open-history-filters');
      expect(find.text('Trạm cố định: Trạm đã chọn'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
