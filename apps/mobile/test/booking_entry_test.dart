import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/domain/station.dart';
import 'package:driver_app/features/reservations/presentation/reservation_screens.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:driver_app/app/router.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/features/stations/presentation/api_station_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_discovery_fixture.dart' as stations;
import 'phase1_refund_rfid_test.dart' as phase;
import 'reservation_widget_test.dart' as bookings;

final bookButton = find.byKey(
  ValueKey(('book-connector', stations.bestConnector)),
);

Future<void> openSuggestion(
  WidgetTester tester, {
  String soc = '',
  String target = '',
}) async {
  phase.container(tester).read(routerProvider).go('/suggestions');
  await tester.pumpAndSettle();
  await phase.tap(tester, 'open-discovery-origin');
  await phase.tap(tester, 'discovery-use-location');
  if (soc.isNotEmpty) {
    await tester.ensureVisible(find.byKey(const Key('suggestion-soc')));
    await tester.enterText(find.byKey(const Key('suggestion-soc')), soc);
  }
  if (target.isNotEmpty) {
    await phase.tap(tester, 'charging-need-details');
    await tester.ensureVisible(find.byKey(const Key('suggestion-target')));
    await tester.enterText(find.byKey(const Key('suggestion-target')), target);
  }
  await phase.tap(tester, 'submit-smart-search');
  await phase.tap(tester, 'suggestion-result-31');
  expect(find.byType(ApiStationDetailScreen), findsOneWidget);
}

Future<void> revealConnector(WidgetTester tester) async {
  await tester.scrollUntilVisible(
    find.byKey(const ValueKey<String?>(stations.bestConnector)),
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.pumpAndSettle();
}

void main() {
  const station = Station(
    id: '31',
    name: 'Station',
    address: null,
    status: StationStatus.available,
    quality: DataQuality.observed,
    updatedAt: null,
    availableCount: 0,
    connectors: [],
  );
  test(
    'same station object resets Suggestions provenance on regular selection and clear',
    () {
      final c = ProviderContainer(
        overrides: [
          authScopeProvider.overrideWithValue(
            const AuthScope(principalId: '7', generation: 1),
          ),
          discoveryVehicleProvider.overrideWithValue('9'),
        ],
      );
      addTearDown(c.dispose);
      var changes = 0;
      c.listen(selectedDiscoveryStationProvider, (_, _) => changes++);
      final selection = c.read(selectedDiscoveryStationProvider.notifier);
      selection.select(station, fromSuggestions: true);
      expect(selection.fromSuggestions, true);
      selection.select(station);
      expect(selection.fromSuggestions, false);
      expect(changes, 2);
      selection.select(station, fromSuggestions: true);
      selection.clear();
      expect(c.read(selectedDiscoveryStationProvider), isNull);
      expect(selection.fromSuggestions, false);
    },
  );
  for (final changed in ['owner', 'auth generation', 'logout', 'vehicle']) {
    test(
      '$changed change resets selected station and Suggestions provenance',
      () {
        var owner = const AuthScope(principalId: '7', generation: 1);
        var vehicle = '9';
        final c = ProviderContainer(
          overrides: [
            authScopeProvider.overrideWith((ref) => owner),
            discoveryVehicleProvider.overrideWith((ref) => vehicle),
          ],
        );
        addTearDown(c.dispose);
        final selection = c.read(selectedDiscoveryStationProvider.notifier);
        selection.select(station, fromSuggestions: true);
        if (changed == 'owner') {
          owner = const AuthScope(principalId: '8', generation: 2);
          c.invalidate(authScopeProvider);
        } else if (changed == 'auth generation' || changed == 'logout') {
          owner = changed == 'logout'
              ? signedOutScope
              : const AuthScope(principalId: '7', generation: 2);
          c.invalidate(authScopeProvider);
        } else {
          vehicle = '10';
          c.invalidate(discoveryVehicleProvider);
        }
        expect(c.read(selectedDiscoveryStationProvider), isNull);
        expect(selection.fromSuggestions, false);
      },
    );
  }
  for (final failure in [
    ('eta_unavailable', 'Travel time to the station is unavailable.'),
    ('provider_unavailable', 'Travel time to the station is unavailable.'),
    (
      'tariff_unavailable',
      'The station tariff is unavailable for booking terms.',
    ),
    ('invalid_response', 'The booking terms response is invalid.'),
  ]) {
    testWidgets(
      'preview ${failure.$1} explains Reload terms without creation',
      (tester) async {
        phase.layout(tester, 390, 1);
        final api = bookings.fixture(previewError: failure.$1);
        await bookings.openBookingApp(tester, api, AppLanguage.english);
        await openSuggestion(tester);
        await revealConnector(tester);
        await tester.ensureVisible(bookButton);
        await tester.tap(bookButton);
        await tester.pumpAndSettle();
        expect(find.byType(ReservationConfirmScreen), findsOneWidget);
        expect(find.textContaining(failure.$2), findsOneWidget);
        final reload = find.text('Reload terms');
        await tester.ensureVisible(reload);
        await tester.tap(reload);
        await tester.pumpAndSettle();
        expect(find.textContaining(failure.$2), findsOneWidget);
        expect(
          tester
              .widget<FilledButton>(
                find.byKey(const Key('reservation-confirm')),
              )
              .onPressed,
          isNull,
        );
        expect(
          api.requests.where((r) => r.path == 'reservations/preview'),
          hasLength(2),
        );
        expect(
          api.requests.where(
            (r) => r.path == 'reservations' && r.method == 'POST',
          ),
          isEmpty,
        );
      },
    );
  }

  testWidgets('regular map and search detail never offer booking', (
    tester,
  ) async {
    phase.layout(tester, 390, 1);
    final api = bookings.fixture();
    await bookings.openBookingApp(tester, api, AppLanguage.english);
    await phase.tap(tester, 'station-sort-price');
    final action = find.text('View station and select connector');
    await tester.scrollUntilVisible(
      action,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(action);
    await tester.tap(action);
    await tester.pumpAndSettle();
    expect(find.byType(ApiStationDetailScreen), findsOneWidget);
    await revealConnector(tester);
    expect(bookButton, findsNothing);
    phase.container(tester).read(routerProvider).go('/discover');
    await tester.pumpAndSettle();
    await phase.tap(tester, 'station-filter-all');
    await phase.tap(tester, 'station-result-31');
    expect(find.byType(ApiStationDetailScreen), findsOneWidget);
    await revealConnector(tester);
    expect(bookButton, findsNothing);
    expect(
      api.requests.where((r) => r.path == 'reservations/preview'),
      isEmpty,
    );
  });

  for (final mode in [('', ''), ('30', ''), ('30', '80')]) {
    testWidgets(
      'Suggestions ${mode.$1}/${mode.$2} offers booking; regular same station clears it',
      (tester) async {
        phase.layout(tester, 390, 1);
        final api = bookings.fixture();
        await bookings.openBookingApp(tester, api, AppLanguage.english);
        await openSuggestion(tester, soc: mode.$1, target: mode.$2);
        await revealConnector(tester);
        expect(bookButton, findsOneWidget);
        final c = phase.container(tester);
        c.read(routerProvider).go('/discover');
        await tester.pumpAndSettle();
        await phase.tap(tester, 'station-filter-all');
        await phase.tap(tester, 'station-result-31');
        await revealConnector(tester);
        expect(bookButton, findsNothing);
        expect(
          api.requests.where((r) => r.path == 'reservations/preview'),
          isEmpty,
        );
      },
    );
  }
}
