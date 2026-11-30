import 'package:driver_app/core/api/charging_capability_json.dart';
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
import 't146_session_widget_test.dart' as journey;
import 'charging_capability_test.dart'
    show modelJson, fitJson, evJson, evFitJson;

void main() {
  testWidgets('station and QR use the same selected server capability', (
    tester,
  ) async {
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
    await journey.tap(tester, find.byKey(const Key('station-result-31')));
    await journey.reveal(tester, find.byType(ConnectorCapabilityReadout));
    final stationReadout = tester.widget<ConnectorCapabilityReadout>(
      find.byType(ConnectorCapabilityReadout),
    );
    expect(stationReadout.model!.maxVoltageV, 1000);
    expect(stationReadout.fit!.effectiveKw, 50);
    journey.container(tester).read(routerProvider).go('/scan');
    await tester.pumpAndSettle();
    camera.emit('TRU-12/1');
    await tester.pumpAndSettle();
    await journey.reveal(tester, find.byType(ConnectorCapabilityReadout));
    final qr = tester.widget<ConnectorCapabilityReadout>(
      find.byType(ConnectorCapabilityReadout),
    );
    expect(qr.model!.code, stationReadout.model!.code);
    expect(qr.fit!.limitedBy, stationReadout.fit!.limitedBy);
    expect(qr.fit!.effectiveKw, stationReadout.fit!.effectiveKw);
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
        evFit: decodeEvFit(evFitJson),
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
        await journey.tap(tester, find.text('Charging specifications'));
        expect(find.text('About 19 min to 80%'), findsOneWidget);
        expect(find.textContaining('29 min'), findsNothing);
        expect(find.text('Limited by charger'), findsOneWidget);
        expect(
          find.text('Maximum receiving capability about 90 kW'),
          findsOneWidget,
        );
        expect(find.textContaining('Battery milestone'), findsOneWidget);
        expect(progress.confirmsEnd, false);
        expect(progress.confirmsEnd, false);
        expect(tester.takeException(), isNull);
      }
    },
  );
}
