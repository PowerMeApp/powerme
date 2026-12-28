import 'dart:async';

import 'package:dio/dio.dart';
import 'package:driver_app/app/composition/api_app.dart';
import 'package:driver_app/app/composition/vietmap_config.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/core/widgets/flow_page.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/profile/application/profile_controller.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:driver_app/features/stations/presentation/road_map_canvas.dart';
import 'package:driver_app/features/stations/presentation/vietmap_surface.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'driver_api_fixture.dart';
import 'driver_api_widget_test.dart' show api, enterAccount;
import 'driver_discovery_fixture.dart';

Future<void> _login(
  WidgetTester tester,
  DriverApiFixture fixture, {
  MapLocationRepository? location,
  VietmapConfig? tiles,
  Size size = const Size(440, 1000),
  double scale = 1,
}) async {
  await tester.binding.setSurfaceSize(size);
  tester.platformDispatcher.textScaleFactorTestValue = scale;
  addTearDown(() => tester.binding.setSurfaceSize(null));
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  await tester.pumpWidget(
    ApiApp(
      config: api,
      httpAdapter: fixture,
      locationRepository:
          location ??
          _DeviceLocation(
            () async => throw const LocationFailure(LocationIssue.denied),
          ),
      vietmapConfig: tiles,
    ),
  );
  await tester.pumpAndSettle();
  await enterAccount(tester);
  // Existing form/detail cases exercise the explicit list mode.
  if (find.byKey(const Key('station-fullscreen-map')).evaluate().isNotEmpty) {
    await tester.tap(
      find.byKey(const Key('station-filter-all')),
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();
    if (find.byKey(const Key('station-fullscreen-map')).evaluate().isNotEmpty) {
      final button = find.byKey(const Key('station-filter-all'));
      await tester.tapAt(tester.getTopLeft(button) + const Offset(20, 20));
    }
    await tester.pumpAndSettle();
  }
}

Finder _key(String value) => find.byKey(Key(value));

Future<void> _tap(
  WidgetTester tester,
  Finder finder, {
  bool settle = true,
}) async {
  await tester.pump();
  if (finder.evaluate().isEmpty &&
      find.byKey(const Key('station-fullscreen-map')).evaluate().isNotEmpty) {
    await tester.tap(find.byKey(const Key('station-filter-all')));
    await tester.pumpAndSettle();
  }
  if (finder.hitTestable().evaluate().isEmpty) {
    final scrollable = find
        .byWidgetPredicate(
          (widget) =>
              widget is Scrollable &&
              widget.axisDirection == AxisDirection.down,
        )
        .hitTestable()
        .last;
    tester.state<ScrollableState>(scrollable).position.jumpTo(0);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      finder.hitTestable(),
      200,
      scrollable: scrollable,
    );
  }
  await Scrollable.ensureVisible(tester.element(finder), alignment: .5);
  await tester.pump();
  await tester.tap(finder);
  if (settle) await tester.pumpAndSettle();
}

Future<void> _text(WidgetTester tester, String key, String value) async {
  final finder = _key(key);
  await Scrollable.ensureVisible(tester.element(finder), alignment: .5);
  await tester.enterText(finder, value);
  await tester.pump();
}

Iterable<RequestOptions> _requests(DriverApiFixture fixture, String path) =>
    fixture.requests.where((r) => r.path == path);

class _DeviceLocation implements MapLocationRepository {
  _DeviceLocation(this.read);
  final Future<MapLocation> Function() read;
  int calls = 0;
  int startupCalls = 0;
  bool _initialMapRead = true;
  @override
  Future<MapLocation> current() {
    // Keep the initial map-only read separate from delayed origin updates.
    if (_initialMapRead) {
      _initialMapRead = false;
      startupCalls++;
      return Future.value(const MapLocation(10.77, 106.66));
    }
    ++calls;
    return read();
  }
}

void main() {
  testWidgets('no eligible candidates is distinct from unavailable routes', (
    tester,
  ) async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' when r.uri.queryParameters['sort'] == 'smart' => reply(200, {
          ...page([], pageSize: 3),
          'selection_mode': 'road_nearest',
          'ranking_source': 'unavailable',
          'nearest_unavailable_reason': 'no_candidates',
          'route_coverage': {
            'candidates': 0,
            'succeeded': 0,
            'unavailable': 0,
            'partial': false,
          },
        }),
        'stations' => reply(200, page([])),
        _ => throw StateError('Unexpected route'),
      },
    );
    await _login(
      tester,
      fixture,
      location: _DeviceLocation(() async => const MapLocation(10.77, 106.66)),
    );
    await _tap(tester, _key('open-suggestions'));
    await _tap(tester, _key('submit-smart-search'));
    await _tap(tester, _key('discovery-use-location'));
    await _tap(tester, _key('submit-smart-search'));
    expect(
      find.textContaining('Chưa có trạm phù hợp với dữ liệu mới'),
      findsOneWidget,
    );
    expect(find.textContaining('Chưa lấy được đường đi'), findsNothing);
    expect(_key('retry-road-nearest'), findsNothing);
  });

  testWidgets('partial retry keeps old results only until input changes', (
    tester,
  ) async {
    var calls = 0;
    final delayed = Completer<ResponseBody>();
    final fixture = DriverApiFixture((r) async {
      if (r.path == 'auth/login') return reply(200, tokens(accessA));
      if (r.path == 'me') return reply(200, account(vehicles: [leafVehicle()]));
      if (r.path == 'stations' && r.uri.queryParameters['sort'] != 'smart') {
        return reply(200, page([]));
      }
      if (r.path == 'stations') {
        calls++;
        if (calls == 3) return delayed.future;
        return reply(200, {
          ...page(
            calls == 1
                ? []
                : [
                    {
                      ...station('31', 'Trạm có tuyến'),
                      'road_estimate': {
                        'distance_m': 1000,
                        'duration_s': 60,
                        'computed_at': '2026-11-30T00:00:00Z',
                      },
                    },
                  ],
            pageSize: 3,
          ),
          'selection_mode': 'road_nearest',
          'candidate_policy': 'nearest_six_by_straight_line',
          'ranking_source': calls == 1 ? 'unavailable' : 'vietmap_route',
          if (calls == 1) 'nearest_unavailable_reason': 'provider_unavailable',
          'route_coverage': {
            'candidates': 6,
            'succeeded': calls == 1 ? 0 : 1,
            'unavailable': calls == 1 ? 6 : 5,
            'partial': calls != 1,
          },
        });
      }
      throw StateError('Unexpected route');
    });
    await _login(
      tester,
      fixture,
      location: _DeviceLocation(() async => const MapLocation(10.77, 106.66)),
    );
    await _tap(tester, _key('open-suggestions'));
    await _tap(tester, _key('submit-smart-search'));
    await _tap(tester, _key('discovery-use-location'));
    expect(calls, 1);
    expect(find.textContaining('Chưa lấy được đường đi'), findsOneWidget);
    expect(find.text('Không tìm thấy trạm tương thích.'), findsNothing);
    await _tap(tester, find.text('Thử lại'));
    expect(
      find.textContaining('Một số trạm khác chưa có thông tin đường đi'),
      findsOneWidget,
    );
    expect(_key('suggestion-result-31'), findsOneWidget);
    await _tap(tester, _key('update-suggestions'), settle: false);
    await tester.pump(const Duration(milliseconds: 200));
    expect(calls, 3);
    expect(_key('suggestion-result-31'), findsOneWidget);
    expect(find.textContaining('Đang cập nhật;'), findsOneWidget);
    await _text(tester, 'suggestion-soc', '30');
    expect(_key('suggestion-result-31'), findsNothing);
    delayed.complete(reply(200, page([], pageSize: 3)));
    await tester.pumpAndSettle();
    expect(_key('suggestion-result-31'), findsNothing);
  });

  testWidgets('Discover and suggestions guide edits for invalid_search', (
    tester,
  ) async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' => reply(400, {'error': 'invalid_search'}),
        _ => throw StateError('Unexpected route'),
      },
    );
    await _login(
      tester,
      fixture,
      location: _DeviceLocation(() async => const MapLocation(10.77, 106.66)),
    );
    await _tap(tester, _key('open-discovery-origin'));
    await _tap(tester, _key('discovery-use-location'));
    expect(find.text('Thử lại'), findsNothing);
    await _tap(tester, find.text('Sửa từ khóa'));
    expect(tester.testTextInput.isVisible, isTrue);
    expect(_requests(fixture, 'stations'), hasLength(2));
    await _tap(tester, _key('open-suggestions'));
    await _text(tester, 'suggestion-soc', '15');
    await _tap(tester, _key('submit-smart-search'));
    expect(find.text('Thử lại'), findsNothing);
    final before = _requests(fixture, 'stations').length;
    await _tap(tester, find.text('Sửa thông tin'));
    expect(tester.testTextInput.isVisible, isTrue);
    expect(_requests(fixture, 'stations'), hasLength(before));
  });

  testWidgets('missing and rejected map keys do not offer Retry', (
    tester,
  ) async {
    final location = _DeviceLocation(
      () async => const MapLocation(10.77, 106.66),
    );
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' => reply(200, page([station('31', 'Trạm thử')])),
        'places/autocomplete' => reply(503, {
          'error': 'provider_unavailable',
          'detail': 'unconfigured',
        }),
        'stations/31/route' => reply(503, {
          'error': 'provider_unavailable',
          'detail': 'credentials',
        }),
        _ => throw StateError('Unexpected route'),
      },
    );
    await _login(tester, fixture, location: location);
    await _tap(tester, _key('open-discovery-origin'));
    expect(find.textContaining('PowerMe nhận tọa độ'), findsOneWidget);
    await _tap(tester, _key('discovery-address-consent'));
    await _text(tester, 'discovery-address-query', 'Võ Văn Tần');
    await _tap(tester, _key('submit-discovery-address'));
    expect(find.textContaining('chưa được PowerMe bật'), findsOneWidget);
    expect(find.text('Thử lại'), findsNothing);
    await _tap(tester, _key('submit-discovery-address'));
    expect(_requests(fixture, 'places/autocomplete'), hasLength(1));
    await _tap(tester, _key('discovery-use-location'));
    final search = _requests(fixture, 'stations').last.uri.queryParameters;
    expect(search, containsPair('latitude', '10.77'));
    expect(search, isNot(contains('location_consent')));
    expect(_key('clear-discovery-origin'), findsOneWidget);
    await _tap(tester, _key('clear-discovery-origin'));
    expect(
      _requests(fixture, 'stations').last.uri.queryParameters,
      isNot(contains('latitude')),
    );
    final locationButton = _key('discovery-use-location');
    await _tap(tester, _key('open-discovery-origin'));
    await _tap(tester, locationButton);
    await tester.scrollUntilVisible(
      _key('station-result-31'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await _tap(tester, _key('station-result-31'));
    await _tap(tester, _key('request-station-route'));
    expect(find.textContaining('liên hệ hỗ trợ PowerMe'), findsOneWidget);
    expect(find.text('Thử lại'), findsNothing);
    expect(_key('request-station-route'), findsNothing);
  });

  testWidgets(
    'opens only the selected destination on tap without a route',
    (tester) async {
      const channel = MethodChannel('powerme/station_maps');
      final messenger = tester.binding.defaultBinaryMessenger;
      final calls = <MethodCall>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        return calls.length > 1;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final sites = [
        station('31', 'Trạm Võ Văn Tần'),
        station('32', 'Trạm thiếu tọa độ', coordinates: false),
        {...station('33', 'Trạm có tọa độ sai'), 'longitude': 181},
      ];
      for (final site in sites) {
        final connectors = site['connectors']! as List<Map<String, Object?>>;
        for (var index = 0; index < connectors.length; index++) {
          connectors[index]['connector_id'] = '${site['site_id']}${index + 1}';
        }
      }
      final fixture = DriverApiFixture((r) async {
        return switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' => reply(200, page(sites)),
          _ => throw StateError('Unexpected request'),
        };
      });
      await _login(tester, fixture);
      await _tap(tester, _key('station-result-31'));
      final open = _key('open-station-maps');
      final error = find.text('Không mở được ứng dụng bản đồ.');
      expect(find.text('Mở ứng dụng bản đồ'), findsOneWidget);
      expect(calls, isEmpty);
      expect(_key('request-station-route'), findsNothing);
      await _tap(tester, open);
      expect(calls.single.method, 'openDestination');
      expect(calls.single.arguments, {'latitude': 10.8, 'longitude': 106.7});
      expect(error, findsOneWidget);
      expect(
        tester
            .widget<Semantics>(
              find.ancestor(
                of: error,
                matching: find.byWidgetPredicate(
                  (widget) =>
                      widget is Semantics &&
                      widget.properties.liveRegion == true,
                ),
              ),
            )
            .properties
            .liveRegion,
        isTrue,
      );
      await _tap(tester, open);
      expect(calls, hasLength(2));
      expect(error, findsNothing);

      final router = GoRouter.of(tester.element(open));
      for (final id in ['32', '33']) {
        router.go('/discover');
        await tester.pumpAndSettle();
        if (_key('station-fullscreen-map').evaluate().isNotEmpty) {
          await _tap(tester, _key('station-filter-all'));
        }
        await _tap(tester, _key('station-result-$id'));
        expect(open, findsNothing);
      }
      expect(calls, hasLength(2));
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
    },
    variant: const TargetPlatformVariant({TargetPlatform.android}),
  );

  testWidgets(
    'configured map shows route geometry, traffic legend and manual maneuvers',
    (tester) async {
      var origin = const MapLocation(10.77, 106.66);
      final location = _DeviceLocation(() async => origin);
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account()),
          'stations' when r.uri.queryParameters['q']!.isEmpty => reply(
            200,
            page([]),
          ),
          'stations' => reply(200, page([station('31', 'Trạm Vietmap')])),
          'stations/31/route' => reply(200, roadWithTraffic()),
          _ => throw StateError('Unexpected route'),
        },
      );
      await _login(
        tester,
        fixture,
        tiles: const VietmapConfig('fixture tile'),
        location: location,
        size: const Size(390, 844),
      );
      final map = find.byType(VietmapSurface);
      final filters = _key('open-discovery-origin');
      final suggestions = _key('open-suggestions');
      expect(suggestions, findsOneWidget);
      expect(_key('station-search-back'), findsOneWidget);
      expect(map, findsNothing);
      expect(
        _requests(fixture, 'stations').single.uri.queryParameters,
        isNot(contains('latitude')),
      );
      await _text(tester, 'station-search-query', 'Vietmap');
      await _tap(tester, _key('submit-station-search'));
      expect(_key('station-result-31'), findsOneWidget);
      await _tap(tester, filters);
      await _tap(tester, _key('discovery-use-location'));
      await tester.scrollUntilVisible(
        _key('station-result-31'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await _tap(tester, _key('station-result-31'));
      expect(map, findsNothing);
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
      await _tap(tester, _key('request-station-route'));
      final routeMap = tester.widget<VietmapSurface>(map);
      expect(routeMap.routePoints.map((p) => (p.latitude, p.longitude)), [
        (10.77, 106.66),
        (10.77, 106.67),
        (10.78, 106.68),
        (10.8, 106.7),
      ]);
      expect(routeMap.trafficSegments.map((segment) => segment.level.name), [
        'heavy',
        'low',
      ]);
      expect(routeMap.stations.single.id, '31');
      expect(routeMap.maneuver, isNull);
      expect(tester.getSize(map).height, lessThan(120));
      expect(
        tester.getTopLeft(map).dy,
        lessThan(tester.getTopLeft(find.text('Quãng đường bộ')).dy),
      );
      final frame = _key('route-map-frame');
      for (final label in ['Ùn tắc nặng', 'Chưa có dữ liệu', 'Ít ùn tắc']) {
        expect(
          find.descendant(of: frame, matching: find.text(label)),
          findsOneWidget,
        );
        expect(find.text(label), findsOneWidget);
      }
      expect(_key('route-traffic-sections'), findsNothing);
      expect(find.text('Chỉ đường từng chặng'), findsNothing);
      expect(find.text('Rẽ trái'), findsNothing);
      final start = _key('route-preview-start');
      final previous = _key('route-preview-previous');
      final next = _key('route-preview-next');
      final end = _key('route-preview-end');
      await _tap(tester, start);
      expect(find.text('Xem trước · Chặng 1/3'), findsOneWidget);
      expect(tester.widget<OutlinedButton>(previous).onPressed, isNull);
      expect(tester.widget<VietmapSurface>(map).maneuver, (
        point: routeMap.routePoints[0],
        icon: Icons.straight,
      ));
      await _tap(tester, next);
      expect(find.text('Rẽ trái'), findsOneWidget);
      expect(find.text('Đi về phía trạm sạc'), findsOneWidget);
      expect(find.text('Võ Văn Tần'), findsOneWidget);
      expect(find.text('108 m đến chỉ dẫn tiếp theo'), findsOneWidget);
      expect(tester.widget<VietmapSurface>(map).maneuver, (
        point: routeMap.routePoints[1],
        icon: Icons.turn_left,
      ));
      await tester.binding.setSurfaceSize(const Size(320, 640));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      await tester.pumpAndSettle();
      await _tap(tester, next);
      expect(find.text('Đến điểm sạc'), findsOneWidget);
      expect(tester.widget<VietmapSurface>(map).maneuver, (
        point: routeMap.routePoints[2],
        icon: Icons.flag_outlined,
      ));
      expect(tester.widget<OutlinedButton>(next).onPressed, isNull);
      await _tap(tester, previous);
      expect(find.text('Rẽ trái'), findsOneWidget);
      await _tap(tester, end);
      expect(tester.widget<VietmapSurface>(map).maneuver, isNull);
      expect(_requests(fixture, 'stations/31/route'), hasLength(1));
      expect(location.calls, 1);
      await _tap(tester, start);
      await _tap(tester, find.text('Điểm đi'));
      origin = const MapLocation(10.78, 106.66);
      await _tap(tester, _key('discovery-use-location'));
      await tester.pumpAndSettle();
      expect(frame, findsNothing);
      final scrollable = find.byType(Scrollable).first;
      tester.state<ScrollableState>(scrollable).position.jumpTo(0);
      await tester.pumpAndSettle();
      final requestRoute = _key('request-station-route');
      await tester.scrollUntilVisible(
        requestRoute,
        160,
        scrollable: scrollable,
      );
      await _tap(tester, requestRoute);
      expect(start, findsOneWidget);
      expect(tester.widget<VietmapSurface>(map).maneuver, isNull);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
    variant: const TargetPlatformVariant({TargetPlatform.windows}),
  );

  testWidgets('map and list share query, status filter and page', (
    tester,
  ) async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account()),
        'stations' => reply(
          200,
          page(
            [station('31', 'PowerMe Đông Hòa')],
            page: int.parse(r.uri.queryParameters['page']!),
            total: 21,
          ),
        ),
        _ => throw StateError('Unexpected route'),
      },
    );
    await _login(tester, fixture, size: const Size(390, 844));
    await _text(tester, 'station-search-query', 'Đông Hòa');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await _tap(tester, _key('station-list-filters'));
    await _tap(tester, _key('station-availability-available'));
    await _tap(tester, _key('station-filter-apply'));
    await _tap(tester, _key('next-station-page'));
    final search = _requests(fixture, 'stations');
    final requestCount = search.length;
    expect(
      search.last.uri.queryParameters,
      containsPair('availability', 'available'),
    );
    expect(search.last.uri.queryParameters, containsPair('q', 'Đông Hòa'));
    expect(search.last.uri.queryParameters, containsPair('page', '2'));
    await _tap(tester, _key('station-search-back'));
    expect(_key('station-fullscreen-map'), findsOneWidget);
    expect(_key('station-map-results'), findsNothing);
    await _tap(tester, _key('map-search'));
    expect(_key('station-search-back'), findsOneWidget);
    expect(_key('station-map-results'), findsNothing);
    expect(_key('station-result-31'), findsOneWidget);
    expect(search, hasLength(requestCount + 1));
    expect(
      search.last.uri.queryParameters,
      containsPair('availability', 'all'),
    );
    expect(search.last.uri.queryParameters, containsPair('page', '1'));
    await _tap(tester, _key('clear-station-search'));
    expect(search.last.uri.queryParameters, containsPair('q', ''));
    expect(search.last.uri.queryParameters, containsPair('page', '1'));
    expect(
      search.last.uri.queryParameters,
      containsPair('availability', 'all'),
    );
  });

  testWidgets(
    'connector status and availability remain distinct at 320px and 200%',
    (tester) async {
      final entry = station(
        '31',
        'Trạm PowerMe Nhà Văn hóa Sinh viên Đông Hòa',
      );
      final connectors = entry['connectors']! as List<Map<String, Object?>>;
      connectors.first['driver_status'] = 'available';
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account()),
          'stations' => reply(200, page([entry])),
          _ => throw StateError('Unexpected route'),
        },
      );
      await _login(tester, fixture, size: const Size(320, 740), scale: 2);
      await tester.scrollUntilVisible(
        _key('station-result-31').hitTestable(),
        220,
        scrollable: find.byType(Scrollable).first,
      );
      await _tap(tester, _key('station-result-31'));
      expect(find.text('1 cổng khả dụng'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Hiện chưa khả dụng'), 240);
      final staleCard = find.byKey(const ValueKey<String?>(firstConnector));
      final statePill = find.descendant(
        of: staleCard,
        matching: find.byType(StatusBadge),
      );
      expect(tester.widget<StatusBadge>(statePill).color, PowerMeColors.muted);
      expect(find.text('Dữ liệu có thể đã cũ'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('discovery and QR require a vehicle, then discovery can search', (
    tester,
  ) async {
    final vehicles = <Map<String, Object?>>[];
    final fixture = DriverApiFixture(
      (r) async => switch ((r.method, r.path)) {
        ('POST', 'auth/login') => reply(200, tokens(accessA)),
        ('GET', 'me') => reply(200, account(vehicles: vehicles)),
        ('GET', 'vehicle-models') => reply(200, {
          'items': [leaf],
        }),
        ('POST', 'vehicles') => reply(
          201,
          (vehicles..add(leafVehicle())).single,
        ),
        ('GET', 'sessions') => emptyActiveSessions(r),
        ('GET', 'stations') => reply(200, page([])),
        _ => throw StateError('Unexpected route'),
      },
    );
    await _login(tester, fixture);
    expect(find.text('Thêm xe để tìm trạm tương thích.'), findsOneWidget);
    expect(_requests(fixture, 'stations'), isEmpty);
    await _tap(tester, _key('nav-charging'));
    expect(find.text('Thêm xe để kiểm tra cổng sạc phù hợp.'), findsOneWidget);
    expect(_key('qr-manual-reference'), findsNothing);
    await _tap(tester, _key('nav-discovery'));
    await _tap(tester, _key('discovery-vehicle-required'));
    await _text(tester, 'vehicle-plate', '51K-901.01');
    await _tap(tester, _key('vehicle-model-${leaf['vehicle_model_id']}'));
    await _tap(tester, _key('vehicle-save'));
    await _tap(tester, _key('station-filter-all'));
    expect(
      _requests(fixture, 'stations').single.uri.queryParameters['vehicle_id'],
      '9',
    );
    expect(
      find.textContaining('Không tìm thấy trạm trên trang này'),
      findsOneWidget,
    );
    expect(
      fixture.requests.any((r) => r.path.startsWith('connectors/')),
      false,
    );
  });

  testWidgets(
    'pages, explicit address consent, selected route and list-only summary',
    (tester) async {
      var routes = 0;
      final location = _DeviceLocation(
        () async => throw const LocationFailure(LocationIssue.denied),
      );
      final fixture = DriverApiFixture((r) async {
        final query = r.uri.queryParameters;
        return switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' when query['page'] == '2' => reply(
            200,
            page([station('32', 'Trạm trang sau')], page: 2, total: 21),
          ),
          'stations' => reply(
            200,
            page([station('31', 'Trạm Võ Văn Tần')], total: 21),
          ),
          'places/autocomplete' => reply(200, {
            'value': [place],
          }),
          'places/resolve' => reply(200, {
            'value': {...place, 'latitude': 10.77, 'longitude': 106.66},
          }),
          'stations/31/route' when ++routes == 1 => reply(503, {
            'error': 'provider_unavailable',
          }),
          'stations/31/route' => reply(200, road()),
          _ => throw StateError('Unexpected route'),
        };
      });
      await _login(tester, fixture, location: location);
      expect(location.calls, 0);
      expect(
        _requests(fixture, 'stations').single.uri.queryParameters,
        isNot(contains('latitude')),
      );
      expect(find.byType(RoadMapCanvas), findsNothing);
      await _tap(tester, _key('next-station-page'));
      expect(find.text('Trạm trang sau'), findsOneWidget);
      await _text(tester, 'station-search-query', 'Võ Văn Tần');
      await _tap(tester, _key('submit-station-search'));
      expect(
        _requests(fixture, 'stations').last.uri.queryParameters,
        containsPair('q', 'Võ Văn Tần'),
      );
      expect(
        _requests(fixture, 'stations').last.uri.queryParameters,
        containsPair('page', '1'),
      );
      expect(_key('include-vinfast-only'), findsNothing);
      await _tap(tester, _key('open-discovery-origin'));
      await _tap(tester, _key('discovery-use-location'));
      expect(location.calls, 1);
      expect(find.textContaining('chưa cấp quyền vị trí'), findsOneWidget);
      expect(
        _requests(
          fixture,
          'stations',
        ).every((r) => !r.uri.queryParameters.containsKey('latitude')),
        true,
      );
      expect(
        _requests(fixture, 'stations').last.uri.queryParameters,
        isNot(contains('include_vinfast_only')),
      );
      await _tap(tester, _key('discovery-address-consent'));
      await _text(tester, 'discovery-address-query', 'Võ Văn Tần');
      expect(_requests(fixture, 'places/autocomplete'), isEmpty);
      await _tap(tester, _key('submit-discovery-address'));
      expect(
        _requests(fixture, 'places/autocomplete').single.uri.queryParameters,
        containsPair('location_consent', 'true'),
      );
      await _tap(tester, find.text('12 Võ Văn Tần'));
      expect(_requests(fixture, 'places/resolve'), isEmpty);
      await _tap(tester, _key('confirm-discovery-address'));
      expect(
        _requests(fixture, 'places/resolve').single.uri.queryParameters,
        containsPair('location_consent', 'true'),
      );
      expect(
        _requests(fixture, 'stations').last.uri.queryParameters,
        containsPair('latitude', '10.77'),
      );
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
      await _tap(tester, _key('station-result-31'));
      await tester.scrollUntilVisible(
        find.text('Trụ TRU-12 · Súng A'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Trụ TRU-11 · Súng A'), findsOneWidget);
      expect(find.text('Trụ TRU-12 · Súng A'), findsOneWidget);
      expect(find.textContaining('Dữ liệu có thể đã cũ'), findsOneWidget);
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
      expect(_key('open-station-maps'), findsOneWidget);
      await _tap(tester, _key('request-station-route'));
      expect(
        find.textContaining('Chưa lấy được dữ liệu bản đồ'),
        findsOneWidget,
      );
      tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .jumpTo(0);
      await tester.pumpAndSettle();
      expect(_key('open-station-maps'), findsOneWidget);
      await _tap(tester, find.text('Thử lại'));
      expect(find.text('Chưa có dữ liệu'), findsOneWidget);
      expect(_key('route-preview-start'), findsNothing);
      expect(
        find.text('Chưa có chỉ dẫn từng chặng cho tuyến này.'),
        findsOneWidget,
      );
      expect(find.text('2,4 km'), findsOneWidget);
      expect(find.text('Bản đồ hiện không khả dụng.'), findsOneWidget);
      expect(_requests(fixture, 'stations/31/route').last.uri.queryParameters, {
        'vehicle_id': '9',
        'latitude': '10.77',
        'longitude': '106.66',
        'location_consent': 'true',
      });
    },
    variant: const TargetPlatformVariant({TargetPlatform.android}),
  );

  testWidgets(
    'inline road asks once per request and never renders screening distance',
    (tester) async {
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' => reply(
            200,
            page([station('31', 'PowerMe Đông Hòa')..['distance_m'] = 9900]),
          ),
          'stations/31/route' => reply(200, road()),
          _ => throw StateError('Unexpected route'),
        },
      );
      await _login(
        tester,
        fixture,
        location: _DeviceLocation(() async => const MapLocation(10.77, 106.66)),
        size: const Size(320, 640),
        scale: 2,
      );
      await _tap(tester, _key('nav-discovery'));
      if (_key('station-fullscreen-map').evaluate().isNotEmpty) {
        await _tap(tester, _key('station-filter-all'));
      }
      final action = _key('station-road-31');
      await tester.scrollUntilVisible(
        action,
        180,
        scrollable: find.byType(Scrollable).first,
      );
      await _tap(tester, action);
      await _tap(tester, _key('discovery-use-location'));
      final disclosure = find.textContaining('gửi điểm đi tới Vietmap');
      expect(disclosure, findsNothing);
      expect(find.textContaining('9,9 km'), findsNothing);
      await _tap(tester, _key('station-road-31'));
      expect(disclosure, findsOneWidget);
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
      await _tap(tester, find.text('Hủy'));
      expect(disclosure, findsNothing);
      expect(_requests(fixture, 'stations/31/route'), isEmpty);
      await _tap(tester, _key('station-road-31'));
      await _tap(tester, _key('confirm-inline-road'));
      expect(_requests(fixture, 'stations/31/route'), hasLength(1));
      expect(find.text('2,4 km đường bộ · 8 phút ước tính'), findsOneWidget);
      expect(find.textContaining('9,9 km'), findsNothing);
      expect(disclosure, findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('battery edits reject invalid paste and preserve selection', (
    tester,
  ) async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' => reply(200, page([])),
        _ => throw StateError('Unexpected ${r.path}'),
      },
    );
    await _login(tester, fixture);
    await _tap(tester, _key('open-suggestions'));
    await _tap(tester, _key('charging-need-details'));
    for (final (key, maximum) in [
      ('suggestion-soc', '100'),
      ('suggestion-target', '80'),
    ]) {
      final field = _key(key);
      final controller = tester.widget<TextField>(field).controller!;
      for (final text in ['0', '25', '25,', '25,5', '25.', '25.5', maximum]) {
        await _text(tester, key, text);
        expect(controller.text, text, reason: '$key accepts $text');
      }
      for (final text in [
        'abc',
        '25abc',
        'a25',
        '25%',
        ' 25',
        '25 ',
        '-1',
        '+25',
        '1e1',
        'NaN',
        'Infinity',
        '25..5',
        '25,,5',
        '25,5.5',
        '101',
        '100.1',
        if (maximum == '80') ...['81', '80,1'],
      ]) {
        await _text(tester, key, '25,5');
        final oldValue = controller.value.copyWith(
          selection: const TextSelection(baseOffset: 1, extentOffset: 3),
        );
        controller.value = oldValue;
        // A paste replaces the selection in a single platform edit.
        tester.testTextInput.updateEditingValue(
          TextEditingValue(
            text: text,
            selection: TextSelection.collapsed(offset: text.length),
          ),
        );
        await tester.pump();
        expect(controller.value, oldValue, reason: '$key rejects $text');
      }
      await _text(tester, key, '');
      expect(controller.text, isEmpty);
      await _text(tester, key, '0.5');
      expect(controller.text, '0.5');
      await _text(tester, key, '');
    }
    expect(
      _requests(
        fixture,
        'stations',
      ).where((r) => r.uri.queryParameters['sort'] == 'smart'),
      isEmpty,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('optional target blocks edits above 80 and guards submission', (
    tester,
  ) async {
    final location = _DeviceLocation(
      () async => const MapLocation(10.77, 106.66),
    );
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' => reply(200, page([])),
        _ => throw StateError('Unexpected ${r.path}'),
      },
    );
    await _login(tester, fixture, location: location);
    await _tap(tester, _key('open-suggestions'));
    await _tap(tester, _key('open-discovery-origin'));
    await _tap(tester, _key('discovery-use-location'));
    await _tap(tester, _key('charging-need-details'));
    final target = _key('suggestion-target');
    final controller = tester.widget<TextField>(target).controller!;
    final requests = _requests(
      fixture,
      'stations',
    ).where((r) => r.uri.queryParameters['sort'] == 'smart');
    await _text(tester, 'suggestion-soc', '50');
    expect(controller.text, isEmpty);
    for (final value in ['90', '80.1', '100', 'Infinity', 'NaN']) {
      await _text(tester, 'suggestion-target', value);
      expect(controller.text, isEmpty);
    }
    for (final value in ['.', ',', '80.0', '80,0', '80']) {
      await _text(tester, 'suggestion-target', value);
      expect(controller.text, value);
    }
    for (final value in ['90', '80.1', '100', 'Infinity', 'NaN']) {
      await _text(tester, 'suggestion-target', value);
      expect(controller.text, '80');
    }
    expect(requests, isEmpty);
    await _tap(tester, _key('submit-smart-search'));
    expect(requests, hasLength(1));
    expect(requests.last.uri.queryParameters['target_soc_percent'], '80.0');
    for (final (soc, value) in [
      ('50', '90'),
      ('50', '80.1'),
      ('', '80'),
      ('50', '50'),
      ('50', '49'),
      ('80', '80'),
    ]) {
      await _text(tester, 'suggestion-soc', soc);
      controller.text = value;
      tester.widget<TextField>(target).onChanged!(value);
      await tester.pump();
      await _tap(tester, _key('submit-smart-search'));
      expect(requests, hasLength(1));
      expect(find.textContaining('không quá 80%'), findsOneWidget);
    }
    for (final soc in ['50', '80', '100']) {
      await _text(tester, 'suggestion-soc', soc);
      await _text(tester, 'suggestion-target', '');
      await _tap(tester, _key('submit-smart-search'));
      expect(
        requests.last.uri.queryParameters,
        isNot(contains('target_soc_percent')),
      );
      expect(requests.last.uri.queryParameters['soc_percent'], '$soc.0');
    }
    expect(requests, hasLength(4));
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'blank uses road selection and full-range battery is sent without a target',
    (tester) async {
      final location = _DeviceLocation(
        () async => const MapLocation(10.77, 106.66),
      );
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' when r.uri.queryParameters['sort'] == 'smart' => reply(
            200,
            {
              ...page(
                [
                  {
                    ...station('31', 'Trạm dự phòng'),
                    'road_estimate': {
                      'distance_m': 1000,
                      'duration_s': 60,
                      'computed_at': '2026-11-29T02:00:00Z',
                    },
                  },
                ],
                pageSize: 3,
                reason: 'no_soc',
                rankingSource: 'vietmap_route',
              ),
              'selection_mode': 'road_nearest',
              'candidate_policy': 'nearest_six_by_straight_line',
            },
          ),
          'stations' => reply(200, page([])),
          _ => throw StateError('Unexpected route'),
        },
      );
      final smartRequests = _requests(
        fixture,
        'stations',
      ).where((r) => r.uri.queryParameters['sort'] == 'smart');
      final field = _key('suggestion-soc');
      final submit = _key('submit-smart-search');
      final disclosure = find.textContaining('PowerMe gửi điểm đi tới Vietmap');
      final missing = find.text('Gần theo đường đi');
      final atTarget = find.textContaining('Pin đã đạt mốc 80%');
      final fallbackStation = find.text('Trạm dự phòng');
      final origin = _key('open-discovery-origin');
      final useLocation = _key('discovery-use-location');
      Future<void> reveal(Finder finder, double delta) =>
          tester.scrollUntilVisible(
            finder,
            delta,
            scrollable: find.byType(Scrollable).first,
          );

      await _login(
        tester,
        fixture,
        location: location,
        size: const Size(320, 844),
        scale: 2,
      );
      await _tap(tester, _key('open-suggestions'));
      await reveal(field, 160);
      expect(find.byType(TextField), findsOneWidget);
      expect(find.textContaining('Không bắt buộc'), findsNWidgets(2));
      expect(smartRequests, isEmpty);
      await reveal(origin, -160);
      await _tap(tester, origin);
      await reveal(useLocation, 160);
      await _tap(tester, useLocation);
      await reveal(submit, 160);
      expect(disclosure, findsOneWidget);
      expect(smartRequests, isEmpty);

      await _tap(tester, submit);
      await reveal(missing, 160);
      expect(missing, findsOneWidget);
      await reveal(fallbackStation, 160);
      expect(fallbackStation, findsOneWidget);
      expect(smartRequests, hasLength(1));
      for (final (index, value) in ['80', '100'].indexed) {
        await reveal(field, -160);
        await _text(tester, 'suggestion-soc', value);
        expect(smartRequests, hasLength(index + 1));
        await _tap(tester, submit);
        expect(tester.widget<TextField>(field).controller?.text, value);
        expect(disclosure, findsOneWidget);
        expect(atTarget, findsNothing);
        expect(missing, findsOneWidget);
        await reveal(fallbackStation, 160);
        expect(fallbackStation, findsOneWidget);
      }
      expect(smartRequests, hasLength(3));
      for (final request in smartRequests) {
        final query = request.uri.queryParameters;
        expect(query, isNot(contains('target_soc_percent')));
        expect(query, containsPair('latitude', '10.77'));
        expect(
          query['soc_percent'],
          request == smartRequests.first
              ? null
              : request == smartRequests.elementAt(1)
              ? '80.0'
              : '100.0',
        );
        expect(query, containsPair('location_consent', 'true'));
      }

      await reveal(field, -160);
      await _text(tester, 'suggestion-soc', '');
      expect(atTarget, findsNothing);
      expect(missing, findsNothing);
      await reveal(field, -160);
      for (final value in ['-1', '101', 'NaN', 'Infinity', 'abc']) {
        // Exercise submit validation independently of platform input filters.
        final widget = tester.widget<TextField>(field);
        widget.controller!.text = value;
        widget.onChanged!(value);
        await tester.pump();
        await _tap(tester, submit);
        expect(find.textContaining('từ 0% đến 100%'), findsOneWidget);
        expect(disclosure, findsNothing);
      }
      expect(smartRequests, hasLength(3));
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('suggestions show estimated total time with a charge target', (
    tester,
  ) async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(vehicles: [leafVehicle()])),
        'stations' when r.uri.queryParameters['sort'] == 'smart' => reply(
          200,
          page(
            [
              {
                ...station('31', 'Trạm Công viên', smart: true),
                'reach': 'ok',
                'arrival_forecast': {'arrival_soc_percent': 23},
                'charge_forecast': {'end_soc_percent': 60},
                'road_estimate': {
                  'distance_m': 3200,
                  'duration_s': 510,
                  'computed_at': '2026-11-13T01:30:00Z',
                  'congested_distance_m': 0,
                },
              },
            ],
            pageSize: 3,
            rangeKm: 40,
            rankingSource: 'vietmap_route',
          ),
        ),
        'stations' => reply(200, page([])),
        _ => throw StateError('Unexpected ${r.path}'),
      },
    );
    await _login(
      tester,
      fixture,
      size: const Size(390, 844),
      location: _DeviceLocation(() async => const MapLocation(10.77, 106.66)),
    );
    await _tap(tester, _key('open-suggestions'));
    await _tap(tester, _key('open-discovery-origin'));
    await _tap(tester, _key('discovery-use-location'));
    await _tap(tester, _key('charging-need-details'));
    await _text(tester, 'suggestion-soc', '25');
    await _text(tester, 'suggestion-target', '60');
    await _tap(tester, _key('submit-smart-search'));
    await tester.scrollUntilVisible(
      _key('suggestion-result-31'),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('Tổng thời gian ước tính'), findsOneWidget);
    expect(find.text('25 phút'), findsOneWidget);
    expect(find.text('Lái + chờ'), findsNothing);
  });

  testWidgets(
    'suggestions send zero and decimal battery and require explicit Vietmap consent',
    (tester) async {
      final location = _DeviceLocation(
        () async => const MapLocation(10.77, 106.66),
      );
      final fixture = DriverApiFixture((r) async {
        final query = r.uri.queryParameters;
        return switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(vehicles: [leafVehicle()])),
          'stations' when query['sort'] != 'smart' => reply(200, page([])),
          'stations' when !query.containsKey('soc_percent') => reply(
            200,
            page(
              [station('31', 'Trạm dự phòng')],
              pageSize: 3,
              reason: 'no_soc',
            ),
          ),
          'stations' when !query.containsKey('latitude') => reply(
            200,
            page(
              [station('31', 'Trạm dự phòng')],
              pageSize: 3,
              reason: 'no_location',
            ),
          ),
          'stations' => reply(200, {
            ...page(
              [
                {
                  ...station('31', 'Trạm gợi ý', smart: true),
                  if (query['location_consent'] == 'true')
                    'road_estimate': {
                      'distance_m': 4200,
                      'duration_s': 700,
                      'computed_at': '2026-11-13T01:30:00Z',
                      'congested_distance_m': 650,
                    },
                },
              ],
              pageSize: 3,
              rangeKm: 18.5,
              rankingSource: query['location_consent'] == 'true'
                  ? 'vietmap_route'
                  : 'brief',
            ),
            'route_coverage': {
              'candidates': 6,
              'succeeded': 1,
              'unavailable': 5,
              'partial': true,
            },
          }),
          _ => throw StateError('Unexpected route'),
        };
      });
      await _login(tester, fixture, location: location);
      await _tap(tester, _key('open-suggestions'));
      await _text(tester, 'suggestion-soc', '0');
      await _tap(tester, _key('submit-smart-search'));
      expect(_requests(fixture, 'stations'), hasLength(1));
      expect(_key('suggestion-result-31'), findsNothing);
      await _tap(tester, _key('discovery-use-location'));
      expect(location.calls, 1);
      final smartRequests = _requests(
        fixture,
        'stations',
      ).where((r) => r.uri.queryParameters['sort'] == 'smart');
      expect(smartRequests, hasLength(1));
      expect(_key('suggestion-result-31'), findsOneWidget);
      final zero = smartRequests.single.uri.queryParameters;
      expect(zero, containsPair('soc_percent', '0.0'));
      expect(zero, isNot(contains('target_soc_percent')));
      expect(zero, containsPair('latitude', '10.77'));
      expect(zero, containsPair('location_consent', 'true'));
      final requestCount = _requests(fixture, 'stations').length;
      await _text(tester, 'suggestion-soc', '25,5');
      expect(_requests(fixture, 'stations'), hasLength(requestCount));
      expect(
        find.textContaining('PowerMe gửi điểm đi tới Vietmap'),
        findsOneWidget,
      );
      await _tap(tester, _key('submit-smart-search'));
      final decimal = _requests(fixture, 'stations').last.uri.queryParameters;
      expect(decimal, containsPair('soc_percent', '25.5'));
      expect(decimal, isNot(contains('target_soc_percent')));
      expect(decimal, containsPair('latitude', '10.77'));
      expect(decimal, containsPair('location_consent', 'true'));
      await tester.scrollUntilVisible(
        _key('suggestion-result-31'),
        220,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Trạm gợi ý'), findsOneWidget);
      expect(
        find.textContaining('Một số trạm khác chưa có thông tin đường đi'),
        findsOneWidget,
      );
      expect(find.text('Gợi ý hàng đầu'), findsNothing);
      expect(find.text('4,2 km đường bộ · 12 phút ước tính'), findsOneWidget);
      expect(find.text('Lái + chờ'), findsOneWidget);
      expect(find.text('Tổng thời gian ước tính'), findsNothing);
      expect(find.text('650 m ùn tắc nặng trở lên'), findsOneWidget);
      await _tap(tester, find.text('Chi tiết ước tính'));
      expect(find.textContaining('Trụ TRU-12 · Súng A'), findsOneWidget);
      expect(find.text('24.5 phút'), findsNothing);
      expect(find.text('Chờ lúc đến: Khoảng 0 phút'), findsOneWidget);
      await _tap(tester, find.text('Chờ lúc đến: Khoảng 0 phút'));
      expect(
        find.text('Giả định theo trạng thái, không bảo đảm cổng trống.'),
        findsOneWidget,
      );
      expect(find.text('16 phút'), findsNothing);
      await tester.scrollUntilVisible(
        _key('suggestion-result-31').hitTestable(),
        320,
        scrollable: find.byType(Scrollable).first,
      );
      await _tap(tester, _key('suggestion-result-31'));
      await tester.scrollUntilVisible(
        find.text('Cổng tương thích'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Cổng tương thích'), findsOneWidget);
      expect(fixture.requests.any((r) => r.path.endsWith('/route')), false);
    },
  );

  testWidgets(
    'late search and location cannot replace a newer query or cross vehicles or auth',
    (tester) async {
      final oldQuery = Completer<ResponseBody>();
      final oldVehicle = Completer<ResponseBody>();
      final oldLocation = Completer<MapLocation>();
      final location = _DeviceLocation(() => oldLocation.future);
      var vehicle = '9';
      var accountId = '81';
      final fixture = DriverApiFixture((r) async {
        final query = r.uri.queryParameters;
        return switch ((r.method, r.path)) {
          ('POST', 'auth/login') => reply(
            200,
            tokens(accountId == '81' ? accessA : accessB),
          ),
          ('GET', 'me') => reply(
            200,
            account(
              id: accountId,
              vehicles: [
                leafVehicle(isDefault: vehicle == '9'),
                leafVehicle(id: '10', isDefault: vehicle == '10'),
              ],
            ),
          ),
          ('PATCH', 'vehicles/10') => reply(
            200,
            leafVehicle(id: vehicle = '10'),
          ),
          ('GET', 'stations') when query['q'] == 'old' => oldQuery.future,
          ('GET', 'stations') when query['q'] == 'old vehicle' =>
            oldVehicle.future,
          ('GET', 'sessions') => emptyActiveSessions(r),
          ('GET', 'stations') => reply(
            200,
            page([station('31', 'Kết quả ${query['vehicle_id']}')]),
          ),
          _ => throw StateError('Unexpected route'),
        };
      });
      await _login(tester, fixture, location: location);
      final container = ProviderScope.containerOf(
        tester.element(_key('station-search-query')),
      );
      await _text(tester, 'station-search-query', 'old');
      await _tap(tester, _key('submit-station-search'), settle: false);
      await tester.pump(const Duration(milliseconds: 100));
      await _text(tester, 'station-search-query', 'new');
      await _tap(tester, _key('submit-station-search'));
      oldQuery.complete(reply(200, page([station('32', 'Kết quả cũ')])));
      await tester.pumpAndSettle();
      expect(find.text('Kết quả cũ'), findsNothing);
      await _tap(tester, _key('open-discovery-origin'));
      await _tap(tester, _key('discovery-use-location'), settle: false);
      await tester.pump(const Duration(milliseconds: 100));
      Navigator.of(tester.element(_key('discovery-use-location'))).pop();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      if (_key('station-fullscreen-map').evaluate().isNotEmpty) {
        await _tap(tester, _key('station-filter-all'));
      }
      await tester.scrollUntilVisible(
        _key('station-search-query'),
        -200,
        scrollable: find.byType(Scrollable).first,
      );
      await _text(tester, 'station-search-query', 'old vehicle');
      await _tap(tester, _key('submit-station-search'), settle: false);
      await tester.pump(const Duration(milliseconds: 100));
      unawaited(
        container.read(profileControllerProvider.notifier).selectVehicle('10'),
      );
      await tester.pumpAndSettle();
      if (_key('station-fullscreen-map').evaluate().isNotEmpty) {
        await _tap(tester, _key('station-filter-all'));
      }
      oldLocation.complete(const MapLocation(10.77, 106.66));
      oldVehicle.complete(reply(200, page([station('32', 'Kết quả xe cũ')])));
      await tester.pumpAndSettle();
      expect(find.text('Kết quả 10'), findsOneWidget);
      expect(find.text('Kết quả xe cũ'), findsNothing);
      final newest = _requests(fixture, 'stations').last;
      expect(newest.uri.queryParameters, containsPair('q', ''));
      expect(newest.uri.queryParameters, isNot(contains('latitude')));
      await _tap(tester, _key('station-result-31'));
      final router = GoRouter.of(tester.element(find.byType(Scaffold).last));
      container.read(authControllerProvider.notifier).signOut();
      await tester.pumpAndSettle();
      accountId = '82';
      await enterAccount(tester);
      router.go('/station/31');
      await tester.pumpAndSettle();
      expect(find.textContaining('Hãy chọn trạm từ kết quả'), findsOneWidget);
    },
  );
}
