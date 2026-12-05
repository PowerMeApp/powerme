import 'driver_api_fixture.dart';
import 'driver_discovery_fixture.dart' as stations;
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'reservation_widget_test.dart' as bookings;
import 'phase1_refund_rfid_test.dart' as phase;
import '../tool/capture_phase2_test.dart' show capture;

class RecordingLocation implements MapLocationRepository {
  RecordingLocation({this.denied = false});
  final bool denied;
  int calls = 0;
  @override
  Future<MapLocation> current() async {
    calls++;
    if (denied) throw const LocationFailure(LocationIssue.denied);
    return const MapLocation(10, 106);
  }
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
  for (final profile in [(390.0, 1.0), (320.0, 2.0)]) {
    testWidgets(
      'discovery modes, explicit sharing and full search page $profile',
      (tester) async {
        phase.layout(tester, profile.$1, profile.$2);
        await bookings.fonts(tester);
        final api = bookings.fixture();
        final location = RecordingLocation();
        final boundary = GlobalKey();
        await bookings.openBookingApp(
          tester,
          api,
          AppLanguage.vietnamese,
          location: location,
          boundary: boundary,
        );
        final c = phase.container(tester);
        expect(location.calls, 1);
        expect(
          tester
              .widget<ChoiceChip>(find.byKey(const Key('station-sort-nearest')))
              .selected,
          isTrue,
        );
        expect(api.requests.where((r) => r.path == 'stations'), isEmpty);
        expect(find.byKey(const Key('map-options')), findsNothing);
        expect(find.byKey(const Key('toggle-station-map')), findsNothing);
        expect(find.byKey(const Key('open-suggestions')), findsNothing);
        Future<void> snap(String name) async {
          const directory = String.fromEnvironment('POWERME_T238_CAPTURE');
          if (directory.isNotEmpty) {
            await capture(
              tester,
              boundary,
              '$directory/discovery-vietnamese-${profile.$1.toInt()}-$name.png',
            );
          }
        }

        await snap('initial-consent');
        await tapDiscovery(tester, 'nearest-use-location');
        final nearest = api.requests.lastWhere((r) => r.path == 'stations');
        expect(nearest.queryParameters['sort'], 'smart');
        expect(nearest.queryParameters['availability'], 'available');
        expect(nearest.queryParameters['location_consent'], true);
        expect(nearest.queryParameters['latitude'], '10.0');
        final acceptedOrigin = c.read(discoveryContextProvider).origin;
        expect(acceptedOrigin, isNotNull);
        await snap('nearest-map');
        final stationAction = find.text('Xem trạm và chọn súng');
        await tester.ensureVisible(stationAction);
        await tester.pumpAndSettle();
        expect(stationAction.hitTestable(), findsOneWidget);
        await snap('station-action');
        await tapDiscovery(tester, 'station-sort-price');
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters['sort'],
          'price',
        );
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters['availability'],
          'available',
        );
        await tapDiscovery(tester, 'station-filter-ultra');
        final ultra = api.requests.lastWhere((r) => r.path == 'stations');
        expect(ultra.queryParameters['charging_speed'], 'ultra_fast');
        expect(ultra.queryParameters['availability'], 'available');
        expect(ultra.queryParameters.containsKey('sort'), isFalse);
        expect(
          tester
              .widget<ChoiceChip>(find.byKey(const Key('station-sort-price')))
              .selected,
          isFalse,
        );
        await tapDiscovery(tester, 'station-sort-nearest');
        expect(find.byType(AlertDialog), findsNothing);
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters
              .containsKey('charging_speed'),
          isFalse,
        );
        expect(c.read(discoveryContextProvider).origin, same(acceptedOrigin));
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters['availability'],
          'available',
        );
        await tapDiscovery(tester, 'map-search');
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters['availability'],
          'all',
        );
        expect(find.byKey(const Key('station-search-page')), findsOneWidget);
        expect(find.byKey(const Key('station-fullscreen-map')), findsNothing);
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('station-search-query')))
              .focusNode!
              .hasFocus,
          isTrue,
        );
        await tester.enterText(
          find.byKey(const Key('station-search-query')),
          'PowerMe',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pumpAndSettle();
        expect(
          api.requests
              .lastWhere((r) => r.path == 'stations')
              .queryParameters['q'],
          'PowerMe',
        );
        await snap('search');
        expect(
          find.byKey(const Key('station-availability-available')),
          findsNothing,
        );
        final inputRect = tester.getRect(
          find.byKey(const Key('station-search-query')),
        );
        final filterRect = tester.getRect(
          find.byKey(const Key('station-list-filters')),
        );
        expect(filterRect.left, greaterThan(inputRect.right));
        final beforeDraft = api.requests
            .where((r) => r.path == 'stations')
            .length;
        await tester.showKeyboard(
          find.byKey(const Key('station-search-query')),
        );
        if (profile.$1 == 320) {
          tester.view.viewInsets = const FakeViewPadding(bottom: 280);
        }
        addTearDown(tester.view.resetViewInsets);
        await tester.pumpAndSettle();
        await tapDiscovery(tester, 'station-list-filters');
        expect(tester.testTextInput.isVisible, isFalse);
        tester.view.resetViewInsets();
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('station-filter-page')), findsOneWidget);
        await snap('filters-top');
        await tapDiscovery(tester, 'filter-mode-price');
        expect(
          api.requests.where((r) => r.path == 'stations').length,
          beforeDraft,
        );
        await tapDiscovery(tester, 'station-filter-back');
        expect(
          api.requests.where((r) => r.path == 'stations').length,
          beforeDraft,
        );
        expect(find.text('Tất cả · Tất cả'), findsOneWidget);
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('station-search-query')))
              .controller!
              .text,
          'PowerMe',
        );
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('station-search-query')))
              .focusNode!
              .hasFocus,
          isFalse,
        );
        await tapDiscovery(tester, 'station-list-filters');
        await tapDiscovery(tester, 'filter-mode-ultra');
        await tapDiscovery(tester, 'station-availability-fixed');
        expect(
          find.byKey(const Key('station-availability-fixed')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('station-availability-in_use')),
          findsNothing,
        );
        await snap('filters-status');
        await tapDiscovery(tester, 'station-filter-reset');
        expect(
          api.requests.where((r) => r.path == 'stations').length,
          beforeDraft,
        );
        await tapDiscovery(tester, 'filter-mode-ultra');
        await tapDiscovery(tester, 'station-availability-fixed');
        expect(
          find.byKey(const Key('station-availability-fixed')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('station-availability-in_use')),
          findsNothing,
        );
        expect(
          tester.getSize(find.byKey(const Key('station-filter-apply'))).height,
          greaterThanOrEqualTo(48),
        );
        await tapDiscovery(tester, 'station-filter-apply');
        final filtered = api.requests
            .lastWhere((r) => r.path == 'stations')
            .queryParameters;
        expect(filtered['q'], 'PowerMe');
        expect(filtered['availability'], 'available');
        expect(filtered['charging_speed'], 'ultra_fast');
        expect(filtered.containsKey('sort'), isFalse);
        expect(filtered['page'], 1);
        expect(c.read(discoveryContextProvider).origin, same(acceptedOrigin));
        await snap('filtered-list');
        await tapDiscovery(tester, 'station-search-back');
        expect(find.byKey(const Key('station-fullscreen-map')), findsOneWidget);
        expect(c.read(discoveryContextProvider).origin, same(acceptedOrigin));
        await tapDiscovery(tester, 'station-filter-all');
        expect(find.byKey(const Key('station-search-page')), findsOneWidget);
        await snap('all-list');
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('station-fullscreen-map')), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }
  testWidgets(
    'empty results keep filters; nearest refusal does not commit draft',
    (tester) async {
      phase.layout(tester, 320, 2);
      final api = bookings.fixture(emptyStations: true);
      await bookings.openBookingApp(
        tester,
        api,
        AppLanguage.english,
        location: RecordingLocation(),
      );
      await tapDiscovery(tester, 'station-filter-all');
      expect(find.textContaining('No stations on this page'), findsOneWidget);
      final before = api.requests.where((r) => r.path == 'stations').length;
      await tapDiscovery(tester, 'station-list-filters');
      await tapDiscovery(tester, 'filter-mode-nearest');
      await tapDiscovery(tester, 'station-availability-fixed');
      expect(
        find.byKey(const Key('station-availability-fixed')),
        findsOneWidget,
      );
      await tapDiscovery(tester, 'station-filter-apply');
      expect(find.byType(AlertDialog), findsOneWidget);
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('station-filter-page')), findsOneWidget);
      expect(find.textContaining('Not applied.'), findsOneWidget);
      expect(api.requests.where((r) => r.path == 'stations').length, before);
      expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('station-filter-apply')))
            .onPressed,
        isNotNull,
      );
      await tapDiscovery(tester, 'station-filter-reset');
      expect(api.requests.where((r) => r.path == 'stations').length, before);
      await tapDiscovery(tester, 'filter-mode-all');
      await tapDiscovery(tester, 'station-availability-all');
      await tapDiscovery(tester, 'station-filter-apply');
      final query = api.requests
          .lastWhere((r) => r.path == 'stations')
          .queryParameters;
      expect(query['availability'], 'all');
      expect(query.containsKey('sort'), isFalse);
      expect(query.containsKey('latitude'), isFalse);
      expect(tester.takeException(), isNull);
    },
  );
  for (final mode in ['nearest', 'price', 'ultra']) {
    testWidgets('filter Apply forces available for $mode from a busy draft', (
      tester,
    ) async {
      phase.layout(tester, 390, 1);
      final api = bookings.fixture();
      final location = RecordingLocation();
      await bookings.openBookingApp(
        tester,
        api,
        AppLanguage.english,
        location: location,
      );
      await tapDiscovery(tester, 'nearest-use-location');
      await tapDiscovery(tester, 'map-search');
      await tapDiscovery(tester, 'station-list-filters');
      await tapDiscovery(tester, 'station-availability-in_use');
      await tapDiscovery(tester, 'filter-mode-$mode');
      await tapDiscovery(tester, 'station-availability-fixed');
      expect(
        find.byKey(const Key('station-availability-fixed')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('station-availability-in_use')),
        findsNothing,
      );
      expect(find.byKey(const Key('station-availability-all')), findsNothing);
      await tapDiscovery(tester, 'filter-mode-all');
      expect(
        find.descendant(
          of: find.byKey(const Key('station-availability-in_use')),
          matching: find.byIcon(Icons.radio_button_checked),
        ),
        findsOneWidget,
      );
      await tapDiscovery(tester, 'filter-mode-$mode');
      final gpsCalls = location.calls;
      await tapDiscovery(tester, 'station-filter-apply');
      final query = api.requests
          .lastWhere((r) => r.path == 'stations')
          .queryParameters;
      expect(query['availability'], 'available');
      expect(query['page'], 1);
      expect(
        query['sort'],
        mode == 'nearest'
            ? 'smart'
            : mode == 'price'
            ? 'price'
            : null,
      );
      expect(query['charging_speed'], mode == 'ultra' ? 'ultra_fast' : null);
      expect(location.calls, gpsCalls);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
    'All Apply preserves custom status; map Search resets status and page',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(
            200,
            stations.page(
              [stations.station('31', 'Mixed availability station')],
              page: r.queryParameters['page'] as int,
              total: 41,
            ),
          ),
          _ => throw StateError('Unexpected request'),
        },
      );
      final location = RecordingLocation();
      await bookings.openBookingApp(
        tester,
        api,
        AppLanguage.english,
        location: location,
      );
      await tapDiscovery(tester, 'station-filter-all');
      final gpsCalls = location.calls;
      await tapDiscovery(tester, 'station-list-filters');
      await tapDiscovery(tester, 'station-availability-offline');
      await tapDiscovery(tester, 'station-filter-apply');
      expect(
        api.requests
            .lastWhere((r) => r.path == 'stations')
            .queryParameters['availability'],
        'offline',
      );
      await tapDiscovery(tester, 'next-station-page');
      await tapDiscovery(tester, 'next-station-page');
      expect(
        api.requests
            .lastWhere((r) => r.path == 'stations')
            .queryParameters['page'],
        3,
      );
      await tapDiscovery(tester, 'station-search-back');
      await tapDiscovery(tester, 'map-search');
      final query = api.requests
          .lastWhere((r) => r.path == 'stations')
          .queryParameters;
      expect(query['availability'], 'all');
      expect(query['page'], 1);
      expect(query.containsKey('sort'), isFalse);
      expect(query.containsKey('latitude'), isFalse);
      expect(location.calls, gpsCalls);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'empty available results never fall back to busy or all statuses',
    (tester) async {
      phase.layout(tester, 390, 1);
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(
            200,
            stations.page(
              r.queryParameters['availability'] == 'available'
                  ? []
                  : [stations.station('31', 'Busy-only station')],
            ),
          ),
          _ => throw StateError('Unexpected request'),
        },
      );
      await bookings.openBookingApp(
        tester,
        api,
        AppLanguage.english,
        location: RecordingLocation(),
      );
      await tapDiscovery(tester, 'nearest-use-location');
      await tapDiscovery(tester, 'station-sort-price');
      await tapDiscovery(tester, 'station-filter-ultra');
      expect(api.requests.where((r) => r.path == 'stations'), hasLength(3));
      expect(
        api.requests
            .where((r) => r.path == 'stations')
            .every((r) => r.queryParameters['availability'] == 'available'),
        isTrue,
      );
      expect(find.textContaining('Busy-only station'), findsNothing);
      expect(find.text('No matching stations.'), findsOneWidget);
      await tapDiscovery(tester, 'station-filter-all');
      expect(
        api.requests
            .lastWhere((r) => r.path == 'stations')
            .queryParameters['availability'],
        'all',
      );
      expect(find.textContaining('Busy-only station'), findsWidgets);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'denied permission keeps manual origin and sends no fabricated coordinates',
    (tester) async {
      phase.layout(tester, 320, 2);
      final api = bookings.fixture();
      final location = RecordingLocation(denied: true);
      await bookings.openBookingApp(
        tester,
        api,
        AppLanguage.english,
        location: location,
      );
      expect(location.calls, 1);
      expect(api.requests.where((r) => r.path == 'stations'), isEmpty);
      await tapDiscovery(tester, 'nearest-use-location');
      expect(location.calls, 2);
      expect(
        phase.container(tester).read(discoveryContextProvider).origin,
        isNull,
      );
      expect(api.requests.where((r) => r.path == 'stations'), isEmpty);
      expect(find.byKey(const Key('nearest-manual-origin')), findsOneWidget);
      await tapDiscovery(tester, 'map-search');
      await tapDiscovery(tester, 'station-list-filters');
      await tapDiscovery(tester, 'filter-mode-all');
      await tapDiscovery(tester, 'station-availability-all');
      await tapDiscovery(tester, 'station-filter-apply');
      final request = api.requests.lastWhere((r) => r.path == 'stations');
      expect(request.queryParameters.containsKey('latitude'), isFalse);
      expect(request.queryParameters.containsKey('location_consent'), isFalse);
      expect(tester.takeException(), isNull);
    },
  );
}

Future<void> tapDiscovery(WidgetTester tester, String key) async {
  final target = find.byKey(Key(key));
  if (target.evaluate().isEmpty) {
    final vertical = find
        .byWidgetPredicate(
          (w) => w is Scrollable && w.axisDirection == AxisDirection.down,
        )
        .first;
    tester.state<ScrollableState>(vertical).position.jumpTo(0);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(target, 200, scrollable: vertical);
  }
  await Scrollable.ensureVisible(tester.element(target), alignment: .5);
  await tester.pumpAndSettle();
  final viewport =
      Offset.zero & (tester.view.physicalSize / tester.view.devicePixelRatio);
  final visible = tester.getRect(target).intersect(viewport);
  expect(visible.isEmpty, isFalse);
  await tester.tapAt(visible.center);
  await tester.pumpAndSettle();
}
