import 'dart:math' show Point;
import 'dart:async';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vietmap_flutter_navigation/vietmap_flutter_navigation.dart'
    as sdk;
import 'package:driver_app/features/stations/data/vietmap_navigation_bridge.dart';
import 'navigation_controller_test.dart' as fixture;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'two native closes mute voice then finish then explicitly dispose once',
    () async {
      for (final id in [901, 902]) {
        final channel = MethodChannel('navigation_plugin/$id');
        final calls = <String>[];
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, (call) async {
              calls.add(call.method);
              if (call.method == 'mute') {
                expect(call.arguments, {'isMute': true});
              }
              return true;
            });
        addTearDown(
          () => TestDefaultBinaryMessengerBinding
              .instance
              .defaultBinaryMessenger
              .setMockMethodCallHandler(channel, null),
        );
        final bridge = VietmapNavigationBridge(
          sdk.MapNavigationViewController(id, null),
          sdk.MapOptions(apiKey: 'powerme-navigation', mapStyle: 'fixture'),
          readinessPoint: const Point(10, 10),
        );
        await Future.wait([bridge.dispose(), bridge.dispose()]);
        expect(calls, ['mute', 'finishNavigation', 'onDispose']);
        expect(await bridge.start(), false);
        await bridge.recenter();
        await bridge.mute(false);
        expect(calls, hasLength(3));
      }
    },
  );
  testWidgets(
    'route waits for rendered style and canceled readiness never builds',
    (tester) async {
      const channel = MethodChannel('navigation_plugin/904');
      final calls = <String>[];
      var rendered = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call.method);
            if (call.method == 'queryRenderedFeatures') {
              return {
                'features': rendered ? ['{}'] : <String>[],
              };
            }
            return true;
          });
      final bridge = VietmapNavigationBridge(
        sdk.MapNavigationViewController(904, null),
        sdk.MapOptions(apiKey: 'powerme-navigation', mapStyle: 'fixture'),
        readinessPoint: const Point(10, 10),
      );
      final building = bridge.buildRoute(
        fixture.station.location!,
        fixture.lease(),
      );
      await tester.pump();
      expect(calls, contains('queryRenderedFeatures'));
      expect(calls, isNot(contains('buildRoute')));
      rendered = true;
      await tester.pump(const Duration(milliseconds: 250));
      expect(await building, true);
      expect(calls.where((c) => c == 'buildRoute'), hasLength(1));
      await bridge.dispose();
      final pending = Completer<Map<String, Object>>();
      calls.clear();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call.method);
            return call.method == 'queryRenderedFeatures'
                ? pending.future
                : true;
          });
      final stopped = VietmapNavigationBridge(
        sdk.MapNavigationViewController(904, null),
        sdk.MapOptions(apiKey: 'powerme-navigation', mapStyle: 'fixture'),
        readinessPoint: const Point(10, 10),
      );
      final late = stopped.buildRoute(
        fixture.station.location!,
        fixture.lease(),
      );
      await tester.pump();
      await stopped.dispose();
      pending.complete({'features': <String>[]});
      await tester.pump();
      expect(await late, false);
      expect(calls, isNot(contains('buildRoute')));
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    },
  );
  testWidgets(
    'unresponsive mute cannot prevent explicit native stop/disposal',
    (tester) async {
      const channel = MethodChannel('navigation_plugin/903');
      final calls = <String>[];
      final pending = Completer<bool>();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls.add(call.method);
            return call.method == 'mute' ? pending.future : true;
          });
      final bridge = VietmapNavigationBridge(
        sdk.MapNavigationViewController(903, null),
        sdk.MapOptions(apiKey: 'powerme-navigation', mapStyle: 'fixture'),
        readinessPoint: const Point(10, 10),
      );
      final closing = bridge.dispose();
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
      await closing;
      expect(calls, ['mute', 'finishNavigation', 'onDispose']);
      pending.complete(true);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    },
  );
}
