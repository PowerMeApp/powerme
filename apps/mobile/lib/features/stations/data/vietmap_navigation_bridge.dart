import 'dart:math' show Point;
import 'package:vietmap_flutter_gl/vietmap_flutter_gl.dart' show LatLng;
import 'package:vietmap_flutter_navigation/vietmap_flutter_navigation.dart'
    as sdk;
import '../domain/map_location.dart';
import '../domain/station_navigation.dart';

class VietmapNavigationBridge implements NavigationBridge {
  VietmapNavigationBridge(
    this._controller,
    this.options, {
    required this.readinessPoint,
  });
  final Point<double> readinessPoint;
  final sdk.MapNavigationViewController _controller;
  final sdk.MapOptions options;
  Future<void>? _disposal;
  @override
  Future<bool> buildRoute(MapLocation origin, NavigationLease lease) async {
    if (_disposal != null || !await _renderedStyle()) return false;
    if (_disposal != null) return false;
    return _controller.buildRoute(
      waypoints: [
        LatLng(origin.latitude, origin.longitude),
        LatLng(lease.destination.latitude, lease.destination.longitude),
      ],
      options: options,
    );
  }

  Future<bool> _renderedStyle() async {
    final elapsed = Stopwatch()..start();
    // This SDK emits mapReady before style loading; routing earlier crashes its native route layer.
    while (_disposal == null && elapsed.elapsed < const Duration(seconds: 20)) {
      try {
        final features = await _controller
            .queryRenderedFeatures(point: readinessPoint)
            .timeout(const Duration(seconds: 1));
        if (features.isNotEmpty) return true;
      } catch (_) {}
      if (_disposal != null) return false;
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    return false;
  }

  @override
  Future<bool> start() async {
    if (_disposal != null) return false;
    return await _controller.startNavigation(options: options) == true;
  }

  @override
  Future<void> mute(bool value) async {
    if (_disposal == null) await _controller.mute(value);
  }

  @override
  Future<void> recenter() async {
    if (_disposal == null) await _controller.recenter();
  }

  @override
  Future<void> dispose() => _disposal ??= _close();
  Future<void> _close() async {
    Future<void> attempt(Future<dynamic> Function() action) async {
      try {
        await action().timeout(const Duration(seconds: 2));
      } catch (_) {}
    }

    await attempt(() => _controller.mute(true));
    await attempt(_controller.finishNavigation);
    await attempt(_controller.onDispose);
  }
}
