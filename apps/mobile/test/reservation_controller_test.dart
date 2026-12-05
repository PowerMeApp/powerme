import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:driver_app/features/auth/application/auth_controller.dart';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/reservations/application/reservation_controller.dart';
import 'package:driver_app/features/reservations/domain/reservation.dart';
import 'package:driver_app/features/stations/application/station_discovery_controller.dart';
import 'package:driver_app/features/stations/domain/station_discovery.dart';
import 'package:driver_app/features/stations/domain/map_location.dart';

const scope = AuthScope(principalId: '7', generation: 1);
const origin = DiscoveryOrigin.device(MapLocation(10, 106));
const target = ReservationTarget(
  vehicleId: '17',
  connectorId: '22',
  origin: origin,
  scope: scope,
  locationConsent: true,
);
const policyPreview = ReservationPreview(
  etaSeconds: 120,
  bufferMinutes: 3,
  holdMinutes: 5,
  eligible: true,
  heldVnd: 20000,
  lateCancelFeeVnd: 10000,
  noShowFeeVnd: 20000,
  freeCancelGraceSeconds: 60,
  lateCancelWindowSeconds: 300,
  policyVersion: 'eta-tariff-v1',
);
Reservation booking({
  ReservationStatus status = ReservationStatus.active,
  String? cancellationResult,
}) => Reservation(
  number: '42',
  status: status,
  expiresAt: DateTime.utc(2026, 12, 4, 4),
  heldVnd: status == ReservationStatus.active ? 20000 : 0,
  feeVnd: 0,
  vehicleId: '17',
  connectorId: '22',
  cancellationResult: cancellationResult,
);

class Context extends DiscoveryContext {
  @override
  DiscoveryContextState build() => const DiscoveryContextState(origin: origin);
}

class Repository implements ReservationRepository {
  int creates = 0, cancels = 0, reads = 0;
  Completer<ReservationCreated>? pending;
  bool lost = false, cancelUnknown = false;
  bool cancelDenied = false;
  Reservation current = booking();
  ReservationRead<T> value<T>(T x) => ReservationRead(Future.value(x), () {});
  @override
  ReservationRead<ReservationPreview> preview(
    AuthScope s,
    ReservationTarget t,
  ) => value(previewValue);
  ReservationPreview previewValue = policyPreview;
  @override
  ReservationRead<ReservationCreated> create(AuthScope s, ReservationTarget t) {
    creates++;
    return ReservationRead(
      lost
          ? Future.error(
              const ReservationFailure('unavailable', uncertain: true),
            )
          : pending?.future ??
                Future.value(
                  ReservationCreated(
                    number: '42',
                    expiresAt: current.expiresAt,
                    status: current.status,
                    outcome: 'delivery_unknown',
                    heldVnd: 20000,
                    pin: '001234',
                  ),
                ),
      () {},
    );
  }

  @override
  ReservationRead<ReservationPage<Reservation>> list(
    AuthScope s,
    ReservationFilter f,
    int p,
  ) {
    reads++;
    return value(
      ReservationPage(
        items: current.isActive ? [current] : [],
        total: current.isActive ? 1 : 0,
      ),
    );
  }

  @override
  ReservationRead<Reservation> detail(AuthScope s, String n) => value(current);
  @override
  ReservationRead<void> cancel(AuthScope s, String n) {
    cancels++;
    return ReservationRead(
      cancelDenied
          ? Future.error(const ReservationFailure('invalid_input'))
          : cancelUnknown
          ? Future.error(
              const ReservationFailure('cancel_unconfirmed', uncertain: true),
            )
          : Future.value(),
      () {},
    );
  }

  @override
  ReservationRead<ReservationPage<ReservationRow>> collection(
    AuthScope s,
    String n,
    ReservationCollection c,
    Map<String, Object> q,
  ) => value(const ReservationPage());
}

ProviderContainer setup(Repository repo) => ProviderContainer(
  overrides: [
    authScopeProvider.overrideWithValue(scope),
    discoveryVehicleProvider.overrideWithValue('17'),
    discoveryContextProvider.overrideWith(Context.new),
    reservationRepositoryProvider.overrideWithValue(repo),
  ],
);

void main() {
  for (final result in ['rejected', 'offline']) {
    test(
      'cancel $result releases local pending and permits a deliberate fresh cancel',
      () async {
        final repo = Repository()..cancelUnknown = true;
        final c = setup(repo);
        addTearDown(c.dispose);
        final controller = c.read(reservationControllerProvider.notifier);
        await controller.prepare(target);
        await controller.create();
        await controller.cancel('42');
        repo.current = booking(cancellationResult: result);
        await controller.reconcile();
        expect(c.read(reservationControllerProvider).cancelPending, false);
        expect(c.read(reservationControllerProvider).issue, 'cancel_rejected');
        await controller.cancel('42');
        expect(repo.cancels, 2);
      },
    );
  }
  test(
    'definitive cancel 4xx leaves retry available and keeps actionable issue after GET',
    () async {
      final repo = Repository()..cancelDenied = true;
      final c = setup(repo);
      addTearDown(c.dispose);
      final controller = c.read(reservationControllerProvider.notifier);
      await controller.prepare(target);
      await controller.create();
      await controller.cancel('42');
      expect(c.read(reservationControllerProvider).cancelPending, false);
      expect(c.read(reservationControllerProvider).issue, 'invalid_input');
      await controller.reconcile();
      expect(c.read(reservationControllerProvider).issue, 'invalid_input');
      await controller.cancel('42');
      expect(repo.cancels, 2);
    },
  );
  test(
    'double tap creates once; one-time leading-zero PIN survives GET and vehicle changes',
    () async {
      final repo = Repository()..pending = Completer();
      final c = setup(repo);
      addTearDown(c.dispose);
      final controller = c.read(reservationControllerProvider.notifier);
      await controller.prepare(target);
      final first = controller.create();
      await controller.create();
      expect(repo.creates, 1);
      repo.pending!.complete(
        ReservationCreated(
          number: '42',
          expiresAt: repo.current.expiresAt,
          status: ReservationStatus.active,
          outcome: 'accepted',
          heldVnd: 20000,
          pin: '001234',
        ),
      );
      await first;
      await controller.reconcile();
      expect(c.read(reservationControllerProvider).booking!.pin, '001234');
      c.updateOverrides([
        authScopeProvider.overrideWithValue(scope),
        discoveryVehicleProvider.overrideWithValue('99'),
        discoveryContextProvider.overrideWith(Context.new),
        reservationRepositoryProvider.overrideWithValue(repo),
      ]);
      expect(c.read(reservationControllerProvider).booking!.pin, '001234');
    },
  );
  test(
    'lost response reconciles without another POST or invented PIN',
    () async {
      final repo = Repository()..lost = true;
      final c = setup(repo);
      addTearDown(c.dispose);
      final controller = c.read(reservationControllerProvider.notifier);
      await controller.prepare(target);
      await controller.create();
      await controller.create();
      expect(repo.creates, 1);
      expect(repo.reads, greaterThan(0));
      expect(c.read(reservationControllerProvider).booking!.pin, isNull);
    },
  );
  test(
    'cancel 409 stays pending until server terminal and clears PIN',
    () async {
      final repo = Repository()..cancelUnknown = true;
      final c = setup(repo);
      addTearDown(c.dispose);
      final controller = c.read(reservationControllerProvider.notifier);
      await controller.prepare(target);
      await controller.create();
      await controller.cancel('42');
      expect(c.read(reservationControllerProvider).cancelPending, true);
      expect(c.read(reservationControllerProvider).booking!.isActive, true);
      await controller.cancel('42');
      expect(repo.cancels, 1);
      repo.current = booking(status: ReservationStatus.cancelledFree);
      await controller.reconcile();
      expect(c.read(reservationControllerProvider).booking!.pin, isNull);
      expect(c.read(reservationControllerProvider).cancelPending, false);
    },
  );
  test('scope change discards a late POST and its PIN', () async {
    final repo = Repository()..pending = Completer();
    final c = setup(repo);
    addTearDown(c.dispose);
    final controller = c.read(reservationControllerProvider.notifier);
    await controller.prepare(target);
    final work = controller.create();
    c.updateOverrides([
      authScopeProvider.overrideWithValue(
        const AuthScope(principalId: '8', generation: 2),
      ),
      discoveryVehicleProvider.overrideWithValue('17'),
      discoveryContextProvider.overrideWith(Context.new),
      reservationRepositoryProvider.overrideWithValue(repo),
    ]);
    c.read(reservationControllerProvider);
    repo.pending!.complete(
      ReservationCreated(
        number: '42',
        expiresAt: repo.current.expiresAt,
        status: ReservationStatus.active,
        outcome: 'accepted',
        heldVnd: 20000,
        pin: '001234',
      ),
    );
    await work;
    expect(c.read(reservationControllerProvider).booking, isNull);
  });
}
