import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';
import 'package:driver_app/features/stations/domain/station.dart';
import 'package:driver_app/features/stations/domain/station_navigation.dart';
import 'package:driver_app/features/stations/application/navigation_controller.dart';

const scope = AuthScope(principalId: '7', generation: 2);
const station = Station(
  id: '31',
  name: 'Trạm Metro',
  address: null,
  status: StationStatus.available,
  quality: DataQuality.observed,
  updatedAt: null,
  availableCount: 1,
  connectors: [],
  location: MapLocation(10.866, 106.801),
);
const target = NavigationTarget(
  scope: scope,
  vehicleId: '9',
  station: station,
  includeVinFastOnly: false,
);
NavigationLease lease() => NavigationLease(
  id: '11111111-1111-4111-8111-111111111111',
  token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  destination: station.location!,
  proxyBaseUrl: Uri.parse(
    'https://fixture.invalid/api/driver/v1/navigation-sessions/11111111-1111-4111-8111-111111111111/sdk/route/',
  ),
  expiresAt: DateTime.utc(2026, 11, 28),
  renewAfter: const Duration(seconds: 60),
);

class Gps implements MapLocationRepository {
  int calls = 0;
  Object? error;
  Completer<MapLocation>? pending;
  @override
  Future<MapLocation> current() async {
    calls++;
    if (error != null) throw error!;
    return pending?.future ?? const MapLocation(10.8752, 106.8009);
  }
}

class Repo implements NavigationRepository {
  int creates = 0, renews = 0;
  final deleted = <String>[];
  bool failRenew = false;
  Completer<NavigationLease>? pending;
  Completer<NavigationLease>? pendingRenew;
  @override
  NavigationOperation<NavigationLease> create(
    NavigationTarget t, {
    required bool locationConsent,
  }) {
    creates++;
    return NavigationOperation(pending?.future ?? Future.value(lease()), () {});
  }

  @override
  NavigationOperation<NavigationLease> renew(
    NavigationTarget t,
    NavigationLease l,
  ) {
    renews++;
    return NavigationOperation(
      pendingRenew?.future ??
          (failRenew
              ? Future.error(StateError('private URL'))
              : Future.value(l)),
      () {},
    );
  }

  @override
  Future<void> cancel(NavigationTarget t, NavigationLease l) async {
    deleted.add(l.id);
  }
}

class Native implements NavigationBridge {
  int builds = 0, starts = 0, disposals = 0;
  MapLocation? origin;
  bool buildOk = true;
  @override
  Future<bool> buildRoute(MapLocation o, NavigationLease l) async {
    builds++;
    origin = o;
    return buildOk;
  }

  @override
  Future<bool> start() async {
    starts++;
    return true;
  }

  @override
  Future<void> recenter() async {}
  @override
  Future<void> mute(bool value) async {}
  @override
  Future<void> dispose() async {
    disposals++;
  }
}

class DelayedNative extends Native {
  final completed = Completer<void>();
  @override
  Future<void> dispose() {
    disposals++;
    return completed.future;
  }
}

Future<void> settle() async {
  for (var i = 0; i < 12; i++) {
    await Future<void>.value();
  }
}

void main() {
  test(
    'consent gates GPS and lease; duplicate start uses fresh GPS once',
    () async {
      final gps = Gps(), repo = Repo();
      final c = NavigationController(
        target: target,
        repository: repo,
        location: gps,
        isCurrent: () => true,
      );
      addTearDown(c.dispose);
      await c.start(consent: false);
      expect(gps.calls, 0);
      expect(repo.creates, 0);
      await Future.wait([c.start(consent: true), c.start(consent: true)]);
      expect(gps.calls, 1);
      expect(repo.creates, 1);
      expect(c.phase, NavigationPhase.ready);
      final n = Native();
      c.attach(n);
      await c.mapReady(n);
      expect(n.origin!.latitude, 10.8752);
      c.routeBuilt(n);
      c.routeBuilt(n);
      await settle();
      expect(n.starts, 1);
      c.offRoute(n);
      expect(c.phase, NavigationPhase.rerouting);
      c.routeBuilt(n);
      await settle();
      expect(n.starts, 1);
      c.arrived(n);
      c.finished(n);
      await settle();
      expect(c.phase, NavigationPhase.arrived);
      expect(repo.deleted, hasLength(1));
      expect(n.disposals, 1);
    },
  );
  test(
    'late GPS and late create cannot mount; late created lease deleted',
    () async {
      var current = true;
      final gps = Gps()..pending = Completer(), repo = Repo();
      final c = NavigationController(
        target: target,
        repository: repo,
        location: gps,
        isCurrent: () => current,
      );
      final start = c.start(consent: true);
      current = false;
      gps.pending!.complete(const MapLocation(10, 106));
      await start;
      expect(repo.creates, 0);
      c.dispose();
      current = true;
      final r = Repo()..pending = Completer();
      final d = NavigationController(
        target: target,
        repository: r,
        location: Gps(),
        isCurrent: () => current,
      );
      final creating = d.start(consent: true);
      await settle();
      d.suspend();
      r.pending!.complete(lease());
      await creating;
      expect(d.lease, isNull);
      expect(r.deleted, hasLength(1));
      final late = Native();
      d.attach(late);
      await settle();
      expect(late.disposals, 1);
      expect(late.starts, 0);
      d.dispose();
    },
  );
  test('denied GPS never creates lease and supports explicit retry', () async {
    final g = Gps()..error = const LocationFailure(LocationIssue.denied);
    final r = Repo();
    final c = NavigationController(
      target: target,
      repository: r,
      location: g,
      isCurrent: () => true,
    );
    addTearDown(c.dispose);
    await c.start(consent: true);
    expect(c.locationIssue, LocationIssue.denied);
    expect(r.creates, 0);
    g.error = null;
    await c.start(consent: true);
    expect(r.creates, 1);
  });
  testWidgets(
    'renew beyond JWT lifetime, failure stops native and does not auto resume',
    (tester) async {
      var now = Duration.zero;
      final r = Repo();
      final c = NavigationController(
        target: target,
        repository: r,
        location: Gps(),
        isCurrent: () => true,
        elapsed: () => now,
      );
      addTearDown(c.dispose);
      await c.start(consent: true);
      final n = Native();
      c.attach(n);
      await c.mapReady(n);
      c.routeBuilt(n);
      await tester.pump();
      for (var i = 0; i < 17; i++) {
        now += const Duration(seconds: 60);
        await tester.pump(const Duration(seconds: 1));
        await tester.pump();
      }
      expect(r.renews, 17);
      expect(c.phase, NavigationPhase.guiding);
      r.failRenew = true;
      now += const Duration(seconds: 60);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(c.phase, NavigationPhase.failed);
      expect(n.disposals, 1);
      expect(c.lease, isNull);
      await tester.pump(const Duration(minutes: 5));
      expect(r.creates, 1);
    },
  );
  testWidgets(
    'monotonic watchdog expires hung renew and background requires new consent/GPS',
    (tester) async {
      var now = Duration.zero;
      final r = Repo(), g = Gps();
      final c = NavigationController(
        target: target,
        repository: r,
        location: g,
        isCurrent: () => true,
        elapsed: () => now,
      );
      addTearDown(c.dispose);
      await c.start(consent: true);
      final n = Native();
      c.attach(n);
      await c.mapReady(n);
      now = const Duration(seconds: 181);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(c.phase, NavigationPhase.failed);
      expect(n.disposals, 1);
      await c.start(consent: true);
      c.suspend();
      expect(c.phase, NavigationPhase.suspended);
      await tester.pump();
      expect(r.creates, 2);
      await c.start(consent: false);
      expect(r.creates, 2);
      await c.start(consent: true);
      expect(g.calls, 3);
      expect(r.creates, 3);
      c.dispose();
    },
  );
  testWidgets('hung renewal expires; late renewal cannot revive guidance', (
    tester,
  ) async {
    var now = Duration.zero;
    final r = Repo()..pendingRenew = Completer();
    final c = NavigationController(
      target: target,
      repository: r,
      location: Gps(),
      isCurrent: () => true,
      elapsed: () => now,
    );
    await c.start(consent: true);
    final n = Native();
    c.attach(n);
    await c.mapReady(n);
    c.routeBuilt(n);
    await tester.pump();
    now = const Duration(seconds: 60);
    await tester.pump(const Duration(seconds: 1));
    expect(r.renews, 1);
    now = const Duration(seconds: 181);
    await tester.pump(const Duration(seconds: 1));
    expect(c.phase, NavigationPhase.failed);
    r.pendingRenew!.complete(lease());
    await tester.pump();
    expect(c.lease, isNull);
    expect(n.disposals, 1);
    expect(n.starts, 1);
    c.dispose();
  });
  test(
    'two explicit cycles use fresh GPS and dispose each native once',
    () async {
      final r = Repo(), g = Gps();
      final c = NavigationController(
        target: target,
        repository: r,
        location: g,
        isCurrent: () => true,
      );
      await c.start(consent: true);
      final first = Native();
      c.attach(first);
      await c.mapReady(first);
      c.routeBuilt(first);
      await settle();
      c.stop();
      await c.start(consent: true);
      final second = Native();
      c.attach(second);
      await c.mapReady(second);
      c.routeBuilt(second);
      await settle();
      c.routeBuilt(first);
      c.arrived(first);
      expect(second.starts, 1);
      expect(c.phase, NavigationPhase.guiding);
      c.suspend();
      c.dispose();
      await settle();
      expect(g.calls, 2);
      expect(r.creates, 2);
      expect(r.deleted, hasLength(2));
      expect(first.disposals, 1);
      expect(second.disposals, 1);
    },
  );
  testWidgets(
    'scope change during renew stops guidance before lease response',
    (tester) async {
      var current = true, now = Duration.zero;
      final r = Repo()..pendingRenew = Completer();
      final c = NavigationController(
        target: target,
        repository: r,
        location: Gps(),
        isCurrent: () => current,
        elapsed: () => now,
      );
      await c.start(consent: true);
      final n = Native();
      c.attach(n);
      await c.mapReady(n);
      now = const Duration(seconds: 60);
      await tester.pump(const Duration(seconds: 1));
      current = false;
      await tester.pump(const Duration(seconds: 1));
      expect(c.lease, isNull);
      expect(n.disposals, 1);
      r.pendingRenew!.complete(lease());
      await tester.pump();
      expect(c.lease, isNull);
      c.dispose();
    },
  );
  test('pending native cleanup retains view and gates restart', () async {
    final r = Repo(), g = Gps();
    final c = NavigationController(
      target: target,
      repository: r,
      location: g,
      isCurrent: () => true,
    );
    await c.start(consent: true);
    final n = DelayedNative();
    c.attach(n);
    await c.mapReady(n);
    c.routeBuilt(n);
    await settle();
    final stopped = c.stop();
    expect(c.lease, isNull);
    expect(c.showSurface, true);
    expect(c.closing, true);
    final restarting = c.start(consent: true);
    await settle();
    expect(r.creates, 1);
    expect(n.disposals, 1);
    c.routeBuilt(n);
    c.arrived(n);
    expect(c.phase, NavigationPhase.stopped);
    n.completed.complete();
    await stopped;
    await restarting;
    expect(r.creates, 2);
    expect(g.calls, 2);
    c.dispose();
    await settle();
  });
  test(
    'route failure sanitized; dispose once and all callbacks ignored',
    () async {
      final r = Repo();
      final c = NavigationController(
        target: target,
        repository: r,
        location: Gps(),
        isCurrent: () => true,
      );
      await c.start(consent: true);
      final n = Native()..buildOk = false;
      c.attach(n);
      await c.mapReady(n);
      await settle();
      expect(c.phase, NavigationPhase.failed);
      expect(n.disposals, 1);
      c.routeBuilt(n);
      c.arrived(n);
      c.finished(n);
      c.dispose();
      await settle();
      expect(n.starts, 0);
      expect(n.disposals, 1);
    },
  );
}
