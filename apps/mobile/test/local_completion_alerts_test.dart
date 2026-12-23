import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'dart:async';
import 'package:driver_app/features/charging/data/local_completion_alerts.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const pluginChannel = MethodChannel(
  'dexterous.com/flutter/local_notifications',
);
const storageChannel = MethodChannel('powerme/session_completion');
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late bool enabled, prompted, throwShow;
  late int importance, requests, shows, initializations;
  late List<MethodCall> storageCalls;
  Completer<Object?>? permissionGate, channelGate;
  setUp(() {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    AndroidFlutterLocalNotificationsPlugin.registerWith();
    enabled = false;
    prompted = false;
    throwShow = false;
    importance = 3;
    requests = 0;
    shows = 0;
    initializations = 0;
    permissionGate = null;
    channelGate = null;
    storageCalls = [];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async {
          storageCalls.add(call);
          if (call.method == 'permissionOnce') {
            final first = !prompted;
            prompted = true;
            return first;
          }
          if (call.method == 'claim') return 254001;
          return null;
        });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(pluginChannel, (call) async {
          switch (call.method) {
            case 'initialize':
              initializations++;
              return true;
            case 'createNotificationChannel':
              return null;
            case 'areNotificationsEnabled':
              return enabled;
            case 'requestNotificationsPermission':
              requests++;
              return permissionGate?.future ?? false;
            case 'checkPermissions':
              return {'isEnabled': enabled, 'isAlertEnabled': enabled};
            case 'requestPermissions':
              requests++;
              return true;
            case 'getNotificationChannels':
              return channelGate?.future ??
                  [
                    {
                      'id': LocalCompletionAlerts.channelId,
                      'name': 'PowerMe',
                      'description': null,
                      'groupId': null,
                      'showBadge': true,
                      'importance': importance,
                      'bypassDnd': false,
                      'playSound': true,
                      'enableLights': false,
                      'enableVibration': true,
                      'vibrationPattern': null,
                      'ledColor': 0,
                      'audioAttributesUsage': 5,
                      'sound': null,
                    },
                  ];
            case 'show':
              shows++;
              if (throwShow) throw PlatformException(code: 'unavailable');
              return null;
            default:
              return null;
          }
        });
  });
  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(pluginChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, null);
  });
  test(
    'permission requested once and dedup bridge contains only account/session IDs',
    () async {
      final gateway = LocalCompletionAlerts();
      await gateway.prepare(() => true);
      await gateway.prepare(() => true);
      expect(initializations, 1);
      expect(requests, 1);
      expect(await gateway.claim('7', '78'), 254001);
      expect(storageCalls.last.arguments, {'account': '7', 'session': '78'});
    },
  );
  test(
    'denied or disabled app/channel uses fallback; enabled channel can show',
    () async {
      final gateway = LocalCompletionAlerts();
      expect(await gateway.show(1, 'Ended', 'Details', () => true), isFalse);
      expect(shows, 0);
      enabled = true;
      importance = 0;
      expect(await gateway.show(1, 'Ended', 'Details', () => true), isFalse);
      expect(shows, 0);
      importance = 3;
      expect(await gateway.show(1, 'Ended', 'Details', () => true), isTrue);
      expect(shows, 1);
      throwShow = true;
      expect(await gateway.show(2, 'Ended', 'Details', () => true), isFalse);
    },
  );
  test(
    'account change after permission await cannot post a notification',
    () async {
      var current = true;
      permissionGate = Completer<Object?>();
      final gateway = LocalCompletionAlerts();
      final preparing = gateway.prepare(() => current);
      await Future<void>.delayed(Duration.zero);
      expect(requests, 1);
      current = false;
      permissionGate!.complete(true);
      await preparing;
      expect(await gateway.show(1, 'Ended', 'Details', () => current), isFalse);
      expect(shows, 0);
    },
  );
  test(
    'account change after channel lookup is guarded before native show',
    () async {
      enabled = true;
      var current = true;
      channelGate = Completer<Object?>();
      final gateway = LocalCompletionAlerts();
      final showing = gateway.show(1, 'Ended', 'Details', () => current);
      await Future<void>.delayed(Duration.zero);
      current = false;
      channelGate!.complete([]);
      expect(await showing, isFalse);
      expect(shows, 0);
    },
  );
  test(
    'iOS authorization and alert availability are checked without implicit prompts',
    () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      IOSFlutterLocalNotificationsPlugin.registerWith();
      final gateway = LocalCompletionAlerts();
      expect(await gateway.show(1, 'Ended', 'Details', () => true), isFalse);
      expect(requests, 0);
      await gateway.prepare(() => true);
      expect(requests, 1);
      enabled = true;
      expect(await gateway.show(1, 'Ended', 'Details', () => true), isTrue);
    },
  );
}
