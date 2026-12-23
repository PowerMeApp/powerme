import 'dart:async';
import 'dart:convert';
import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/charging/application/session_telemetry_controller.dart';
import 'package:driver_app/features/charging/data/api_session_telemetry_repository.dart';
import 'package:driver_app/features/charging/data/telemetry_transport.dart';
import 'package:driver_app/features/charging/domain/charge_session.dart';
import 'package:driver_app/features/charging/domain/session_telemetry.dart';
import 'package:flutter_test/flutter_test.dart';
import 'driver_api_fixture.dart';
import 'driver_api_session_test.dart' show sessionWith;

const target = (scope: AuthScope(principalId: '7', generation: 1), id: '78');
final clock = DateTime.utc(2026, 12, 22, 9);
Map<String, Object?> sample(
  String id, {
  String measure = 'Power.Active.Import',
  Object? value = '50000',
  String? unit = 'W',
  int tick = 0,
  bool replay = false,
  String? phase,
  String? reason,
}) => {
  'id': id,
  'cp_timestamp': clock.add(Duration(seconds: tick)).toIso8601String(),
  'received_at': clock.add(Duration(seconds: tick)).toIso8601String(),
  'measurand': measure,
  'value': value,
  'unit': unit,
  'phase': phase,
  'replayed': replay,
  'message_log_id': '$tick',
  'power_limit_reason': reason,
};
TelemetryBatch batch(List<Map<String, Object?>> samples) => decodeTelemetry(
  jsonEncode({
    'type': 'telemetry',
    'cursor': samples.last['id'],
    'samples': samples,
  }),
);

class TestConnection implements TelemetryConnection {
  final events = StreamController<TelemetryBatch>.broadcast(sync: true);
  int closes = 0;
  @override
  int? closeCode;
  @override
  Stream<TelemetryBatch> get batches => events.stream;
  @override
  Future<void> close() async {
    closes++;
  }

  Future<void> end([int code = 1006]) async {
    closeCode = code;
    await events.close();
  }
}

class TestTelemetry implements SessionTelemetryRepository {
  final connections = <TestConnection>[];
  final calls = <({String after, bool renew})>[];
  Completer<TelemetryConnection>? pending;
  @override
  Future<TelemetryConnection> open(
    ChargeSessionTarget target, {
    required String after,
    required bool renewToken,
    required bool Function() isLive,
  }) async {
    calls.add((after: after, renew: renewToken));
    if (pending != null) return pending!.future;
    final connection = TestConnection();
    connections.add(connection);
    return connection;
  }
}

class TestSocket implements TelemetrySocket {
  final events = StreamController<Object?>.broadcast(sync: true);
  final sent = <Map<String, dynamic>>[];
  int closes = 0;
  @override
  int? get closeCode => null;
  @override
  Stream<Object?> get messages => events.stream;
  @override
  void send(String text) => sent.add(jsonDecode(text) as Map<String, dynamic>);
  @override
  Future<void> close() async {
    closes++;
  }
}

void main() {
  for (final dispose in [false, true]) {
    testWidgets(
      'delayed authenticated dial never sends JWT after ${dispose ? "dispose" : "hide"}',
      (tester) async {
        final http = DriverApiFixture(
          (r) async => switch (r.path) {
            'auth/login' => reply(200, tokens(accessA)),
            'me' => reply(200, account(id: '7')),
            _ => throw StateError('Unexpected route'),
          },
        );
        final session = sessionWith(http);
        await tester.runAsync(() => session.signIn('a@b.invalid', 'password'));
        final pending = Completer<TelemetrySocket>();
        var dials = 0;
        final repository = ApiSessionTelemetryRepository(
          session,
          dial: (_) {
            dials++;
            return pending.future;
          },
        );
        final controller = SessionTelemetryController(repository, target);
        controller.setVisible(true);
        await tester.pump();
        expect(dials, 1);
        if (dispose) {
          controller.dispose();
        } else {
          controller.setVisible(false);
        }
        final socket = TestSocket();
        pending.complete(socket);
        await tester.pump();
        expect(socket.sent, isEmpty);
        expect(socket.closes, 1);
        if (!dispose) controller.dispose();
      },
    );
  }
  testWidgets(
    'successful reconnect waits for samples without asserting subscription acknowledgement',
    (tester) async {
      final source = TestTelemetry();
      final controller = SessionTelemetryController(
        source,
        target,
        now: () => clock,
      );
      controller.setVisible(true);
      await tester.pump();
      source.connections.single.events.add(batch([sample('1')]));
      expect(controller.status, TelemetryStatus.connected);
      await source.connections.last.end();
      await tester.pump();
      expect(controller.status, TelemetryStatus.disconnected);
      await tester.pump(const Duration(seconds: 2));
      expect(source.calls.last, (after: '1', renew: false));
      expect(controller.status, TelemetryStatus.waiting);
      expect(controller.connected, isFalse);
      expect(controller.current, isNull);
      controller.dispose();
    },
  );

  test(
    'T249 parses units, decimal values and bigint cursor; invalid values stay unknown',
    () {
      final data = batch([
        sample('9007199254740993', reason: 'battery_nearly_full'),
        sample(
          '9007199254740994',
          measure: 'SoC',
          value: '83.5',
          unit: 'Percent',
        ),
      ]);
      expect(data.cursor.toString(), '9007199254740994');
      expect(data.samples.first.powerKw, 50);
      expect(data.samples.last.soc, 83.5);
      for (final v in ['NaN', 'Infinity', '-2', null, 'abc']) {
        expect(batch([sample('1', value: v)]).samples.single.powerKw, isNull);
      }
      expect(
        batch([sample('1', unit: 'kW', value: '25.5')]).samples.single.powerKw,
        25.5,
      );
      expect(
        batch([
          sample('1', measure: 'SoC', unit: 'Percent', value: '101'),
        ]).samples.single.soc,
        isNull,
      );
      expect(batch([sample('1', replay: true)]).samples.single.powerKw, isNull);
      expect(batch([sample('1', phase: 'L1')]).samples.single.powerKw, isNull);
      expect(batch([sample('1', unit: 'VA')]).samples.single.powerKw, isNull);
    },
  );
  test('invalid frames cannot advance cursor', () {
    for (final raw in [
      false,
      'invalid',
      jsonEncode({'type': 'state', 'cursor': '1', 'samples': []}),
      jsonEncode({
        'type': 'telemetry',
        'cursor': '9',
        'samples': [sample('1')],
      }),
      jsonEncode({
        'type': 'telemetry',
        'cursor': '1',
        'samples': [sample('2'), sample('1')],
      }),
      jsonEncode({
        'type': 'telemetry',
        'cursor': '9223372036854775808',
        'samples': [],
      }),
      jsonEncode({
        'type': 'telemetry',
        'cursor': '1',
        'samples': [
          {...sample('1'), 'received_at': 'bad'},
        ],
      }),
    ]) {
      expect(() => decodeTelemetry(raw), throwsFormatException);
    }
  });
  testWidgets('deduplicate, join split frames, preserve zero and missing SoC', (
    tester,
  ) async {
    final source = TestTelemetry();
    final c = SessionTelemetryController(
      source,
      target,
      now: () => clock.add(const Duration(seconds: 30)),
    );
    c.setVisible(true);
    await tester.pump();
    final con = source.connections.single;
    con.events.add(batch([sample('1')]));
    con.events.add(
      batch([
        sample('1'),
        sample('2', measure: 'SoC', value: '35', unit: 'Percent'),
      ]),
    );
    expect(c.points, hasLength(1));
    expect(c.current!.soc, 35);
    con.events.add(
      batch([sample('2', measure: 'SoC', value: '35', unit: 'Percent')]),
    );
    expect(c.points, hasLength(1));
    con.events.add(batch([sample('3', tick: 10, value: '0')]));
    expect(c.current!.powerKw, 0);
    expect(c.current!.soc, isNull);
    con.events.add(
      batch([
        sample('4', tick: 20, replay: true),
        sample('5', tick: 20, phase: 'L1'),
      ]),
    );
    expect(c.cursor, '5');
    expect(c.points, hasLength(2));
    c.dispose();
    expect(con.closes, 1);
  });
  testWidgets('stale future conflicting samples and history are bounded', (
    tester,
  ) async {
    var now = clock;
    final source = TestTelemetry();
    final c = SessionTelemetryController(source, target, now: () => now);
    c.setVisible(true);
    await tester.pump();
    final con = source.connections.single;
    con.events.add(batch([sample('1'), sample('2', value: '1000')]));
    expect(c.current!.powerKw, isNull);
    now = clock.add(const Duration(seconds: 121));
    expect(c.current, isNull);
    now = clock.subtract(const Duration(seconds: 1));
    expect(c.current, isNull);
    for (var i = 3; i < 270; i++) {
      con.events.add(batch([sample('$i', tick: i)]));
    }
    expect(c.points.length, lessThanOrEqualTo(256));
    c.dispose();
  });
  testWidgets(
    'network/resume keeps JWT; only one 1008 recovery refreshes, keeping cursor',
    (tester) async {
      final source = TestTelemetry();
      final c = SessionTelemetryController(source, target, now: () => clock);
      c.setVisible(true);
      await tester.pump();
      source.connections.last.events.add(batch([sample('1')]));
      await source.connections.last.end();
      await tester.pump();
      expect(c.status, TelemetryStatus.disconnected);
      expect(c.current, isNull);
      await tester.pump(const Duration(seconds: 2));
      expect(source.calls.last, (after: '1', renew: false));
      await source.connections.last.end(1008);
      await tester.pump();
      await tester.pump(const Duration(seconds: 4));
      expect(source.calls.last, (after: '1', renew: true));
      await source.connections.last.end(1008);
      await tester.pump();
      final count = source.calls.length;
      await tester.pump(const Duration(minutes: 1));
      expect(source.calls, hasLength(count));
      c.setVisible(false);
      c.setVisible(true);
      await tester.pump();
      expect(source.calls.last, (after: '1', renew: false));
      c.dispose();
      await tester.pump(const Duration(minutes: 1));
      expect(source.calls, hasLength(count + 1));
    },
  );
  testWidgets('late open is closed after session visibility ends', (
    tester,
  ) async {
    final source = TestTelemetry()..pending = Completer<TelemetryConnection>();
    final c = SessionTelemetryController(source, target);
    c.setVisible(true);
    await tester.pump();
    c.setVisible(false);
    final late = TestConnection();
    source.pending!.complete(late);
    await tester.pump();
    expect(late.closes, 1);
    expect(c.points, isEmpty);
    c.dispose();
  });
  test(
    'repository authenticates with current JWT, refreshes only on demand and rejects signout',
    () async {
      final fixture = DriverApiFixture(
        (r) async => switch (r.path) {
          'auth/login' => reply(200, tokens(accessA)),
          'me' => reply(200, account(id: '7')),
          'auth/refresh' => reply(200, tokens(accessB, login: false)),
          _ => throw StateError('Unexpected route'),
        },
      );
      final session = sessionWith(fixture);
      await session.signIn('a@b.invalid', 'password');
      final sockets = <TestSocket>[];
      final uris = <Uri>[];
      final repo = ApiSessionTelemetryRepository(
        session,
        dial: (uri) async {
          uris.add(uri);
          final socket = TestSocket();
          sockets.add(socket);
          return socket;
        },
      );
      final first = await repo.open(
        target,
        after: '0',
        renewToken: false,
        isLive: () => true,
      );
      expect(
        uris.single.toString(),
        'wss://fixture.invalid/api/driver/v1/sessions/78/telemetry',
      );
      expect(sockets.first.sent.single, {'token': accessA, 'after': '0'});
      await first.close();
      await repo.open(
        target,
        after: '9007199254740993',
        renewToken: true,
        isLive: () => true,
      );
      expect(sockets.last.sent.single, {
        'token': accessB,
        'after': '9007199254740993',
      });
      expect(
        fixture.requests.where((r) => r.path == 'auth/refresh'),
        hasLength(1),
      );
      session.signOut();
      await expectLater(
        repo.open(target, after: '0', renewToken: false, isLive: () => true),
        throwsA(anything),
      );
    },
  );
  test('late handshake sends no credentials after signout', () async {
    final fixture = DriverApiFixture(
      (r) async => switch (r.path) {
        'auth/login' => reply(200, tokens(accessA)),
        'me' => reply(200, account(id: '7')),
        _ => throw StateError('Unexpected route'),
      },
    );
    final session = sessionWith(fixture);
    await session.signIn('a@b.invalid', 'password');
    final pending = Completer<TelemetrySocket>();
    final repo = ApiSessionTelemetryRepository(
      session,
      dial: (_) => pending.future,
    );
    final opening = repo.open(
      target,
      after: '0',
      renewToken: false,
      isLive: () => true,
    );
    final rejected = expectLater(opening, throwsFormatException);
    await Future<void>.delayed(Duration.zero);
    session.signOut();
    final socket = TestSocket();
    pending.complete(socket);
    await rejected;
    expect(socket.sent, isEmpty);
    expect(socket.closes, 1);
  });
}
