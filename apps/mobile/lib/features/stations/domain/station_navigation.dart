import '../../auth/domain/auth_scope.dart';
import 'map_location.dart';
import 'station.dart';

class NavigationTarget {
  const NavigationTarget({
    required this.scope,
    required this.vehicleId,
    required this.station,
    required this.includeVinFastOnly,
  });
  final AuthScope scope;
  final String vehicleId;
  final Station station;
  final bool includeVinFastOnly;
}

class NavigationLease {
  const NavigationLease({
    required this.id,
    required this.token,
    required this.destination,
    required this.proxyBaseUrl,
    required this.expiresAt,
    required this.renewAfter,
  });
  final String id;
  final String token;
  final MapLocation destination;
  final Uri proxyBaseUrl;
  final DateTime expiresAt;
  final Duration renewAfter;
  static const lifetime = Duration(seconds: 180);
  @override
  String toString() => 'NavigationLease';
}

class NavigationOperation<T> {
  const NavigationOperation(this.result, this.cancel);
  final Future<T> result;
  final void Function() cancel;
}

abstract interface class NavigationRepository {
  NavigationOperation<NavigationLease> create(
    NavigationTarget target, {
    required bool locationConsent,
  });
  NavigationOperation<NavigationLease> renew(
    NavigationTarget target,
    NavigationLease lease,
  );
  Future<void> cancel(NavigationTarget target, NavigationLease lease);
}

abstract interface class NavigationBridge {
  Future<bool> buildRoute(MapLocation origin, NavigationLease lease);
  Future<bool> start();
  Future<void> recenter();
  Future<void> mute(bool value);
  Future<void> dispose();
}

class NavigationProgress {
  const NavigationProgress({
    this.currentLocation,
    this.snappedLocation,
    this.distanceRemaining,
    this.durationRemaining,
    this.instruction,
    this.distanceToNextTurn,
    this.modifier,
    this.maneuverType,
  });
  final MapLocation? currentLocation;
  final MapLocation? snappedLocation;
  final double? distanceRemaining;
  final double? durationRemaining;
  final String? instruction;
  final double? distanceToNextTurn;
  final String? modifier;
  final String? maneuverType;
}

enum NavigationFailure { unavailable, unconfigured, credentials }

class NavigationException implements Exception {
  const NavigationException(this.failure);
  final NavigationFailure failure;
}
