import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../../payments/application/charging_credit_controller.dart';
import '../../stations/application/station_discovery_controller.dart';
import '../domain/reservation.dart';

final reservationRepositoryProvider = Provider<ReservationRepository>(
  (ref) => throw StateError('Select reservation adapter in composition.'),
);
final reservationControllerProvider =
    NotifierProvider<ReservationController, ReservationState>(
      ReservationController.new,
    );
final reservationQrGuardProvider =
    NotifierProvider<ReservationQrGuard, Reservation?>(ReservationQrGuard.new);

class ReservationQrGuard extends Notifier<Reservation?> {
  @override
  Reservation? build() {
    ref.watch(authScopeProvider);
    return null;
  }

  void select(Reservation booking) {
    if (booking.status == ReservationStatus.fulfilled) state = booking;
  }

  void clear() {
    if (ref.mounted && state != null) state = null;
  }

  void leave(Reservation booking) {
    if (ref.mounted && identical(state, booking)) clear();
  }
}

const _unchanged = Object();

class ReservationState {
  const ReservationState({
    this.target,
    this.preview,
    this.booking,
    this.issue,
    this.busy = false,
    this.loading = false,
    this.uncertain = false,
    this.cancelPending = false,
  });
  final ReservationTarget? target;
  final ReservationPreview? preview;
  final Reservation? booking;
  final String? issue;
  final bool busy, loading, uncertain, cancelPending;
  bool get canCreate =>
      target != null &&
      preview?.eligible == true &&
      !busy &&
      !loading &&
      !uncertain &&
      booking?.isActive != true;
  ReservationState copy({
    Object? target = _unchanged,
    Object? preview = _unchanged,
    Object? booking = _unchanged,
    Object? issue = _unchanged,
    bool? busy,
    bool? loading,
    bool? uncertain,
    bool? cancelPending,
  }) => ReservationState(
    target: identical(target, _unchanged)
        ? this.target
        : target as ReservationTarget?,
    preview: identical(preview, _unchanged)
        ? this.preview
        : preview as ReservationPreview?,
    booking: identical(booking, _unchanged)
        ? this.booking
        : booking as Reservation?,
    issue: identical(issue, _unchanged) ? this.issue : issue as String?,
    busy: busy ?? this.busy,
    loading: loading ?? this.loading,
    uncertain: uncertain ?? this.uncertain,
    cancelPending: cancelPending ?? this.cancelPending,
  );
}

class ReservationController extends Notifier<ReservationState> {
  int _scopeGeneration = 0, _previewGeneration = 0, _readGeneration = 0;
  late AuthScope _scope;
  final _pins = <String, String>{};
  final _views = <Object>{};
  final _cancellations = <void Function()>{};
  Timer? _timer;
  bool _foreground = true, _reading = false;
  String? _actionIssue;

  @override
  ReservationState build() {
    _scope = ref.watch(authScopeProvider);
    ++_scopeGeneration;
    _pins.clear();
    _actionIssue = null;
    ref.listen(discoveryVehicleProvider, (_, _) => clearPreview());
    ref.listen(
      discoveryContextProvider.select((v) => v.origin),
      (_, _) => clearPreview(),
    );
    ref.onDispose(() {
      ++_scopeGeneration;
      ++_readGeneration;
      ++_previewGeneration;
      _timer?.cancel();
      _views.clear();
      _pins.clear();
      _reading = false;
      for (final cancel in _cancellations.toList()) {
        cancel();
      }
      _cancellations.clear();
    });
    return const ReservationState();
  }

  bool _current(int generation) =>
      ref.mounted &&
      generation == _scopeGeneration &&
      identical(_scope, ref.read(authScopeProvider));
  bool _targetCurrent(ReservationTarget t) =>
      identical(t.scope, _scope) &&
      t.locationConsent &&
      identical(t.origin, ref.read(discoveryContextProvider).origin) &&
      t.vehicleId == ref.read(discoveryVehicleProvider);
  Future<T> _read<T>(ReservationRead<T> request) async {
    _cancellations.add(request.cancel);
    try {
      return await request.result;
    } finally {
      _cancellations.remove(request.cancel);
    }
  }

  void clearPreview() {
    ++_previewGeneration;
    if (ref.mounted) {
      state = state.copy(target: null, preview: null, loading: false);
    }
  }

  Future<void> prepare(ReservationTarget target) async {
    if (state.busy || !_targetCurrent(target) || _scope == signedOutScope) {
      return;
    }
    final generation = _scopeGeneration, request = ++_previewGeneration;
    state = state.copy(
      target: target,
      preview: null,
      issue: null,
      loading: true,
    );
    try {
      final preview = await _read(
        ref.read(reservationRepositoryProvider).preview(_scope, target),
      );
      if (_current(generation) &&
          request == _previewGeneration &&
          _targetCurrent(target)) {
        state = state.copy(preview: preview, loading: false);
      }
    } catch (e) {
      if (_current(generation) && request == _previewGeneration) {
        state = state.copy(loading: false, issue: _issue(e));
      }
    }
  }

  Future<String?> create() async {
    final target = state.target;
    if (!state.canCreate || target == null || !_targetCurrent(target)) {
      return null;
    }
    final generation = _scopeGeneration;
    state = state.copy(busy: true, issue: null);
    _actionIssue = null;
    String? number;
    try {
      final result = await _read(
        ref.read(reservationRepositoryProvider).create(_scope, target),
      );
      if (!_current(generation)) return null;
      number = result.number;
      if (result.pin != null && result.status == ReservationStatus.active) {
        _pins[number] = result.pin!;
      }
      state = state.copy(
        preview: null,
        booking: Reservation(
          number: number,
          status: result.status,
          expiresAt: result.expiresAt,
          heldVnd: result.heldVnd,
          feeVnd: 0,
          vehicleId: target.vehicleId,
          connectorId: target.connectorId,
          siteId: target.siteId,
          deliveryState: result.outcome == 'delivery_unknown'
              ? 'unknown'
              : 'accepted',
        ).withPin(_pins[number]),
        uncertain: false,
        busy: false,
        issue: result.outcome == 'delivery_unknown' ? 'delivery_unknown' : null,
      );
      ref.invalidate(chargingCreditProvider);
    } catch (e) {
      if (!_current(generation)) return null;
      final unknown = e is! ReservationFailure || e.uncertain;
      _actionIssue = unknown ? null : _issue(e);
      state = state.copy(
        busy: false,
        preview: null,
        uncertain: unknown,
        issue: unknown ? 'create_unknown' : _issue(e),
      );
    }
    if (_current(generation)) await reconcile();
    return number ?? state.booking?.number;
  }

  Future<void> cancel(String number) async {
    if (state.busy ||
        state.cancelPending ||
        state.booking?.number != number ||
        state.booking?.isActive != true) {
      return;
    }
    final generation = _scopeGeneration;
    state = state.copy(busy: true, cancelPending: true, issue: null);
    _actionIssue = null;
    try {
      await _read(
        ref.read(reservationRepositoryProvider).cancel(_scope, number),
      );
      if (_current(generation)) {
        state = state.copy(busy: false, issue: 'cancel_pending');
      }
    } catch (e) {
      if (!_current(generation)) return;
      // A response is an action summary, not proof of a terminal reservation.
      final uncertain = e is! ReservationFailure || e.uncertain;
      _actionIssue = uncertain ? null : _issue(e);
      state = state.copy(
        busy: false,
        cancelPending: uncertain,
        issue: uncertain ? 'cancel_pending' : _issue(e),
      );
    }
    if (_current(generation)) await reconcile();
  }

  Reservation withMemoryPin(Reservation booking) =>
      booking.withPin(booking.isActive ? _pins[booking.number] : null);
  Future<void> reconcile() async {
    if (_scope == signedOutScope || state.busy || _reading) return;
    _reading = true;
    final generation = _scopeGeneration, read = _readGeneration;
    final scope = _scope;
    try {
      final repo = ref.read(reservationRepositoryProvider);
      final known = state.booking?.isActive == true || state.cancelPending
          ? state.booking?.number
          : null;
      Reservation? booking;
      if (known != null) {
        booking = await _read(repo.detail(scope, known));
      } else {
        final page = await _read(
          repo.list(scope, const ReservationFilter(status: 'active'), 1),
        );
        if (page.items.isNotEmpty) {
          booking = await _read(repo.detail(scope, page.items.first.number));
        }
      }
      if (!_current(generation) || read != _readGeneration) return;
      if (booking != null && !booking.isActive) _pins.remove(booking.number);
      final previous = state.booking;
      final rejected = const [
        'rejected',
        'offline',
      ].contains(booking?.cancellationResult);
      final pending =
          booking?.isActive == true &&
          !rejected &&
          (state.cancelPending || booking!.cancellationPending);
      state = state.copy(
        booking: booking?.withPin(_pins[booking.number]),
        cancelPending: pending,
        uncertain: booking == null ? state.uncertain : false,
        issue: pending
            ? 'cancel_pending'
            : rejected
            ? 'cancel_rejected'
            : booking?.deliveryState == 'unknown'
            ? 'delivery_unknown'
            : _actionIssue ?? (booking == null ? state.issue : null),
      );
      if (booking != null &&
          (previous?.status != booking.status ||
              previous?.heldVnd != booking.heldVnd ||
              previous?.feeVnd != booking.feeVnd)) {
        ref.invalidate(chargingCreditProvider);
      }
      if (known != null) ref.invalidate(reservationDetailProvider(known));
    } catch (e) {
      if (_current(generation) && read == _readGeneration) {
        state = state.copy(issue: _issue(e));
      }
    } finally {
      if (_current(generation)) {
        _reading = false;
        _schedule();
      }
    }
  }

  void visible(Object view, bool value) {
    if (value) {
      _views.add(view);
    } else {
      _views.remove(view);
    }
    if (_views.isEmpty) {
      ++_readGeneration;
      _timer?.cancel();
    } else if (value && _foreground) {
      unawaited(reconcile());
    }
  }

  void foreground(bool value) {
    _foreground = value;
    if (!value) {
      ++_readGeneration;
      _timer?.cancel();
    } else if (_views.isNotEmpty) {
      unawaited(reconcile());
    }
  }

  void _schedule() {
    _timer?.cancel();
    if (_views.isNotEmpty &&
        _foreground &&
        (state.booking?.isActive == true ||
            state.uncertain ||
            state.cancelPending)) {
      _timer = Timer(const Duration(seconds: 5), reconcile);
    }
  }
}

String _issue(Object e) => e is ReservationFailure ? e.code : 'unavailable';

final reservationDetailProvider = FutureProvider.autoDispose
    .family<Reservation, String>((ref, number) async {
      final scope = ref.watch(authScopeProvider);
      if (scope == signedOutScope) {
        throw const ReservationFailure('scope_changed');
      }
      final read = ref
          .read(reservationRepositoryProvider)
          .detail(scope, number);
      ref.onDispose(read.cancel);
      final result = await read.result;
      if (!ref.mounted || !identical(scope, ref.read(authScopeProvider))) {
        throw const ReservationFailure('scope_changed');
      }
      return result;
    }, retry: (_, _) => null);

final reservationListProvider =
    NotifierProvider.autoDispose<
      ReservationListController,
      ReservationListState
    >(ReservationListController.new);

class ReservationListState {
  const ReservationListState({
    this.rows = const ReservationPage(),
    this.filter = const ReservationFilter(),
    this.loading = false,
    this.loaded = false,
    this.issue,
  });
  final ReservationPage<Reservation> rows;
  final ReservationFilter filter;
  final bool loading, loaded;
  final String? issue;
}

class ReservationListController extends Notifier<ReservationListState> {
  int _generation = 0;
  void Function()? _cancel;
  @override
  ReservationListState build() {
    ref.watch(authScopeProvider);
    ++_generation;
    ref.onDispose(() {
      ++_generation;
      _cancel?.call();
    });
    return const ReservationListState();
  }

  Future<void> load({ReservationFilter? filter, bool more = false}) async {
    if (state.loading && filter == null) return;
    if (more && !state.rows.hasNext) return;
    final scope = ref.read(authScopeProvider);
    if (scope == signedOutScope) return;
    final generation = ++_generation;
    _cancel?.call();
    final previous = state;
    final selected = filter ?? state.filter;
    final page = more ? previous.rows.page + 1 : 1;
    state = ReservationListState(
      rows: more ? previous.rows : const ReservationPage(),
      filter: selected,
      loading: true,
      loaded: previous.loaded,
    );
    final read = ref
        .read(reservationRepositoryProvider)
        .list(scope, selected, page);
    _cancel = read.cancel;
    try {
      final result = await read.result;
      if (!ref.mounted ||
          generation != _generation ||
          !identical(scope, ref.read(authScopeProvider))) {
        return;
      }
      final rows = <String, Reservation>{
        if (more)
          for (final x in previous.rows.items) x.number: x,
        for (final x in result.items) x.number: x,
      };
      state = ReservationListState(
        filter: selected,
        loaded: true,
        rows: ReservationPage(
          items: List.unmodifiable(rows.values),
          total: result.total,
          page: result.page,
          pageSize: result.pageSize,
        ),
      );
    } catch (e) {
      if (ref.mounted &&
          generation == _generation &&
          identical(scope, ref.read(authScopeProvider))) {
        state = ReservationListState(
          filter: selected,
          loaded: previous.loaded,
          rows: more ? previous.rows : const ReservationPage(),
          issue: _issue(e),
        );
      }
    }
  }
}

typedef ReservationChildQuery = ({
  String number,
  ReservationCollection kind,
  int page,
  String? type,
  String? status,
  String? dateFrom,
  String? dateTo,
});
final reservationChildrenProvider = FutureProvider.autoDispose
    .family<ReservationPage<ReservationRow>, ReservationChildQuery>((
      ref,
      q,
    ) async {
      final scope = ref.watch(authScopeProvider);
      if (scope == signedOutScope) {
        throw const ReservationFailure('scope_changed');
      }
      final read = ref
          .read(reservationRepositoryProvider)
          .collection(scope, q.number, q.kind, {
            'page': q.page,
            'page_size': 10,
            'type': ?q.type,
            'status': ?q.status,
            'date_from': ?q.dateFrom,
            'date_to': ?q.dateTo,
          });
      ref.onDispose(read.cancel);
      final result = await read.result;
      if (!ref.mounted || !identical(scope, ref.read(authScopeProvider))) {
        throw const ReservationFailure('scope_changed');
      }
      return result;
    }, retry: (_, _) => null);
