import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/api/charging_estimate_json.dart';
import 'package:driver_app/core/domain/charging_estimate.dart';
import 'package:driver_app/core/widgets/charging_estimate_readout.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/data/api_charge_session_repository.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_discovery_fixture.dart';
import 't146_session_fixture.dart';
import 't146_session_widget_test.dart' as journey;
import 'time_left_test.dart' show timeLeftJson, arrivalJson;

const scope = AuthScope(principalId: '7', generation: 1);
Map<String, Object?> estimatedStation({Object? estimate, Object? wait}) {
  final json = station('31', 'Trạm PowerMe', smart: true);
  final connectors = json['connectors'] as List;
  json['connectors'] = <Map<String, Object?>>[
    {
      ...connectors.last as Map<String, Object?>,
      'driver_status': 'in_use',
      'available_now': false,
      'time_left': estimate,
      'wait_at_arrival': wait,
    },
  ];
  json.addAll({'time_left': estimate, 'wait_at_arrival': wait});
  return json;
}

void main() {
  test(
    'station and progress extensions preserve valid authoritative payloads',
    () async {
      Object? e = timeLeftJson(kind: 'history');
      Object? w = arrivalJson(source: 'time_left_history');
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(
            200,
            page([estimatedStation(estimate: e, wait: w)]),
          ),
          'sessions/78/progress' => reply(200, {
            ...externalProgress(origin: 'app_qr'),
            'time_left': e,
          }),
          _ => throw StateError('Unexpected request ${r.path}'),
        },
      );
      final session = sessionWith(http);
      await session.signIn('test@example.invalid', 'password');
      final stations = ApiStationRepository(session, '9');
      final charging = ApiChargeSessionRepository(session);
      for (final malformed in [false, true]) {
        if (malformed) {
          e = {...timeLeftJson(), 'min_minutes': 2.2};
          w = {...arrivalJson(), 'max_minutes': -1};
        }
        final hit = (await stations.search(
          '9',
          initialStationSearch,
        )).items.single;
        expect(hit.station.availableCount, 0);
        expect(hit.bestConnector!.availableNow, false);
        expect(hit.timeLeft?.kind, malformed ? null : EstimateKind.history);
        expect(hit.bestConnector!.timeLeft?.minMinutes, malformed ? null : 10);
        expect(
          hit.waitAtArrival?.source,
          malformed ? null : ArrivalWaitSource.history,
        );
        final progress = await charging.progress((
          scope: scope,
          id: '78',
        )).result;
        expect(progress.canStop, true);
        expect(
          progress.timeLeft?.kind,
          malformed ? null : EstimateKind.history,
        );
      }
      stations.dispose();
    },
  );
  test('start-context reconstruction preserves estimate identity', () async {
    final e = decodeTimeLeft(
      timeLeftJson(target: 'bulk_soc', kind: 'soc_curve'),
    );
    final http = journey.fixtureWith(
      (r) async => reply(200, {
        ...externalProgress(origin: 'app_qr')..remove('billing_mode'),
        'time_left': timeLeftJson(target: 'bulk_soc', kind: 'soc_curve'),
      }),
    );
    final session = sessionWith(http);
    await session.signIn('test@example.invalid', 'password');
    final before = await ApiChargeSessionRepository(
      session,
    ).progress((scope: scope, id: '78')).result;
    final after = before.withStartContext(
      const StartRequest(
        scope: scope,
        connectorId: '31',
        vehicleId: '9',
        mode: ChargingMode.autoFull,
        limitValue: null,
        key: 'fixture',
      ),
    );
    expect(identical(after.timeLeft, before.timeLeft), true);
    expect(after.timeLeft!.target, e!.target);
    expect(after.canStop, before.canStop);
  });
  testWidgets(
    'existing progress poll updates estimate and hidden reads stay cancelled',
    (tester) async {
      Object? estimate = timeLeftJson();
      final http = journey.fixtureWith(
        (r) async => switch (r.path) {
          'sessions' => reply(
            200,
            ownedPageJson([ownedSessionJson(origin: 'app_qr')]),
          ),
          'sessions/78/progress' => reply(200, {
            ...externalProgress(origin: 'app_qr'),
            'time_left': estimate,
            'elapsed_seconds': 300,
          }),
          _ => throw StateError('Unexpected request ${r.path}'),
        },
      );
      await journey.login(tester, http);
      await journey.tap(tester, find.byKey(const Key('nav-charging')));
      TimeLeftReadout readout() =>
          tester.widget<TimeLeftReadout>(find.byType(TimeLeftReadout));
      expect(readout().estimate!.kind, EstimateKind.limit);
      estimate = timeLeftJson(kind: 'soc_curve', target: 'bulk_soc');
      await journey.tick(tester);
      expect(readout().estimate!.target, EstimateTarget.bulkSoc);
      expect(find.text('Đang sạc'), findsOneWidget);
      final router = journey.container(tester).read(routerProvider);
      router.go('/profile');
      await tester.pumpAndSettle();
      final reads = journey.count(http, 'sessions/78/progress');
      await journey.tick(tester, const Duration(seconds: 15));
      expect(journey.count(http, 'sessions/78/progress'), reads);
      await tester.pumpWidget(const SizedBox());
      expect(
        http.requests.where((r) => r.path.endsWith('/time-left')),
        isEmpty,
      );
    },
  );
  for (final scenario in <({String label, Object? wait, bool arrival})>[
    (label: 'valid arrival', wait: arrivalJson(), arrival: true),
    (
      label: 'zero arrival',
      wait: {...arrivalJson(), 'min_minutes': 0, 'max_minutes': 0},
      arrival: true,
    ),
    (
      label: 'unknown arrival',
      wait: arrivalJson(source: 'unknown'),
      arrival: false,
    ),
    (label: 'missing arrival', wait: null, arrival: false),
    (
      label: 'malformed arrival',
      wait: {...arrivalJson(), 'max_minutes': -1},
      arrival: false,
    ),
  ]) {
    testWidgets('compact discovery and detail preference: ${scenario.label}', (
      tester,
    ) async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(
            200,
            page([
              estimatedStation(estimate: timeLeftJson(), wait: scenario.wait),
            ]),
          ),
          _ => throw StateError('Unexpected request ${r.path}'),
        },
      );
      await journey.login(tester, http);
      await journey.tap(tester, find.byKey(const Key('station-filter-all')));
      expect(find.text('Trạm PowerMe'), findsOneWidget);
      expect(find.text('0 cổng khả dụng'), findsOneWidget);
      expect(find.byKey(const ValueKey('station-road-31')), findsOneWidget);
      expect(find.textContaining('Trụ TRU-12'), findsNothing);
      expect(find.byType(TimeLeftReadout), findsNothing);
      expect(find.byType(ArrivalWaitReadout), findsNothing);
      await journey.tap(
        tester,
        find.byKey(const ValueKey('station-result-31')),
      );
      final readout = scenario.arrival
          ? find.byType(ArrivalWaitReadout)
          : find.byType(TimeLeftReadout);
      await journey.reveal(tester, readout);
      expect(readout, findsOneWidget);
      expect(
        scenario.arrival
            ? find.byType(TimeLeftReadout)
            : find.byType(ArrivalWaitReadout),
        findsNothing,
      );
      if (scenario.arrival) {
        expect(
          tester.widget<ArrivalWaitReadout>(readout).estimate!.hasRange,
          true,
        );
        if (scenario.label == 'zero arrival') {
          expect(find.text('Chờ lúc đến: Khoảng 0 phút'), findsOneWidget);
        }
      } else {
        expect(
          tester.widget<TimeLeftReadout>(readout).estimate!.kind,
          EstimateKind.limit,
        );
        expect(find.text('Còn khoảng 10–15 phút'), findsOneWidget);
      }
      final toggle = find.descendant(
        of: readout,
        matching: find.byKey(const Key('estimate-disclosure-toggle')),
      );
      await journey.reveal(tester, toggle);
      final readsBeforeToggle = http.requests.length;
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(http.requests.length, readsBeforeToggle);
      expect(journey.count(http, 'stations'), 1);
      expect(
        http.requests.where((r) => r.path.endsWith('/time-left')),
        isEmpty,
      );
      await tester.pumpWidget(const SizedBox());
    });
  }
}
