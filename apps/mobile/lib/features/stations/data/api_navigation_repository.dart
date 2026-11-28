import 'package:dio/dio.dart';
import '../../../core/api/driver_api_session.dart';
import '../../../core/api/driver_api_exception.dart';
import '../domain/map_location.dart';
import '../domain/station_navigation.dart';

class ApiNavigationRepository implements NavigationRepository {
  ApiNavigationRepository(this._session, this._apiBaseUrl);
  final DriverApiSession _session;
  final Uri _apiBaseUrl;
  static final _uuid = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  );
  static final _capability = RegExp(r'^[A-Za-z0-9_-]{43}$');
  @override
  NavigationOperation<NavigationLease> create(
    NavigationTarget target, {
    required bool locationConsent,
  }) {
    if (!locationConsent) {
      return NavigationOperation(
        Future.error(const NavigationException(NavigationFailure.unavailable)),
        () {},
      );
    }
    final cancel = CancelToken();
    final result = () async {
      final json = await _session.createNavigation(
        target.scope.principalId,
        vehicleId: target.vehicleId,
        siteId: target.station.id,
        includeVinFastOnly: target.includeVinFastOnly,
        locationConsent: locationConsent,
        cancel: cancel,
      );
      try {
        return _parse(json);
      } catch (_) {
        // A malformed successful create may still own a server lease.
        final id = json['id'];
        if (id is String && _uuid.hasMatch(id)) {
          try {
            await _session.cancelNavigation(
              target.scope.principalId,
              id,
              CancelToken(),
            );
          } catch (_) {}
        }
        rethrow;
      }
    }();
    return NavigationOperation(_translated(result), () => cancel.cancel());
  }

  @override
  NavigationOperation<NavigationLease> renew(
    NavigationTarget target,
    NavigationLease lease,
  ) {
    final cancel = CancelToken();
    final result = _session
        .renewNavigation(target.scope.principalId, lease.id, cancel)
        .then((json) => _parse(json, previous: lease));
    return NavigationOperation(_translated(result), () => cancel.cancel());
  }

  @override
  Future<void> cancel(NavigationTarget target, NavigationLease lease) =>
      _session.cancelNavigation(
        target.scope.principalId,
        lease.id,
        CancelToken(),
      );

  Future<NavigationLease> _translated(Future<NavigationLease> result) async {
    try {
      return await result;
    } on DriverApiException catch (error) {
      throw NavigationException(switch (error.mapAvailability) {
        DriverMapAvailability.unconfigured => NavigationFailure.unconfigured,
        DriverMapAvailability.credentials => NavigationFailure.credentials,
        _ => NavigationFailure.unavailable,
      });
    }
  }

  NavigationLease _parse(
    Map<String, dynamic> json, {
    NavigationLease? previous,
  }) {
    final id = json['id'], token = previous?.token ?? json['token'];
    final path = json['proxy_base_url'],
        raw = json['destination'],
        expires = json['expires_at'];
    if (id is! String ||
        !_uuid.hasMatch(id) ||
        token is! String ||
        !_capability.hasMatch(token) ||
        (previous != null &&
            (id != previous.id || json.containsKey('token'))) ||
        path != '/api/driver/v1/navigation-sessions/$id/sdk/route/' ||
        raw is! Map ||
        raw['latitude'] is! num ||
        raw['longitude'] is! num ||
        expires is! String ||
        !expires.endsWith('Z') ||
        json['renew_after_seconds'] != 60) {
      throw const FormatException('Invalid navigation session');
    }
    final destination = MapLocation(
      (raw['latitude'] as num).toDouble(),
      (raw['longitude'] as num).toDouble(),
    );
    final expiry = DateTime.tryParse(expires);
    if (!destination.valid || expiry == null || !expiry.isUtc) {
      throw const FormatException('Invalid navigation session');
    }
    final proxy = _apiBaseUrl.resolve(path as String);
    if (proxy.origin != _apiBaseUrl.origin ||
        proxy.hasQuery ||
        proxy.hasFragment ||
        proxy.userInfo.isNotEmpty) {
      throw const FormatException('Invalid navigation endpoint');
    }
    return NavigationLease(
      id: id,
      token: token,
      destination: destination,
      proxyBaseUrl: proxy,
      expiresAt: expiry,
      renewAfter: const Duration(seconds: 60),
    );
  }
}
