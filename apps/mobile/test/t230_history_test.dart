import 'package:driver_app/features/stations/data/api_station_repository.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'driver_discovery_fixture.dart' as discovery;
import 'package:driver_app/features/charging/data/api_charge_session_repository.dart';
import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:driver_app/core/api/api_config.dart';
import 'package:driver_app/core/api/driver_api_session.dart';
import 'package:driver_app/core/domain/history_month.dart';
import 'package:driver_app/core/widgets/history_month_selector.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/application/owned_sessions_controller.dart';
import 'package:driver_app/features/charging/data/api_owned_session_repository.dart';
import 'package:driver_app/features/charging/domain/owned_sessions.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/stations/data/api_connector_lookup_repository.dart';
import 'driver_api_fixture.dart';
import 't146_session_fixture.dart';
import 't146_owned_sessions_test.dart' as old;

void main() {
  test(
    'owned history sends exact server filters and ICT month boundaries',
    () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'sessions' => reply(
            200,
            ownedPageJson([], page: r.queryParameters['page'] as int),
          ),
          _ => throw StateError(r.path),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: http,
      );
      addTearDown(session.dispose);
      await session.signIn('driver@example.invalid', 'fixture');
      final repo = ApiOwnedSessionRepository(session);
      await repo
          .list(
            old.scopeA,
            view: OwnedSessionView.all,
            filter: const OwnedSessionFilter(
              month: HistoryMonth(2026, 12),
              siteId: '4',
              vehicleId: '9',
            ),
            page: 2,
          )
          .result;
      expect(http.requests.last.queryParameters, {
        'view': 'all',
        'page': 2,
        'page_size': 20,
        'from': '2026-11-30T17:00:00.000Z',
        'to': '2026-12-31T17:00:00.000Z',
        'site_id': '4',
        'vehicle_id': '9',
      });
      final count = http.requests.length;
      await expectLater(
        repo
            .list(
              old.scopeA,
              view: OwnedSessionView.all,
              filter: const OwnedSessionFilter(siteId: 'bad'),
            )
            .result,
        throwsA(isA<ChargeSessionException>()),
      );
      expect(http.requests.length, count);
    },
  );
  test(
    'available connector with suspended true cannot request start',
    () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          _ => reply(200, {
            'connector_id': '31',
            'site_name': 'Site',
            'is_online': true,
            'status': 'Available',
            'display_code': 'PM-01',
            'connector_no': 8,
            'suspended': true,
          }),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: http,
      );
      addTearDown(session.dispose);
      await session.signIn('driver@example.invalid', 'fixture');
      final repo = ApiConnectorLookupRepository(session);
      addTearDown(repo.dispose);
      final result = await repo.resolve('9', (displayCode: 'PM-01', number: 8));
      expect(result.suspended, isTrue);
      expect(result.canRequestStart, isFalse);
      expect(http.requests.where((r) => r.method == 'POST').length, 1);
    },
  );
  testWidgets('filter replacement, append and auth change reject late pages', (
    tester,
  ) async {
    final repo = _Repository();
    final c = ProviderContainer(
      overrides: [
        authScopeProvider.overrideWith(
          (ref) => ref.watch(old.testScopeProvider),
        ),
        ownedSessionRepositoryProvider.overrideWithValue(repo),
      ],
    );

    const a = OwnedSessionFilter(month: HistoryMonth(2026, 12));
    const b = OwnedSessionFilter(month: HistoryMonth(2027, 1), siteId: '4');
    final la = c.listen(filteredSessionHistoryControllerProvider(a), (_, _) {});
    final ca = la.read();
    ca.setVisible(true);
    expect(repo.requests.length, 1);
    la.close();
    await tester.pump();
    final lb = c.listen(filteredSessionHistoryControllerProvider(b), (_, _) {});
    final cb = lb.read();
    cb.setVisible(true);
    repo.complete(0);
    await tester.pump();
    expect(cb.items, isEmpty);
    repo.complete(1, total: 21);
    await tester.pump();
    expect(cb.items.single.id, '78');
    cb.loadMore();
    expect(repo.requests.last.page, 2);
    c.read(old.testScopeProvider.notifier).change(old.scopeB);
    await tester.pump();
    final fresh = lb.read();
    await tester.pump();
    repo.complete(2);
    await tester.pump();
    expect(repo.cancelled, contains(b));
    expect(fresh, same(lb.read()));
    expect(fresh, isNot(same(cb)));
    expect(fresh.items, isEmpty);
    lb.close();
    c.dispose();
    await tester.pump();
  });
  test(
    'malformed new statement fields preserve exact settled debit on the real API path',
    () async {
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          _ => reply(200, {
            'session_id': '78',
            'driver_id': '7',
            'energy_wh': 0,
            'amount_vnd': 4799,
            'earned_points': 0,
            'created_at': '2026-12-01T03:00:00Z',
            'segments': [null],
            'adjustments': null,
            'meter_values': false,
            'gross_vnd': 4800,
            'rounding_vnd': -1,
            'credit_capped_vnd': 1,
          }),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: http,
      );
      addTearDown(session.dispose);
      await session.signIn('driver@example.invalid', 'fixture');
      final statement = await ApiChargeSessionRepository(
        session,
      ).statement((scope: old.scopeA, id: '78')).result;
      expect(statement.amountVnd, 4799);
      expect(statement.energyWh, 0);
      expect(statement.details!.roundingVnd, -1);
      expect(statement.details!.segments, isEmpty);
      expect(statement.details!.meters, isEmpty);
    },
  );
  test(
    'server-approved Type2 result is retained for a CCS2 vehicle with its AC fit',
    () async {
      final site = discovery.station('4', 'AC site');
      final connectors = site['connectors'] as List;
      site['connectors'] = [
        {
          ...connectors.first as Map<String, Object?>,
          'connector_type': 'type2',
          'max_power_kw': 22,
          'vehicle_fit': {
            'compatible': true,
            'effective_kw': 11,
            'limited_by': 'vehicle',
          },
        },
      ];
      final model = {
        ...vf8,
        'connector_type': 'ccs2',
        'max_ac_kw': 11,
        'max_dc_kw': 150,
      };
      final http = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(
            200,
            account(
              id: '7',
              vehicles: [ownVehicle(model: model)],
            ),
          ),
          'stations' => reply(200, discovery.page([site])),
          _ => throw StateError(r.path),
        },
      );
      final session = DriverApiSession(
        ApiConfig.parse('https://fixture.invalid/api/driver/v1'),
        adapter: http,
      );
      addTearDown(session.dispose);
      await session.signIn('driver@example.invalid', 'fixture');
      final repository = ApiStationRepository(session, '9');
      addTearDown(repository.dispose);
      final result = await repository.search('9', initialStationSearch);
      final connector = result.items.single.station.connectors.single;
      expect(connector.type, 'Type 2');
      expect(connector.vehicleFit!.compatible, isTrue);
      expect(connector.vehicleFit!.effectiveKw, 11);
    },
  );
  test('ICT grouping does not duplicate a month across appended pages', () {
    final rows = [
      DateTime.parse('2026-12-31T17:00:00Z'),
      DateTime.parse('2026-12-31T16:59:00Z'),
      DateTime.parse('2026-12-20T00:00:00Z'),
    ];
    expect(
      [
        for (var i = 0; i < rows.length; i++)
          beginsHistoryMonth(rows, i, (r) => r),
      ],
      [true, true, false],
    );
    expect(HistoryMonth.of(rows.first), const HistoryMonth(2027, 1));
  });
}

class _Repository implements OwnedSessionRepository {
  final requests =
      <
        ({
          Completer<OwnedSessionPage> result,
          AuthScope scope,
          OwnedSessionFilter filter,
          int page,
        })
      >[];
  int cancels = 0;
  final cancelled = <OwnedSessionFilter>[];
  @override
  ChargeSessionRead<OwnedSessionPage> list(
    AuthScope scope, {
    required OwnedSessionView view,
    OwnedSessionFilter filter = const OwnedSessionFilter(),
    int page = 1,
    int pageSize = 20,
  }) {
    final request = (
      result: Completer<OwnedSessionPage>(),
      scope: scope,
      filter: filter,
      page: page,
    );
    requests.add(request);
    return (
      result: request.result.future,
      cancel: () {
        cancels++;
        cancelled.add(filter);
      },
    );
  }

  void complete(int i, {int total = 1}) {
    final r = requests[i];
    r.result.complete(
      OwnedSessionPage(
        items: [
          decodeOwnedSessionPage(
            ownedPageJson([ownedSessionJson()]),
            scope: r.scope,
            page: 1,
            pageSize: 20,
          ).items.single,
        ],
        total: total,
        page: r.page,
        pageSize: 20,
      ),
    );
  }
}
