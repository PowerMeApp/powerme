import 'package:driver_app/core/crash_reporting.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final dispatcher = PlatformDispatcher.instance;

  setUp(() {
    final framework = FlutterError.onError;
    final asyncHandler = dispatcher.onError;
    addTearDown(() {
      FlutterError.onError = framework;
      dispatcher.onError = asyncHandler;
    });
  });

  test('debug, profile, web and non-Android skip initialization', () async {
    var calls = 0;
    for (final (release, web, platform) in [
      (false, false, TargetPlatform.android),
      (true, true, TargetPlatform.android),
      (true, false, TargetPlatform.iOS),
      (true, false, TargetPlatform.windows),
    ]) {
      await initializeCrashReporting(
        release: release,
        web: web,
        platform: platform,
        initialize: () async {
          calls++;
          return (_, _) async {};
        },
      );
    }
    expect(calls, 0);
  });

  test('unconfigured startup preserves existing handlers', () async {
    final framework = FlutterError.onError;
    final asyncHandler = dispatcher.onError;
    await initializeCrashReporting(
      release: true,
      platform: TargetPlatform.android,
      initialize: () async => throw StateError('missing configuration'),
    );
    expect(FlutterError.onError, same(framework));
    expect(dispatcher.onError, same(asyncHandler));
  });

  test(
    'only fixed categories pass the Android release reporting boundary',
    () async {
      final sent = <String>[];
      await initializeCrashReporting(
        release: true,
        platform: TargetPlatform.android,
        initialize: () async =>
            (source, stack) async => sent.add('$source $stack'),
      );
      final error = _SensitiveException();
      final stack = StackTrace.fromString('private/path?token=synthetic');
      FlutterError.onError!(
        FlutterErrorDetails(
          exception: error,
          stack: stack,
          context: ErrorDescription('synthetic location'),
          informationCollector: () => throw StateError('diagnostics read'),
        ),
      );
      expect(dispatcher.onError!(error, stack), isTrue);
      expect(sent, [
        'CrashSource.flutterFramework #0      flutterFramework (unknown)',
        'CrashSource.dartUnhandled #0      dartUnhandled (unknown)',
      ]);
      expect(error.read, isFalse);
    },
  );

  test('stack allows only static files and numeric locations or virtual PCs', () {
    final raw = StackTrace.fromString(
      [
        '#0      secretName (package:driver_app/main.dart:31:7)',
        '#1      token (package:driver_app/features/stations/presentation/api_suggestions_screen.dart:60:3)',
        '#2      private (package:driver_app/account_123.dart:4:1)',
        '#3      id (package:driver_app/../main.dart:2:1)',
        '#4      data (https://example.invalid/path?token=secret:4:2)',
        '#5      data (package:driver_app/main.dart:1:1) secret',
        '#6      data (file:///private/phone.dart:12:9)',
        '#07 abs deadbeef virt 1a9f secret user=123',
        '#08 abs deadbeef virt 1a9ftoken',
        '#09 abs deadbeef login',
      ].join('\n'),
    );
    expect(
      safeCrashStack(raw, CrashSource.dartUnhandled).toString(),
      [
        '#0      dartUnhandled (package:driver_app/main.dart:31:7)',
        '#1      dartUnhandled (package:driver_app/features/stations/presentation/api_suggestions_screen.dart:60:3)',
        '#02 abs 0 virt 1a9f',
      ].join('\n'),
    );
  });

  test('missing, malformed and throwing stacks have a fixed fallback', () {
    for (final stack in [
      null,
      StackTrace.fromString('sensitive'),
      _BadStack(),
    ]) {
      expect(
        safeCrashStack(stack, CrashSource.flutterFramework).toString(),
        '#0      flutterFramework (unknown)',
      );
    }
    final long = StackTrace.fromString(
      '#0      fn (package:driver_app/main.dart:3:5)\n' * 100,
    );
    expect(
      safeCrashStack(long, CrashSource.dartUnhandled).toString().split('\n'),
      hasLength(16),
    );
  });

  test('a failed upload does not recursively report itself', () async {
    var calls = 0;
    await initializeCrashReporting(
      release: true,
      platform: TargetPlatform.android,
      initialize: () async => (_, _) async {
        calls++;
        throw StateError('offline');
      },
    );
    expect(
      dispatcher.onError!(StateError('synthetic'), StackTrace.current),
      isTrue,
    );
    await Future<void>.delayed(Duration.zero);
    expect(calls, 1);
  });
}

class _SensitiveException implements Exception {
  bool read = false;

  @override
  String toString() {
    read = true;
    return 'synthetic account detail';
  }
}

class _BadStack implements StackTrace {
  @override
  String toString() => throw StateError('private');
}
