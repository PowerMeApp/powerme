import 'package:driver_app/core/domain/charging_capability.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/data/api_charge_session_repository.dart';
import 'package:driver_app/features/charging/domain/charging.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/data/api_connector_lookup_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;
import 'driver_discovery_fixture.dart';
import 't146_session_fixture.dart';
import 'charging_capability_test.dart'
    show modelJson, fitJson, evJson, evFitJson;

const scope = AuthScope(principalId: '7', generation: 1);
void main() {
  test(
    'station QR and progress extensions preserve authoritative fields',
    () async {
      Object? model = modelJson,
          fit = fitJson,
          info = evJson,
          evFit = evFitJson;
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'stations' => reply(
            200,
            page([
              {
                ...station('31', 'PowerMe'),
                'connectors': [
                  {
                    ...(station('31', 'PowerMe')['connectors'] as List).last
                        as Map<String, Object?>,
                    'charger_model': model,
                    'vehicle_fit': fit,
                  },
                ],
              },
            ]),
          ),
          'connectors/by-code/TRU-12/1' => reply(200, {
            'connector_id': '31',
            'display_code': 'TRU-12',
            'connector_no': 1,
            'site_name': 'PowerMe',
            'status': 'Available',
            'is_online': true,
            'charger_model': model,
            'vehicle_fit': fit,
            'tariff': station('31', 'PowerMe')['tariff'],
          }),
          'sessions/78/progress' => reply(200, {
            ...externalProgress(origin: 'app_qr')..remove('billing_mode'),
            'ev_info': info,
            'ev_fit': evFit,
          }),
          _ => throw StateError('Unexpected request ${r.path}'),
        },
      );
      final session = sessionWith(http);
      addTearDown(session.dispose);
      await session.signIn('test@example.invalid', 'password');
      final stations = ApiStationRepository(session, '9');
      addTearDown(stations.dispose);
      final lookup = ApiConnectorLookupRepository(session);
      addTearDown(lookup.dispose);
      final charging = ApiChargeSessionRepository(session);
      for (final malformed in [false, true]) {
        if (malformed) {
          model = false;
          fit = {'effective_kw': 'bad', 'limited_by': 'future'};
          info = {'soc_now': 79.5, 'bulk_soc': 80};
          evFit = {'effective_kw': 90, 'voltage_ok': false};
        }
        final c = (await stations.search(
          '9',
          initialStationSearch,
        )).items.single.station.connectors.single;
        final qr = await lookup.resolve('9', (
          displayCode: 'TRU-12',
          number: 1,
        ));
        expect(c.chargerModel?.code, malformed ? null : 'RHDC120K-YJ-EU');
        expect(qr.chargerModel?.code, c.chargerModel?.code);
        expect(qr.vehicleFit?.effectiveKw, c.vehicleFit?.effectiveKw);
        expect(
          qr.vehicleFit?.limitedBy,
          malformed ? CapabilityLimiter.unknown : CapabilityLimiter.vehicle,
        );
        expect(qr.canRequestStart, true);
        expect(qr.tariff, isNotNull);
        final before = await charging.progress((scope: scope, id: '78')).result;
        expect(before.canStop, true);
        expect(before.consumedWh, 1200);
        expect(before.evInfo?.socNow, malformed ? null : 42);
        expect(before.evInfo?.bulkSoc, 80);
        expect(before.evFit?.effectiveKw, 90);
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
        expect(identical(after.evInfo, before.evInfo), true);
        expect(identical(after.evFit, before.evFit), true);
        expect(after.canStop, before.canStop);
        expect(after.billingMode, ChargingMode.autoFull);
      }
    },
  );
}
