import 'dart:async';
import 'package:driver_app/features/stations/presentation/station_search_filter_page.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';

import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/stations/application/discovery_sharing_consent.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'discovery_origin_regression_test.dart' as origin;
import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show api, enterAccount;

Future<ProviderContainer> start(
  WidgetTester tester,
  DriverApiFixture http,
  MapLocationRepository gps, {
  double scale = 1,
}) async {
  await tester.binding.setSurfaceSize(const Size(320, 844));
  tester.platformDispatcher.textScaleFactorTestValue = scale;
  addTearDown(() => tester.binding.setSurfaceSize(null));
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  await tester.pumpWidget(
    ApiApp(config: api, httpAdapter: http, locationRepository: gps),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
  return ProviderScope.containerOf(
    tester.element(origin.key('station-fullscreen-map')),
  );
}

class FreshLocation implements MapLocationRepository {
  @override
  Future<MapLocation> current() async => const MapLocation(10.78, 106.66);
}

class ScopeChanges extends Notifier<AuthScope> {
  @override
  AuthScope build() => const AuthScope(principalId: 'A', generation: 1);
  void change(String principal, int generation) =>
      state = AuthScope(principalId: principal, generation: generation);
}

Future<StationSearchSort> selectedListSort(WidgetTester tester) async {
  await origin.tap(tester, 'station-list-filters');
  final sort = tester
      .widget<StationSearchFilterPage>(find.byType(StationSearchFilterPage))
      .initial
      .sort;
  await origin.tap(tester, 'station-filter-back');
  return sort;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('powerme/discovery_sharing');
  setUp(
    () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          channel,
          (call) async => call.method == 'accept',
        ),
  );
  tearDown(
    () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null),
  );

  testWidgets(
    'accepted choice survives app scope recreation without retaining GPS',
    (tester) async {
      final stored = <String, bool>{};
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            final storageKey = call.arguments as String;
            expect(storageKey, startsWith('discovery_sharing_v1/'));
            if (call.method == 'read') return stored[storageKey] ?? false;
            stored[storageKey] = true;
            return true;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null),
      );
      final firstHttp = origin.fixture();
      await start(
        tester,
        firstHttp,
        origin.TestLocation(() async => const MapLocation(10.77, 106.66)),
      );
      await origin.tap(tester, 'nearest-use-location');
      expect(stored.values, [true]);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      final secondHttp = origin.fixture();
      await start(tester, secondHttp, FreshLocation());
      expect(
        origin.searches(secondHttp).single.uri.queryParameters['availability'],
        'available',
      );
      expect(origin.key('nearest-use-location'), findsNothing);
      expect(origin.key('confirm-nearest-consent'), findsNothing);
      expect(
        origin.searches(secondHttp).single.uri.queryParameters['latitude'],
        '10.78',
      );
    },
  );

  test(
    'account decisions are independent and old generations cannot accept',
    () async {
      final scopes = NotifierProvider<ScopeChanges, AuthScope>(
        ScopeChanges.new,
      );
      final container = ProviderContainer(
        overrides: [authScopeProvider.overrideWith((ref) => ref.watch(scopes))],
      );
      addTearDown(container.dispose);
      final choices = container.read(discoverySharingChoicesProvider.notifier);
      final a = container.read(authScopeProvider);
      await choices.accept(a);
      expect(container.read(discoverySharingConsentProvider).value, isTrue);
      container.read(scopes.notifier).change('B', 2);
      await container.read(discoveryStoredSharingConsentProvider('B').future);
      expect(container.read(discoverySharingConsentProvider).value, isFalse);
      await choices.accept(a);
      expect(container.read(discoverySharingConsentProvider).value, isFalse);
      container.read(scopes.notifier).change('A', 3);
      expect(container.read(discoverySharingConsentProvider).value, isTrue);
      container.read(scopes.notifier).change('', 4);
      expect(container.read(discoverySharingConsentProvider).value, isFalse);
    },
  );

  testWidgets(
    'map search opens All without origin sharing and Back restores map',
    (tester) async {
      final http = origin.fixture();
      await start(
        tester,
        http,
        origin.TestLocation(() async => const MapLocation(10.77, 106.66)),
      );
      await origin.tap(tester, 'map-search');
      expect(origin.key('station-search-query'), findsOneWidget);
      expect(await selectedListSort(tester), StationSearchSort.all);
      expect(origin.key('nearest-use-location'), findsNothing);
      expect(origin.searches(http).single.uri.queryParameters['sort'], isNull);
      expect(
        origin.searches(http).single.uri.queryParameters,
        isNot(contains('latitude')),
      );
      await origin.tap(tester, 'station-search-back');
      expect(origin.key('station-fullscreen-map'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('search stays All when automatic reentry GPS completes late', (
    tester,
  ) async {
    final pending = Completer<MapLocation>();
    var reentering = false;
    final http = origin.fixture();
    final gps = origin.TestLocation(
      () => reentering
          ? pending.future
          : Future.value(const MapLocation(10.77, 106.66)),
    );
    await start(tester, http, gps);
    await origin.tap(tester, 'nearest-use-location');
    final router = GoRouter.of(
      tester.element(origin.key('station-fullscreen-map')),
    );
    router.go('/profile');
    await tester.pumpAndSettle();
    reentering = true;
    router.go('/discover');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    final search = origin.key('map-search');
    await tester.tap(search);
    await tester.pump();
    pending.complete(const MapLocation(10.78, 106.66));
    await tester.pumpAndSettle();
    expect(await selectedListSort(tester), StationSearchSort.all);
    expect(origin.searches(http).last.uri.queryParameters['sort'], isNull);
    expect(
      origin.searches(http).last.uri.queryParameters['availability'],
      'all',
    );
    expect(origin.key('station-search-query'), findsOneWidget);
  });

  testWidgets('acceptance survives discovery reentry and uses fresh GPS', (
    tester,
  ) async {
    final http = origin.fixture();
    var latitude = 10.77;
    final gps = origin.TestLocation(() async => MapLocation(latitude, 106.66));
    final container = await start(tester, http, gps);
    expect(origin.searches(http), isEmpty);
    await origin.tap(tester, 'nearest-use-location');
    expect(origin.searches(http).last.uri.queryParameters['latitude'], '10.77');
    final router = GoRouter.of(
      tester.element(origin.key('station-fullscreen-map')),
    );
    router.go('/profile');
    await tester.pumpAndSettle();
    latitude = 10.78;
    router.go('/discover');
    await tester.pumpAndSettle();
    expect(origin.key('nearest-use-location'), findsNothing);
    expect(origin.key('confirm-nearest-consent'), findsNothing);
    expect(origin.searches(http).last.uri.queryParameters['latitude'], '10.78');
    await container
        .read(discoveryContextProvider.notifier)
        .locate(shareOriginWithPowerMe: true);
    await tester.pumpAndSettle();
    await origin.tap(tester, 'station-sort-nearest');
    expect(origin.key('confirm-nearest-consent'), findsNothing);
    expect(origin.key('nearest-use-location'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('closing first consent does not accept or transmit coordinates', (
    tester,
  ) async {
    final http = origin.fixture();
    final gps = origin.TestLocation(
      () async => const MapLocation(10.77, 106.66),
    );
    await start(tester, http, gps);
    await origin.tap(tester, 'station-sort-nearest');
    expect(origin.key('confirm-nearest-consent'), findsOneWidget);
    Navigator.of(
      tester.element(origin.key('confirm-nearest-consent')),
    ).pop(false);
    await tester.pumpAndSettle();
    expect(origin.searches(http), isEmpty);
    expect(gps.calls, 0);
    await origin.tap(tester, 'station-sort-nearest');
    expect(origin.key('confirm-nearest-consent'), findsOneWidget);
    expect(origin.searches(http), isEmpty);
  });

  testWidgets('repeated taps cannot start duplicate GPS acquisition', (
    tester,
  ) async {
    final pending = Completer<MapLocation>();
    final http = origin.fixture();
    final gps = origin.TestLocation(() => pending.future);
    await start(tester, http, gps);
    final button = origin.key('nearest-use-location');
    await Scrollable.ensureVisible(tester.element(button));
    await tester.pump();
    await tester.tap(button);
    await tester.tap(button);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 20));
    expect(gps.calls, 1);
    expect(origin.searches(http), isEmpty);
    pending.complete(const MapLocation(10.77, 106.66));
    await tester.pumpAndSettle();
    expect(origin.searches(http), hasLength(1));
  });

  testWidgets(
    'revoked GPS on accepted reentry cannot transmit the old origin',
    (tester) async {
      var denied = false;
      final http = origin.fixture();
      final gps = origin.TestLocation(() async {
        if (denied) throw const LocationFailure(LocationIssue.denied);
        return const MapLocation(10.77, 106.66);
      });
      await start(tester, http, gps);
      await origin.tap(tester, 'nearest-use-location');
      final router = GoRouter.of(
        tester.element(origin.key('station-fullscreen-map')),
      );
      router.go('/profile');
      await tester.pumpAndSettle();
      final before = origin.searches(http).length;
      denied = true;
      router.go('/discover');
      await tester.pumpAndSettle();
      expect(origin.searches(http), hasLength(before));
      expect(origin.key('confirm-nearest-consent'), findsNothing);
      expect(find.text('Đồng ý và tìm gần nhất'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  for (final scale in [1.0, 2.0]) {
    testWidgets('origin actions have a 12dp gap at 320px and ${scale}x text', (
      tester,
    ) async {
      await start(
        tester,
        origin.fixture(),
        origin.TestLocation(() async => const MapLocation(10.77, 106.66)),
        scale: scale,
      );
      final agree = origin.key('nearest-use-location');
      final manual = origin.key('nearest-manual-origin');
      expect(
        tester.getTopLeft(manual).dy - tester.getBottomLeft(agree).dy,
        greaterThanOrEqualTo(12),
      );
      expect(tester.getSize(agree).height, greaterThanOrEqualTo(48));
      expect(tester.getSize(manual).height, greaterThanOrEqualTo(48));
      expect(tester.takeException(), isNull);
    });
  }
}
