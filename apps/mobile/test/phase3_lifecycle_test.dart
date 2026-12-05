import 'dart:async';
import 'package:driver_app/features/profile/domain/driver_profile.dart';
import 'package:driver_app/core/l10n/app_copy.dart';
import 'package:driver_app/core/theme/powerme_theme.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/loyalty/application/loyalty_controller.dart';
import 'package:driver_app/features/loyalty/domain/loyalty.dart';
import 'package:driver_app/features/stations/application/connector_lookup_controller.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/data/driver_tariff.dart';
import 'package:driver_app/features/stations/domain/connector_lookup.dart';
import 'package:driver_app/features/stations/domain/station.dart';
import 'package:driver_app/features/stations/domain/station_tariff.dart';
import 'package:driver_app/features/stations/presentation/tariff_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'support/phase3_fixture.dart';

const _a = AuthScope(principalId: '7', generation: 1);
const _b = AuthScope(principalId: '8', generation: 2);

void main() {
  test(
    'history owns page retries, duplicate taps and cancelled late responses',
    () async {
      final repo = _History();
      final container = ProviderContainer(
        overrides: [
          authScopeProvider.overrideWithValue(_a),
          loyaltyBalanceRepositoryProvider.overrideWithValue(repo),
        ],
      );
      addTearDown(container.dispose);
      container.listen(loyaltyControllerProvider, (_, _) {});
      final controller = container.read(loyaltyControllerProvider.notifier);
      final route = Object();
      controller.setVisible(route, true);
      await container.pump();
      expect(
        container.read(loyaltyControllerProvider).balance!.availablePoints,
        1200,
      );
      controller.retryHistory();
      controller.loadMoreHistory();
      expect(repo.pending, hasLength(1));
      repo.complete(0, 1);
      await container.pump();
      controller.loadMoreHistory();
      controller.loadMoreHistory();
      expect(repo.pending, hasLength(2));
      repo.pending[1].completeError(StateError('history unavailable'));
      await container.pump();
      expect(
        container.read(loyaltyControllerProvider).historyUnavailable,
        true,
      );
      expect(
        container.read(loyaltyControllerProvider).balance!.availablePoints,
        1200,
      );
      controller.retryHistory();
      expect(repo.pages, [1, 2, 2]);
      repo.complete(2, 2);
      await container.pump();
      expect(container.read(loyaltyControllerProvider).history!.hasNext, false);
      controller.loadMoreHistory();
      expect(repo.pending, hasLength(3));
      controller.refresh();
      expect(repo.pages.last, 1);
      controller.setVisible(route, false);
      expect(repo.cancelled, contains(3));
      repo.complete(3, 1);
      await container.pump();
      expect(container.read(loyaltyControllerProvider).history, null);
      controller.setVisible(route, true);
      container.updateOverrides([
        authScopeProvider.overrideWithValue(_b),
        loyaltyBalanceRepositoryProvider.overrideWithValue(repo),
      ]);
      container.read(loyaltyControllerProvider);
      await container.pump();
      expect(repo.cancelled, contains(4));
      repo.complete(4, 1);
      await container.pump();
      expect(container.read(loyaltyControllerProvider).history, null);
      container
          .read(loyaltyControllerProvider.notifier)
          .setVisible(Object(), true);
      repo.complete(5, 1);
      await container.pump();
      expect(container.read(loyaltyControllerProvider).balance!.scope, _b);
      expect(container.read(loyaltyControllerProvider).history!.page, 1);
    },
  );

  test(
    'history append retains rows on failure, deduplicates and drops old-owner replies',
    () async {
      final repo = _History();
      final container = ProviderContainer(
        overrides: [
          authScopeProvider.overrideWithValue(_a),
          loyaltyBalanceRepositoryProvider.overrideWithValue(repo),
        ],
      );
      addTearDown(container.dispose);
      container.listen(loyaltyControllerProvider, (_, _) {});
      final controller = container.read(loyaltyControllerProvider.notifier);
      final route = Object();
      List<String>? ids() => container
          .read(loyaltyControllerProvider)
          .history
          ?.items
          .map((row) => row.id)
          .toList();
      controller.setVisible(route, true);
      repo.complete(0, 1, ids: ['1', '2']);
      await container.pump();
      controller.loadMoreHistory();
      controller.loadMoreHistory();
      expect(repo.pages, [1, 2]);
      repo.pending[1].completeError(StateError('offline'));
      await container.pump();
      expect(ids(), ['1', '2']);
      expect(container.read(loyaltyControllerProvider).requestedPage, 2);
      controller.loadMoreHistory();
      expect(repo.pages, [1, 2]);
      controller.retryHistory();
      controller.retryHistory();
      expect(repo.pages, [1, 2, 2]);
      repo.complete(2, 2, ids: ['2', '3', '3']);
      await container.pump();
      expect(ids(), ['1', '2', '3']);
      controller.loadMoreHistory();
      expect(repo.pages, [1, 2, 2]);
      controller.refresh();
      expect(ids(), isNull);
      repo.complete(3, 1, ids: ['4']);
      await container.pump();
      expect(ids(), ['4']);
      controller.loadMoreHistory();
      container.updateOverrides([
        authScopeProvider.overrideWithValue(_b),
        loyaltyBalanceRepositoryProvider.overrideWithValue(repo),
      ]);
      container.read(loyaltyControllerProvider);
      expect(repo.cancelled, contains(4));
      repo.complete(4, 2, ids: ['old-owner']);
      await container.pump();
      expect(ids(), isNull);
      final next = container.read(loyaltyControllerProvider.notifier);
      next.setVisible(route, true);
      expect(repo.pages.last, 1);
      next.setVisible(route, false);
      expect(repo.cancelled, contains(5));
      repo.complete(5, 1, ids: ['hidden']);
      await container.pump();
      expect(ids(), isNull);
    },
  );

  test(
    'detail tariff has explicit retry, reads again on reopen, cancels on scope change',
    () async {
      final repo = _Lookup();
      final container = ProviderContainer(
        overrides: [
          authScopeProvider.overrideWithValue(_a),
          discoveryVehicleProvider.overrideWithValue('9'),
          connectorLookupRepositoryProvider.overrideWithValue(repo),
        ],
      );
      addTearDown(container.dispose);
      container
          .read(selectedDiscoveryStationProvider.notifier)
          .select(_station);
      final provider = stationTariffProvider('31');
      var sub = container.listen(provider, (_, _) {});
      expect(repo.pending, hasLength(1));
      repo.pending[0].completeError(StateError('offline'));
      await container.pump();
      await Future<void>.delayed(const Duration(milliseconds: 500));
      expect(container.read(provider).hasError, true);
      expect(repo.pending, hasLength(1));
      container.invalidate(provider);
      container.read(provider);
      await container.pump();
      expect(repo.pending, hasLength(2));
      repo.complete(1, unknown: true);
      await container.pump();
      expect(container.read(provider).requireValue!.current, null);
      sub.close();
      await container.pump();
      sub = container.listen(provider, (_, _) {});
      expect(repo.pending, hasLength(3));
      container.updateOverrides([
        authScopeProvider.overrideWithValue(_b),
        discoveryVehicleProvider.overrideWithValue('9'),
        connectorLookupRepositoryProvider.overrideWithValue(repo),
      ]);
      await container.pump();
      await container.pump();
      expect(repo.cancelled, contains(2));
      repo.complete(2);
      await container.pump();
      expect(container.read(provider).value, null);
      sub.close();
    },
  );

  test(
    'connector refresh cancels transport and ignores late selection result',
    () async {
      final repo = _Lookup();
      final container = ProviderContainer(
        overrides: [
          authScopeProvider.overrideWithValue(_a),
          discoverySessionProvider.overrideWithValue((
            scope: _a,
            vehicleId: '9',
          )),
          connectorLookupRepositoryProvider.overrideWithValue(repo),
        ],
      );
      addTearDown(container.dispose);
      container.listen(connectorLookupProvider, (_, _) {});
      final controller = container.read(connectorLookupProvider.notifier);
      final read = controller.resolve('PM-T96/2');
      repo.complete(0);
      await read;
      final refresh = controller.refresh();
      expect(container.read(connectorLookupProvider).busy, true);
      controller.clear();
      await container.pump();
      expect(repo.cancelled, contains(1));
      repo.complete(1, unknown: true);
      await refresh;
      expect(container.read(connectorLookupProvider).connector, null);
    },
  );

  testWidgets(
    'tariff boundary and route/foreground reopening request reads without choosing a band',
    (tester) async {
      final ict = DateTime.now().toUtc().add(const Duration(hours: 7));
      final next = DateTime.utc(
        ict.year,
        ict.month,
        ict.day,
        ict.hour,
        ict.minute + 1,
      );
      final end = next.day != ict.day
          ? '24:00'
          : '${next.hour.toString().padLeft(2, '0')}:${next.minute.toString().padLeft(2, '0')}';
      final period = TariffPeriod(
        band: TariffBand.normal,
        timeStart: '00:00',
        timeEnd: end,
        pricePerKwhVnd: 3800,
      );
      final tariff = StationTariff(
        currency: 'VND',
        unit: 'kWh',
        timezone: 'Asia/Ho_Chi_Minh',
        effectiveDate: ict.toIso8601String().substring(0, 10),
        current: period,
        maxPricePerKwhVnd: 5500,
        periods: [period],
      );
      final nav = GlobalKey<NavigatorState>();
      var reads = 0;
      await tester.pumpWidget(
        MaterialApp(
          navigatorKey: nav,
          theme: powerMeTheme(),
          home: Scaffold(
            body: SingleChildScrollView(
              child: TariffCard(
                copy: const AppCopy(AppLanguage.vietnamese),
                tariff: tariff,
                onRefresh: () => reads++,
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(seconds: 65));
      expect(reads, 1);
      expect(
        tester.widget<Text>(find.byKey(const Key('tariff-current'))).data,
        contains('3.800'),
      );
      nav.currentState!.push(
        MaterialPageRoute<void>(
          builder: (_) => const Scaffold(body: Text('covered')),
        ),
      );
      await tester.pumpAndSettle();
      nav.currentState!.pop();
      await tester.pumpAndSettle();
      expect(reads, 2);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
    },
  );
}

class _History implements LoyaltyBalanceRepository {
  final pending = <Completer<LoyaltyTransactionPage>>[];
  final pages = <int>[];
  final cancelled = <int>[];
  @override
  LoyaltyRead read(AuthScope scope) => (
    result: Future.value(
      LoyaltyBalance(
        scope: scope,
        status: LoyaltyStatus.active,
        availablePoints: 1200,
        earnedTotal: 2500,
        redeemedTotal: 600,
        expiringSoonPoints: 0,
        expiringWithinDays: 30,
        expiringSoon: const [],
        asOf: DateTime.utc(2026, 11, 29),
      ),
    ),
    cancel: () {},
  );
  @override
  LoyaltyRequest<LoyaltyTransactionPage> transactions(
    AuthScope scope,
    int page,
  ) {
    final index = pending.length;
    final result = Completer<LoyaltyTransactionPage>();
    pending.add(result);
    pages.add(page);
    return (result: result.future, cancel: () => cancelled.add(index));
  }

  void complete(int index, int page, {List<String> ids = const []}) =>
      pending[index].complete(
        LoyaltyTransactionPage(
          items: [
            for (final id in ids)
              LoyaltyTransaction(
                id: id,
                entryNo: 1,
                kind: LoyaltyTransactionKind.earn,
                points: 1,
                expiresAt: null,
                sessionId: null,
                topUpId: null,
                createdAt: DateTime.utc(2026, 12, 1),
              ),
          ],
          page: page,
          pageSize: 20,
          total: 21,
        ),
      );
}

class _Lookup implements ConnectorLookupRepository {
  final pending = <Completer<ResolvedConnector>>[];
  final cancelled = <int>[];
  @override
  Future<ResolvedConnector> resolve(
    String vehicleId,
    ConnectorReference code, {
    Future<void>? cancelled,
  }) {
    final index = pending.length;
    final result = Completer<ResolvedConnector>();
    pending.add(result);
    cancelled?.then((_) => this.cancelled.add(index));
    return result.future;
  }

  void complete(int index, {bool unknown = false}) => pending[index].complete((
    id: '32',
    displayCode: 'PM-T96',
    number: 2,
    stationName: 'PowerMe',
    status: StationStatus.available,
    reportedIssue: false,
    canRequestStart: true,
    suspended: false,
    chargerModel: null,
    vehicleFit: null,
    tariff: driverTariff(tariffFixture(unknownCurrent: unknown)),
  ));
}

const _station = Station(
  id: '31',
  name: 'PowerMe',
  address: null,
  status: StationStatus.available,
  quality: DataQuality.observed,
  updatedAt: null,
  availableCount: 1,
  connectors: [
    StationConnector(
      id: '32',
      displayCode: 'PM-T96',
      number: 2,
      type: 'ccs2',
      powerW: 60000,
      status: StationStatus.available,
      updatedAt: null,
      quality: DataQuality.observed,
    ),
  ],
);
