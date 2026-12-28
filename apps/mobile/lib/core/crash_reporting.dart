import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:flutter/foundation.dart';

enum CrashSource { flutterFramework, dartUnhandled }

typedef CrashSink = Future<void> Function(CrashSource source, StackTrace stack);

Future<CrashSink> _firebaseSink() async {
  await Firebase.initializeApp();
  final crashlytics = FirebaseCrashlytics.instance;
  return (source, stack) {
    return crashlytics.recordError(
      source.name,
      stack,
      fatal: true,
      printDetails: false,
    );
  };
}

Future<void> initializeCrashReporting({
  bool release = kReleaseMode,
  bool web = kIsWeb,
  TargetPlatform? platform,
  Future<CrashSink> Function() initialize = _firebaseSink,
}) async {
  if (!release ||
      web ||
      (platform ?? defaultTargetPlatform) != TargetPlatform.android) {
    return;
  }
  try {
    final send = await initialize().timeout(const Duration(seconds: 3));
    Future<void> report(CrashSource source, StackTrace? stack) async {
      try {
        await send(source, safeCrashStack(stack, source));
      } catch (_) {
        // A failed report must not trigger another uncaught error.
      }
    }

    FlutterError.onError = (details) {
      unawaited(report(CrashSource.flutterFramework, details.stack));
    };
    PlatformDispatcher.instance.onError = (_, stack) {
      unawaited(report(CrashSource.dartUnhandled, stack));
      return true;
    };
  } catch (_) {
    // Missing Android configuration or SDK failure must not block startup.
  }
}

// Static app files used by startup and the WF-01 flow.
const _files = {
  'main.dart',
  'app/router.dart',
  'app/composition/api_app.dart',
  'core/api/driver_api_session.dart',
  'features/stations/application/station_discovery_controller.dart',
  'features/stations/data/api_station_repository.dart',
  'features/stations/presentation/api_discovery_screen.dart',
  'features/stations/presentation/api_suggestions_screen.dart',
  'features/stations/presentation/api_station_detail_screen.dart',
  'features/charging/application/qr_connection_controller.dart',
  'features/charging/application/charge_start_controller.dart',
  'features/charging/application/charge_session_controller.dart',
  'features/charging/application/owned_sessions_controller.dart',
  'features/charging/application/session_telemetry_controller.dart',
  'features/charging/data/api_charge_start_repository.dart',
  'features/charging/data/api_charge_session_repository.dart',
  'features/charging/presentation/qr_connect_screen.dart',
  'features/charging/presentation/charging_screens.dart',
  'features/charging/presentation/charge_session_screen.dart',
};

final _dartFrame = RegExp(
  r'^#\d{1,5}\s+[^()\r\n]{1,256} \(package:driver_app/([a-z0-9_/]+\.dart):([1-9]\d{0,5}):([1-9]\d{0,4})\)$',
);
final _aotFrame = RegExp(
  r'^\s*#\d{2,4} abs [a-f0-9]{1,16} virt ([a-f0-9]{1,16})(?: .*)?$',
);

StackTrace safeCrashStack(StackTrace? stack, CrashSource source) {
  final frames = <String>[];
  try {
    final text = stack?.toString() ?? '';
    for (final line
        in text.substring(0, text.length.clamp(0, 32768)).split('\n')) {
      final frame = _dartFrame.firstMatch(line);
      if (frame != null && _files.contains(frame[1])) {
        final file = frame[1]!;
        frames.add(
          '#${frames.length}      ${source.name} (package:driver_app/$file:${frame[2]}:${frame[3]})',
        );
      } else {
        // FlutterFire uses the Android virtual PC. Discard absolute addresses,
        // symbols, build IDs and the entire original suffix.
        final pc = _aotFrame.firstMatch(line)?[1];
        if (pc != null) {
          final index = frames.length.toString().padLeft(2, '0');
          frames.add('#$index abs 0 virt $pc');
        }
      }
      if (frames.length == 16) break;
    }
  } catch (_) {
    // Custom StackTrace implementations can throw while being read.
  }
  return StackTrace.fromString(
    frames.isEmpty ? '#0      ${source.name} (unknown)' : frames.join('\n'),
  );
}
