import 'dart:async';
import 'package:driver_app/features/stations/application/discovery_sharing_storage_native.dart'
    as storage;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('powerme/discovery_sharing');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  testWidgets('missing native handler resolves false', (tester) async {
    bool? accepted;
    unawaited(
      storage.read('discovery_sharing_v1/A').then((value) => accepted = value),
    );
    await tester.pump(const Duration(seconds: 3));
    expect(accepted, isFalse);
  });

  test('native channel sends only the versioned account key', () async {
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      expect(call.arguments, 'discovery_sharing_v1/A');
      return true;
    });
    expect(await storage.accept('discovery_sharing_v1/A'), isTrue);
    expect(await storage.read('discovery_sharing_v1/A'), isTrue);
    expect(calls, ['accept', 'read']);
  });

  test('platform failure resolves false', () async {
    messenger.setMockMethodCallHandler(
      channel,
      (_) async => throw PlatformException(code: 'unavailable'),
    );
    expect(await storage.read('discovery_sharing_v1/A'), isFalse);
  });
}
