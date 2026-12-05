import 'package:driver_app/core/api/charging_capability_json.dart';
import 'package:driver_app/core/api/charging_estimate_json.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/charging.dart' as ch;
import 'package:driver_app/app/router.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/core/widgets/charging_capability_readout.dart';
import 'package:driver_app/core/widgets/charging_estimate_readout.dart';
import 'package:driver_app/features/charging/presentation/charge_session_readout.dart';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_discovery_fixture.dart';
import 't146_session_fixture.dart';
import 'time_left_test.dart' show timeLeftJson;
import 't146_session_widget_test.dart' as journey;
import 'charging_capability_test.dart'
    show modelJson, fitJson, evJson, evFitJson;

void main() {
  testWidgets('station and QR omit charging specifications', (tester) async {
    final stationJson = station('31', 'PowerMe');
    stationJson['connectors'] = [
      {
        ...(stationJson['connectors'] as List).last as Map<String, Object?>,
        'charger_model': modelJson,
        'vehicle_fit': fitJson,
      },
    ];
    final http = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(id: '7')),
        'stations' => reply(200, page([stationJson])),
        'stations/31/tariff' => reply(200, stationJson['tariff']!),
        'sessions' => reply(200, ownedPageJson([])),
        'connectors/by-code/TRU-12/1' => reply(200, {
          'connector_id': '31',
          'connector_no': 1,
          'display_code': 'TRU-12',
          'site_name': 'PowerMe',
          'status': 'Available',
          'is_online': true,
          'charger_model': modelJson,
          'vehicle_fit': fitJson,
          'tariff': stationJson['tariff'],
        }),
        _ => throw StateError('Unexpected ${r.path}'),
      },
    );
    final camera = await journey.login(tester, http);
    await journey.tap(tester, find.byKey(const Key('toggle-station-map')));
    await journey.tap(tester, find.byKey(const Key('station-result-31')));
    await journey.reveal(tester, find.text('CHAdeMO · 30.5 kW'));
    expect(find.text('CHAdeMO · 30.5 kW'), findsOneWidget);
    expect(find.text('Thông số sạc'), findsNothing);
    expect(find.text('Charging specifications'), findsNothing);
    expect(find.text('RHDC120K-YJ-EU'), findsNothing);
    expect(find.textContaining(RegExp(r'50 kW')), findsNothing);
    journey.container(tester).read(routerProvider).go('/scan');
    await tester.pumpAndSettle();
    camera.emit('TRU-12/1');
    await tester.pumpAndSettle();
    expect(find.text('PowerMe'), findsWidgets);
    expect(find.text('Thông số sạc'), findsNothing);
    expect(find.text('Charging specifications'), findsNothing);
    expect(find.text('RHDC120K-YJ-EU'), findsNothing);
    expect(find.textContaining(RegExp(r'50 kW')), findsNothing);
    expect(
      http.requests.where((r) => r.method == 'POST' && r.path == 'charges'),
      isEmpty,
    );
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'both progress layouts preserve telemetry SOC and time-left authority',
    (tester) async {
      final progress = ChargeProgress(
        status: ch.SessionState.active,
        settlement: ch.SettlementState.pending,
        connection: ch.ConnectionState.online,
        quality: ch.DataQuality.observed,
        updatedAt: DateTime.utc(2026, 11, 29),
        limitValue: null,
        consumedWh: 1200,
        meterStopWh: null,
        energyWh: null,
        estimatedCostVnd: null,
        billingReviewRequired: false,
        evInfo: decodeEvInfo(evJson),
        evFit: decodeEvFit({...evFitJson, 'voltage_ok': false}),
        timeLeft: decodeTimeLeft(timeLeftJson()),
        elapsedSeconds: 300,
      );
      const copy = AppCopy(AppLanguage.english);
      for (final card in [false, true]) {
        await tester.pumpWidget(
          MaterialApp(
            theme: powerMeTheme(),
            home: Scaffold(
              body: SingleChildScrollView(
                child: card
                    ? ChargeProgressCard(progress: progress, copy: copy)
                    : ChargeSessionReadout(
                        copy: copy,
                        progress: progress,
                        waitingForStop: false,
                        hasStopRequest: false,
                      ),
              ),
            ),
          ),
        );
        expect(find.text('Battery level: 42%'), findsOneWidget);
        final readout = tester.widget<EvCapabilityReadout>(
          find.byType(EvCapabilityReadout),
        );
        expect(readout.info!.socNow, 42);
        expect(readout.info!.socAtReport, 30);
        expect(find.byType(TimeLeftReadout), findsOneWidget);
        expect(find.text('Thông số sạc'), findsNothing);
        expect(find.text('Charging specifications'), findsNothing);
        expect(find.text('About 19 min to 80%'), findsNothing);
        expect(find.textContaining('29 min'), findsNothing);
        expect(find.text('Limited by charger'), findsNothing);
        expect(
          find.text('Maximum receiving capability about 90 kW'),
          findsNothing,
        );
        expect(find.textContaining('Estimated capability'), findsNothing);
        expect(find.textContaining('Battery milestone'), findsNothing);
        expect(
          find.text('Vehicle voltage is incompatible with this charger'),
          findsOneWidget,
        );
        expect(find.text('About 10–15 min left'), findsOneWidget);
        final timeLeft = tester.widget<TimeLeftReadout>(
          find.byType(TimeLeftReadout),
        );
        expect(timeLeft.estimate, same(progress.timeLeft));
        expect(timeLeft.usable, true);
        expect(progress.confirmsEnd, false);
        expect(tester.takeException(), isNull);
      }
    },
  );
}
