import 'dart:math' show Point;
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:vietmap_flutter_navigation/vietmap_flutter_navigation.dart'
    as sdk;
import 'package:vietmap_flutter_navigation/models/voice_units.dart';
import '../application/navigation_controller.dart';
import '../data/vietmap_navigation_bridge.dart';
import '../domain/map_location.dart';
import '../domain/station_navigation.dart';

sdk.MapOptions navigationOptions(
  NavigationLease lease,
  MapLocation origin, {
  required String styleUrl,
  required String language,
}) => sdk.MapOptions(
  apiKey: 'powerme-navigation',
  mapStyle: styleUrl,
  mapStyleUrlDay: styleUrl,
  mapStyleUrlNight: styleUrl,
  baseUrl: lease.proxyBaseUrl.toString(),
  headers: {'X-PowerMe-Navigation': lease.token},
  initialLatitude: origin.latitude,
  initialLongitude: origin.longitude,
  simulateRoute: false,
  language: language,
  units: VoiceUnits.metric,
  longPressDestinationEnabled: false,
  voiceInstructionsEnabled: true,
  bannerInstructionsEnabled: true,
  showReportFeedbackButton: false,
  showEndOfRouteFeedback: false,
);

class NativeNavigationSurface extends StatefulWidget {
  const NativeNavigationSurface({
    super.key,
    required this.controller,
    required this.styleUrl,
    required this.language,
  });
  final NavigationController controller;
  final String styleUrl, language;
  @override
  State<NativeNavigationSurface> createState() =>
      _NativeNavigationSurfaceState();
}

class _NativeNavigationSurfaceState extends State<NativeNavigationSurface> {
  VietmapNavigationBridge? _bridge;
  late Point<double> _readinessPoint;
  late final _options = navigationOptions(
    widget.controller.surfaceLease!,
    widget.controller.surfaceOrigin!,
    styleUrl: widget.styleUrl,
    language: widget.language,
  );
  @override
  void dispose() {
    final bridge = _bridge;
    if (bridge != null) unawaited(bridge.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final ratio = MediaQuery.devicePixelRatioOf(context);
      _readinessPoint = Point(
        constraints.maxWidth * ratio / 2,
        constraints.maxHeight * ratio / 2,
      );
      return sdk.NavigationView(
        mapOptions: _options,
        onMapCreated: (native) {
          final bridge = VietmapNavigationBridge(
            native,
            _options,
            readinessPoint: _readinessPoint,
          );
          _bridge = bridge;
          if (!mounted) {
            scheduleMicrotask(() => unawaited(bridge.dispose()));
            return;
          }
          widget.controller.attach(bridge);
        },
        onMapReady: () {
          final b = _bridge;
          if (b != null) unawaited(widget.controller.mapReady(b));
        },
        onRouteBuilt: (_) {
          final b = _bridge;
          if (b != null) widget.controller.routeBuilt(b);
        },
        onRouteBuildFailed: (_) {
          final b = _bridge;
          if (b != null) widget.controller.buildFailed(b);
        },
        userOffRoute: (_) {
          final b = _bridge;
          if (b != null) widget.controller.offRoute(b);
        },
        onArrival: () {
          final b = _bridge;
          if (b != null) widget.controller.arrived(b);
        },
        onNavigationFinished: () {
          final b = _bridge;
          if (b != null) widget.controller.finished(b);
        },
        onNavigationCancelled: () {
          final b = _bridge;
          if (b != null) widget.controller.finished(b);
        },
        onRouteProgressChange: (event) {
          final b = _bridge;
          if (b == null) return;
          MapLocation? coordinate(num? lat, num? lon) {
            if (lat == null || lon == null) return null;
            final result = MapLocation(lat.toDouble(), lon.toDouble());
            return result.valid ? result : null;
          }

          double? nonnegative(double? value) =>
              value != null && value.isFinite && value >= 0 ? value : null;
          widget.controller.updateProgress(
            b,
            NavigationProgress(
              currentLocation: coordinate(
                event.currentLocation?.latitude,
                event.currentLocation?.longitude,
              ),
              snappedLocation: coordinate(
                event.snappedLocation?.latitude,
                event.snappedLocation?.longitude,
              ),
              distanceRemaining: nonnegative(event.distanceRemaining),
              durationRemaining: nonnegative(event.durationRemaining),
              instruction: event.currentStepInstruction,
              distanceToNextTurn: nonnegative(event.distanceToNextTurn),
              modifier: event.currentModifier,
              maneuverType: event.currentModifierType,
            ),
          );
          if (event.arrived == true) widget.controller.arrived(b);
        },
      );
    },
  );
}
