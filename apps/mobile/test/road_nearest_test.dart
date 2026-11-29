import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:driver_app/app/router.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_discovery_fixture.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'discovery_origin_regression_test.dart' as origin;

const originLocation = MapLocation(10.77, 106.66);

Map<String, Object?> nearestPage({bool legacy = false, bool failed = false}) =>
    {
      ...page(
        failed
            ? []
            : [
                {
                  ...station('31', 'Trạm theo đường bộ'),
                  'road_estimate': {
                    'distance_m': 4200,
                    'duration_s': 700,
                    'computed_at': '2026-11-29T02:00:00Z',
                  },
                },
              ],
        pageSize: 3,
        rankingSource: failed
            ? 'unavailable'
            : legacy
            ? 'brief'
            : 'vietmap_route',
        reason: 'no_soc',
      ),
      if (!legacy) ...{
        'selection_mode': 'road_nearest',
        'candidate_policy': 'nearest_six_by_straight_line',
      },
      if (failed) 'nearest_unavailable_reason': 'provider_unavailable',
    };
void main() {
  test(
    'blank battery sends consent but no SoC and decodes road selection provenance',
    () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' => reply(200, nearestPage()),
          _ => throw StateError('Unexpected route'),
        },
      );
      final session = sessionWith(http);
      await session.signIn('test@example.invalid', 'password');
      final repo = ApiStationRepository(session, '9');
      final result = await repo.search(
        '9',
        initialStationSearch,
        smart: (soc: null, target: 80),
        origin: const DiscoveryOrigin.device(originLocation),
        shareOriginWithPowerMe: true,
        consentToRoute: true,
      );
      expect(result.selectionMode, StationSelectionMode.roadNearest);
      expect(result.items.single.roadEstimate!.distanceM, 4200);
      final query = http.requests.last.uri.queryParameters;
      expect(query['location_consent'], 'true');
      expect(query.containsKey('soc_percent'), false);
      repo.dispose();
    },
  );
  for (final legacy in [false, true]) {
    testWidgets(
      'blank battery uses explicit submit and truthful selection labels legacy=$legacy',
      (tester) async {
        final http = origin.fixture(
          intercept: (r) async =>
              r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
              ? reply(200, nearestPage(legacy: legacy))
              : null,
        );
        final gps = origin.TestLocation(() async => originLocation);
        final container = await origin.login(tester, http, gps);
        await origin.tap(tester, 'open-discovery-origin');
        await origin.tap(tester, 'discovery-use-location');
        await origin.tap(tester, 'open-suggestions');
        expect(origin.smart(http), isEmpty);
        expect(
          find.textContaining('PowerMe gửi điểm đi tới Vietmap'),
          findsOneWidget,
        );
        await origin.tap(tester, 'submit-smart-search');
        expect(
          origin.smart(http).single.uri.queryParameters,
          containsPair('location_consent', 'true'),
        );
        final label = find.text(legacy ? 'Trạm phù hợp' : 'Gần theo đường đi');
        await tester.scrollUntilVisible(
          label,
          180,
          scrollable: find.byType(Scrollable).first,
        );
        expect(label, findsOneWidget);
        if (legacy) {
          expect(
            find.textContaining('Chưa xác nhận thứ tự theo đường bộ'),
            findsOneWidget,
          );
          expect(find.textContaining('4,2 km đường bộ'), findsNothing);
        } else {
          expect(
            find.textContaining('So sánh đường đi của tối đa 6'),
            findsNothing,
          );
          await origin.tap(tester, 'road-selection-details');
          await tester.scrollUntilVisible(
            find.textContaining('So sánh đường đi của tối đa 6'),
            120,
            scrollable: find.byType(Scrollable).first,
          );
          expect(
            find.textContaining('So sánh đường đi của tối đa 6'),
            findsOneWidget,
          );
          await tester.scrollUntilVisible(
            find.textContaining('4,2 km đường bộ'),
            120,
            scrollable: find.byType(Scrollable).first,
          );
          expect(find.textContaining('4,2 km đường bộ'), findsOneWidget);
        }
        expect(
          http.requests.where((r) => r.method == 'POST').map((r) => r.path),
          ['auth/login'],
        );
        container.read(routerProvider).go('/profile');
        await tester.pumpAndSettle();
      },
    );
  }
  testWidgets(
    'provider failure has a retry state instead of an empty compatible list',
    (tester) async {
      final http = origin.fixture(
        intercept: (r) async =>
            r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
            ? reply(200, nearestPage(failed: true))
            : null,
      );
      await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      await origin.tap(tester, 'submit-smart-search');
      final unavailable = find.textContaining(
        'Chưa xác nhận được trạm gần nhất theo đường bộ',
      );
      await tester.scrollUntilVisible(
        unavailable,
        180,
        scrollable: find.byType(Scrollable).first,
      );
      expect(unavailable, findsOneWidget);
      expect(find.text('Không tìm thấy trạm tương thích.'), findsNothing);
      await tester.scrollUntilVisible(
        find.byKey(const Key('retry-road-nearest')),
        120,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('retry-road-nearest')), findsOneWidget);
    },
  );
  testWidgets(
    'nearby heading and collapsed policy wrap in English at 320px/200%',
    (tester) async {
      final http = origin.fixture(
        intercept: (r) async =>
            r.path == 'stations' && r.uri.queryParameters['sort'] == 'smart'
            ? reply(200, nearestPage())
            : null,
      );
      final c = await origin.login(
        tester,
        http,
        origin.TestLocation(() async => originLocation),
      );
      await tester.binding.setSurfaceSize(const Size(320, 844));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      c
          .read(profileControllerProvider.notifier)
          .selectLanguage(AppLanguage.english);
      await tester.pumpAndSettle();
      await origin.tap(tester, 'open-discovery-origin');
      await origin.tap(tester, 'discovery-use-location');
      await origin.tap(tester, 'open-suggestions');
      await origin.tap(tester, 'submit-smart-search');
      final heading = find.text('Nearby by road');
      await tester.scrollUntilVisible(
        heading,
        160,
        scrollable: find.byType(Scrollable).first,
      );
      expect(heading, findsOneWidget);
      expect(find.textContaining('Compares routes for up to 6'), findsNothing);
      await origin.tap(tester, 'road-selection-details');
      expect(
        find.textContaining('Compares routes for up to 6'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
