import 'package:driver_app/features/charging/data/firebase_push_messaging.dart';
import 'package:driver_app/features/charging/data/local_completion_alerts.dart';
import 'package:driver_app/features/charging/domain/session_notice.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'support/push_notifications_fakes.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('powerme/session_completion');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  test(
    'platform without native ledger uses shared memory without duplicate delivery',
    () async {
      messenger.setMockMethodCallHandler(
        channel,
        (call) async => throw MissingPluginException(),
      );
      final memory = SessionNoticeMemory();
      final ledger = NativeSessionNoticeLedger(
        memory: memory,
        storage: channel,
      );
      expect(await ledger.claim('7', notice()), isTrue);
      expect(await ledger.claim('7', notice()), isFalse);
      expect(memory.claimLocal('7', '78'), isFalse);
    },
  );

  test('local-first completion persists remote episodes and aliases', () async {
    final calls = <MethodCall>[];
    final nativeResults = [false, false, false, false, true];
    var remoteClaims = 0;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'claim') return 254001;
      expect(call.method, 'claimNotice');
      return nativeResults[remoteClaims++];
    });
    final memory = SessionNoticeMemory();
    final local = LocalCompletionAlerts(memory: memory, storage: channel);
    final ledger = NativeSessionNoticeLedger(memory: memory, storage: channel);
    expect(await local.claim('7', '78'), 254001);
    final first = notice(episode: '2026-12-03T05:00:00Z');
    final alias = notice(
      at: '2026-12-03T05:31:00Z',
      episode: '2026-12-03T05:00:00Z',
    );
    final legacyAlias = notice(at: '2026-12-03T05:31:00Z');
    final next = notice(
      at: '2026-12-03T06:30:00Z',
      episode: '2026-12-03T06:00:00Z',
    );
    for (final event in [first, first, alias, legacyAlias]) {
      expect(await ledger.claim('7', event), isFalse);
    }
    expect(await ledger.claim('7', next), isTrue);
    expect(calls.first.method, 'claim');
    expect(calls.first.arguments, {'account': '7', 'session': '78'});
    final remote = calls.skip(1).toList();
    expect(remote, hasLength(5));
    final events = [first, first, alias, legacyAlias, next];
    for (var index = 0; index < events.length; index++) {
      expect(remote[index].method, 'claimNotice');
      expect(remote[index].arguments, {
        'account': '7',
        'session': '78',
        'kind': 'charging_ended',
        'key': events[index].key,
        'notice': events[index].noticeKey,
      });
    }
    expect(remote[2].arguments['key'], first.key);
    expect(remote[2].arguments['notice'], legacyAlias.key);
    expect(remote.last.arguments['key'], isNot(first.key));
  });

  for (final memoryAllows in [false, true]) {
    for (final nativeAllows in [false, true]) {
      test(
        'claim requires memory=$memoryAllows and native=$nativeAllows',
        () async {
          final memory = SessionNoticeMemory();
          if (!memoryAllows) memory.claimLocal('7', '78');
          var calls = 0;
          messenger.setMockMethodCallHandler(channel, (call) async {
            expect(call.method, 'claimNotice');
            calls++;
            return nativeAllows;
          });
          final ledger = NativeSessionNoticeLedger(
            memory: memory,
            storage: channel,
          );
          expect(
            await ledger.claim('7', notice()),
            memoryAllows && nativeAllows,
          );
          expect(calls, 1);
        },
      );
    }
  }
}
