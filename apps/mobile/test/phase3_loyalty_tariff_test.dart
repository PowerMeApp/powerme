import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/loyalty/data/api_loyalty_repository.dart';
import 'package:driver_app/features/loyalty/domain/loyalty.dart';
import 'package:driver_app/features/stations/data/api_connector_lookup_repository.dart';
import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_discovery_fixture.dart';
import 'support/phase3_fixture.dart';

void main() {
  test(
    'summary is authoritative despite expired ledger lots; none is a real zero',
    () async {
      var summary = loyaltySummary();
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account()),
          'loyalty' => reply(200, summary),
          'loyalty/transactions' => reply(
            200,
            page([pointEntry('earn', 2500)]),
          ),
          _ => throw StateError('Unexpected request'),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: api,
      );
      addTearDown(session.dispose);
      final scope = AuthScope(
        principalId: await session.signIn(
          'test@example.invalid',
          'fixture password',
        ),
        generation: 1,
      );
      final repo = ApiLoyaltyRepository(session);
      final balance = await repo.read(scope).result;
      expect(balance.availablePoints, 1200);
      expect(balance.earnedTotal, 2500);
      expect(balance.redeemedTotal, 600);
      expect(balance.expiringSoonPoints, 300);
      expect(balance.expiringSoon.single.points, 300);
      expect(balance.asOf.isUtc, true);
      final history = await repo.transactions(scope, 1).result;
      expect(history.items.single.points, 2500);
      expect(balance.availablePoints, 1200);
      summary = loyaltySummary(available: 0, status: 'none');
      expect((await repo.read(scope).result).status, LoyaltyStatus.none);
      summary = {...loyaltySummary(), 'points_available': null};
      await expectLater(repo.read(scope).result, throwsException);
      summary = {
        ...loyaltySummary(available: 0, status: 'none'),
        'points_earned_total': 10,
      };
      await expectLater(repo.read(scope).result, throwsException);
      expect(api.requests.where((r) => r.path.contains('quote')), isEmpty);
    },
  );

  test(
    'typed signed history retains adjust zero and enforces page bounds',
    () async {
      final rows = [
        pointEntry('earn', 600, id: 5),
        pointEntry('redeem', -500, id: 4),
        pointEntry('restore', 500, id: 3),
        pointEntry('expire', -100, id: 2),
        pointEntry('adjust', 0),
      ];
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account()),
          'loyalty/transactions' => reply(
            200,
            page(rows, page: r.queryParameters['page'] as int, total: 25),
          ),
          _ => throw StateError('Unexpected request'),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: api,
      );
      addTearDown(session.dispose);
      final scope = AuthScope(
        principalId: await session.signIn(
          'test@example.invalid',
          'fixture password',
        ),
        generation: 1,
      );
      final repo = ApiLoyaltyRepository(session);
      final first = await repo.transactions(scope, 1).result;
      expect(first.items.map((e) => e.kind), LoyaltyTransactionKind.values);
      expect(first.items.map((e) => e.points), [600, -500, 500, -100, 0]);
      expect(first.hasNext, true);
      expect((await repo.transactions(scope, 2).result).hasNext, false);
      final before = api.requests.length;
      await expectLater(repo.transactions(scope, 0).result, throwsException);
      await expectLater(
        repo.transactions(scope, 100001).result,
        throwsException,
      );
      expect(api.requests.length, before);
      rows[0] = pointEntry('earn', -1);
      await expectLater(repo.transactions(scope, 1).result, throwsException);
    },
  );

  test(
    'both adapters preserve ordered repeated bands and nullable tariff/current',
    () async {
      Object? tariff = tariffFixture();
      final api = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account()),
          'stations' => reply(
            200,
            page([
              {...station('1', 'Trạm'), 'tariff': tariff},
            ]),
          ),
          'connectors/by-code/TRU-12/1' => reply(200, {
            'connector_id': '12',
            'site_name': 'Trạm',
            'connector_no': 1,
            'status': 'Available',
            'is_online': true,
            'tariff': tariff,
          }),
          _ => throw StateError('Unexpected request'),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: api,
      );
      addTearDown(session.dispose);
      await session.signIn('test@example.invalid', 'fixture password');
      final stations = ApiStationRepository(session, '9');
      final lookup = ApiConnectorLookupRepository(session);
      addTearDown(stations.dispose);
      addTearDown(lookup.dispose);
      final hit = (await stations.search(
        '9',
        initialStationSearch,
      )).items.single.station;
      expect(hit.tariff!.periods.length, 6);
      expect(hit.tariff!.periods.last.timeEnd, '24:00');
      expect(hit.tariff!.current!.pricePerKwhVnd, 3800);
      var connector = await lookup.resolve('9', (
        displayCode: 'TRU-12',
        number: 1,
      ));
      expect(connector.tariff!.maxPricePerKwhVnd, 5500);
      tariff = tariffFixture(unknownCurrent: true);
      connector = await lookup.resolve('9', (displayCode: 'TRU-12', number: 1));
      expect(connector.tariff!.current, null);
      tariff = null;
      expect(
        (await lookup.resolve('9', (displayCode: 'TRU-12', number: 1))).tariff,
        null,
      );
      expect(
        (await stations.search(
          '9',
          initialStationSearch,
        )).items.single.station.tariff,
        null,
      );
    },
  );
}
