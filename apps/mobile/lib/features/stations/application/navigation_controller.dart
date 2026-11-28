import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/map_location.dart';
import '../domain/station_navigation.dart';
import 'station_discovery_controller.dart';

final navigationRepositoryProvider = Provider<NavigationRepository>(
  (ref) => throw StateError('Navigation adapter not composed'),
);
final navigationAvailableProvider = Provider<bool>((ref) => false);
final navigationTargetAllowedProvider = Provider.autoDispose
    .family<bool, NavigationTarget>((ref, target) {
      final session = ref.watch(discoverySessionProvider);
      return ref.watch(navigationAvailableProvider) &&
          identical(session.scope, target.scope) &&
          session.vehicleId == target.vehicleId &&
          target.vehicleId.isNotEmpty &&
          identical(
            ref.watch(selectedDiscoveryStationProvider),
            target.station,
          ) &&
          target.station.location?.valid == true &&
          ref.watch(discoveryContextProvider).includeVinFastOnly ==
              target.includeVinFastOnly;
    });

enum NavigationPhase {
  idle,
  locating,
  creating,
  ready,
  building,
  guiding,
  rerouting,
  arrived,
  suspended,
  stopped,
  failed,
}

class NavigationController extends ChangeNotifier {
  NavigationController({
    required this.target,
    required this.repository,
    required this.location,
    required this.isCurrent,
    Duration Function()? elapsed,
  }) {
    _watch.start();
    _elapsed = elapsed ?? (() => _watch.elapsed);
  }
  final NavigationTarget target;
  final NavigationRepository repository;
  final MapLocationRepository location;
  final bool Function() isCurrent;
  final Stopwatch _watch = Stopwatch();
  late final Duration Function() _elapsed;
  NavigationPhase phase = NavigationPhase.idle;
  LocationIssue? locationIssue;
  NavigationLease? lease;
  NavigationLease? surfaceLease;
  MapLocation? surfaceOrigin;
  NavigationFailure? failure;
  Future<void> _cleanup = Future.value();
  bool closing = false;
  bool get showSurface => surfaceLease != null;
  MapLocation? origin;
  NavigationProgress? progress;
  bool muted = false;
  bool _disposed = false, _renewing = false, _started = false, _built = false;
  int _generation = 0;
  NavigationBridge? _native;
  NavigationOperation<NavigationLease>? _operation;
  Timer? _timer;
  Duration _deadline = Duration.zero, _renewAt = Duration.zero;
  Duration? _buildDeadline;
  bool get busy =>
      phase == NavigationPhase.locating || phase == NavigationPhase.creating;
  bool get canMount =>
      lease != null &&
      !_disposed &&
      _valid() &&
      const {
        NavigationPhase.ready,
        NavigationPhase.building,
        NavigationPhase.guiding,
        NavigationPhase.rerouting,
      }.contains(phase);
  bool _valid() => !_disposed && isCurrent();
  bool _current(int generation) => _valid() && generation == _generation;
  void _emit() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start({required bool consent}) async {
    if (!consent || !_valid()) return;
    if (closing) await _cleanup;
    if (!_valid() || busy || lease != null || closing) return;
    final generation = ++_generation;
    locationIssue = null;
    failure = null;
    progress = null;
    muted = false;
    phase = NavigationPhase.locating;
    _emit();
    try {
      final position = await location.current().timeout(
        const Duration(seconds: 20),
      );
      if (!_current(generation)) return;
      if (!position.valid) {
        throw const LocationFailure(LocationIssue.unavailable);
      }
      origin = position;
      phase = NavigationPhase.creating;
      _emit();
      final began = _elapsed();
      final op = _operation = repository.create(
        target,
        locationConsent: consent,
      );
      final created = await op.result;
      if (!_current(generation)) {
        unawaited(_delete(created));
        return;
      }
      _operation = null;
      lease = created;
      surfaceLease = created;
      surfaceOrigin = position;
      _deadline = began + NavigationLease.lifetime;
      _renewAt = began + created.renewAfter;
      if (_elapsed() >= _deadline) {
        stop(as: NavigationPhase.failed);
        return;
      }
      _started = _built = false;
      _buildDeadline = _elapsed() + const Duration(seconds: 30);
      phase = NavigationPhase.ready;
      _timer = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
      _emit();
    } catch (error) {
      if (!_current(generation)) return;
      if (error is LocationFailure) locationIssue = error.issue;
      if (error is NavigationException) failure = error.failure;
      stop(as: NavigationPhase.failed);
    }
  }

  void attach(NavigationBridge bridge) {
    if (!canMount || _native != null) {
      unawaited(bridge.dispose());
      return;
    }
    _native = bridge;
  }

  bool _accept(NavigationBridge bridge) =>
      _valid() && identical(_native, bridge) && lease != null;
  Future<void> mapReady(NavigationBridge bridge) async {
    if (!_accept(bridge) || _built) return;
    _built = true;
    phase = NavigationPhase.building;
    _buildDeadline = _elapsed() + const Duration(seconds: 30);
    _emit();
    try {
      final ok = await bridge.buildRoute(origin!, lease!);
      if (_accept(bridge) && !ok) stop(as: NavigationPhase.failed);
    } catch (_) {
      if (_accept(bridge)) stop(as: NavigationPhase.failed);
    }
  }

  void routeBuilt(NavigationBridge bridge) {
    if (!_accept(bridge)) return;
    _buildDeadline = null;
    if (_started) {
      phase = NavigationPhase.guiding;
      _emit();
      return;
    }
    _started = true;
    unawaited(_startNative(bridge));
  }

  Future<void> _startNative(NavigationBridge bridge) async {
    try {
      final ok = await bridge.start();
      if (!_accept(bridge)) return;
      if (!ok) {
        stop(as: NavigationPhase.failed);
        return;
      }
      phase = NavigationPhase.guiding;
      _emit();
    } catch (_) {
      if (_accept(bridge)) stop(as: NavigationPhase.failed);
    }
  }

  void buildFailed(NavigationBridge bridge) {
    if (_accept(bridge)) stop(as: NavigationPhase.failed);
  }

  void offRoute(NavigationBridge bridge) {
    if (!_accept(bridge) || !_started) return;
    phase = NavigationPhase.rerouting;
    _buildDeadline = _elapsed() + const Duration(seconds: 30);
    _emit();
  }

  void updateProgress(NavigationBridge bridge, NavigationProgress value) {
    if (!_accept(bridge)) return;
    progress = value;
    _emit();
  }

  void arrived(NavigationBridge bridge) {
    if (_accept(bridge)) stop(as: NavigationPhase.arrived);
  }

  void finished(NavigationBridge bridge) {
    if (_accept(bridge)) stop();
  }

  Future<void> recenter() async {
    final native = _native;
    if (native == null) return;
    try {
      await native.recenter();
    } catch (_) {}
  }

  Future<void> toggleMute() async {
    final native = _native;
    if (native == null) return;
    final value = !muted;
    try {
      await native.mute(value);
      if (_accept(native)) {
        muted = value;
        _emit();
      }
    } catch (_) {}
  }

  void _tick() {
    if (!_valid()) {
      stop();
      return;
    }
    final now = _elapsed();
    if (now >= _deadline ||
        (_buildDeadline != null && now >= _buildDeadline!)) {
      stop(as: NavigationPhase.failed);
      return;
    }
    if (now >= _renewAt && !_renewing) unawaited(_renew());
  }

  Future<void> _renew() async {
    final currentLease = lease;
    if (currentLease == null) return;
    final generation = _generation;
    _renewing = true;
    final began = _elapsed();
    try {
      final op = _operation = repository.renew(target, currentLease);
      final renewed = await op.result;
      if (!_current(generation)) return;
      if (_elapsed() >= _deadline ||
          renewed.id != currentLease.id ||
          renewed.token != currentLease.token ||
          renewed.proxyBaseUrl != currentLease.proxyBaseUrl ||
          renewed.destination.latitude != currentLease.destination.latitude ||
          renewed.destination.longitude != currentLease.destination.longitude) {
        stop(as: NavigationPhase.failed);
        return;
      }
      lease = renewed;
      _deadline = began + NavigationLease.lifetime;
      _renewAt = began + renewed.renewAfter;
    } catch (error) {
      if (_current(generation)) {
        if (error is NavigationException) failure = error.failure;
        stop(as: NavigationPhase.failed);
      }
    } finally {
      if (generation == _generation) {
        _renewing = false;
        _operation = null;
      }
    }
  }

  void suspend() {
    if (phase == NavigationPhase.arrived || phase == NavigationPhase.stopped) {
      return;
    }
    stop(as: NavigationPhase.suspended);
  }

  Future<void> _delete(NavigationLease value) async {
    try {
      await repository.cancel(target, value);
    } catch (_) {}
  }

  Future<void> stop({NavigationPhase as = NavigationPhase.stopped}) {
    if (_disposed || closing) return _cleanup;
    final generation = ++_generation;
    _timer?.cancel();
    _timer = null;
    _operation?.cancel();
    _operation = null;
    _renewing = false;
    _buildDeadline = null;
    final native = _native;
    _native = null;
    final currentLease = lease;
    lease = null;
    origin = null;
    if (currentLease != null) unawaited(_delete(currentLease));
    closing = true;
    phase = as;
    // Keep the platform view mounted until both explicit native teardown calls finish.
    _cleanup = () async {
      try {
        if (native != null) await native.dispose();
      } catch (_) {}
      if (generation == _generation) {
        surfaceLease = null;
        surfaceOrigin = null;
        closing = false;
        _emit();
      }
    }();
    _emit();
    return _cleanup;
  }

  @override
  void dispose() {
    if (_disposed) return;
    stop();
    _disposed = true;
    _watch.stop();
    super.dispose();
  }
}
