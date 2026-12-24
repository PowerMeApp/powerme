import 'dart:convert';
import '../../../core/api/driver_api_session.dart';
import '../domain/charge_session.dart';
import '../domain/session_telemetry.dart';
import 'session_telemetry_socket.dart';
import 'telemetry_transport.dart';

class ApiSessionTelemetryRepository implements SessionTelemetryRepository {
  ApiSessionTelemetryRepository(this.session, {TelemetryDial? dial})
    : dial = dial ?? connectTelemetry;
  final DriverApiSession session;
  final TelemetryDial dial;
  @override
  Future<TelemetryConnection> open(
    ChargeSessionTarget target, {
    required String after,
    required bool renewToken,
    required bool Function() isLive,
  }) async {
    final credentials = await session.telemetryCredentials(
      target.scope.principalId,
      target.id,
      renew: renewToken,
    );
    if (!isLive() || !credentials.isCurrent()) {
      throw const FormatException('Telemetry view inactive');
    }
    final socket = await dial(credentials.uri);
    // A pending dial can finish after the screen is hidden or disposed.
    if (!isLive() || !credentials.isCurrent()) {
      await socket.close();
      throw const FormatException('Session changed');
    }
    try {
      socket.send(jsonEncode({'token': credentials.token, 'after': after}));
      return _Connection(socket, () => isLive() && credentials.isCurrent());
    } catch (_) {
      await socket.close();
      rethrow;
    }
  }
}

class _Connection implements TelemetryConnection {
  _Connection(this.socket, this.isCurrent);
  final TelemetrySocket socket;
  final bool Function() isCurrent;
  @override
  Stream<TelemetryBatch> get batches => socket.messages.map((raw) {
    if (!isCurrent()) throw const FormatException('Session changed');
    return decodeTelemetry(raw);
  });
  @override
  int? get closeCode => socket.closeCode;
  @override
  Future<void> close() => socket.close();
}

BigInt _id(Object? raw) {
  if (raw is! String || !RegExp(r'^(0|[1-9][0-9]{0,18})$').hasMatch(raw)) {
    throw const FormatException('Invalid telemetry ID');
  }
  final value = BigInt.parse(raw);
  if (value > BigInt.parse('9223372036854775807')) {
    throw const FormatException('Invalid telemetry ID');
  }
  return value;
}

TelemetryBatch decodeTelemetry(Object? raw) {
  if (raw is! String || raw.length > 1048576) {
    throw const FormatException('Invalid telemetry frame');
  }
  final json = jsonDecode(raw);
  if (json is! Map ||
      json['type'] != 'telemetry' ||
      json['samples'] is! List ||
      (json['samples'] as List).length > 256) {
    throw const FormatException('Invalid telemetry frame');
  }
  final cursor = _id(json['cursor']);
  final samples = <TelemetrySample>[];
  BigInt? previous;
  for (final row in json['samples'] as List) {
    if (row is! Map ||
        row['measurand'] is! String ||
        row['replayed'] is! bool) {
      throw const FormatException('Invalid telemetry sample');
    }
    final id = _id(row['id']);
    if (id == BigInt.zero ||
        (previous != null && id <= previous) ||
        id > cursor) {
      throw const FormatException('Unordered telemetry');
    }
    previous = id;
    DateTime time(String key) {
      final raw = row[key];
      final parsed = raw is String ? DateTime.tryParse(raw) : null;
      if (parsed == null || !parsed.isUtc) {
        throw const FormatException('Invalid telemetry time');
      }
      return parsed;
    }

    final rawValue = row['value'];
    final parsed = rawValue is num
        ? rawValue.toDouble()
        : rawValue is String
        ? double.tryParse(rawValue)
        : null;
    final value = parsed != null && parsed.isFinite && parsed >= 0
        ? parsed
        : null;
    String? optional(String key) {
      if (row[key] != null && row[key] is! String) {
        throw const FormatException('Invalid telemetry metadata');
      }
      return row[key] as String?;
    }

    samples.add(
      TelemetrySample(
        id: id,
        cpTime: time('cp_timestamp'),
        receivedAt: time('received_at'),
        measurand: row['measurand'],
        value: value,
        unit: optional('unit'),
        phase: optional('phase'),
        frameId: optional('message_log_id'),
        reason: optional('power_limit_reason'),
        replayed: row['replayed'],
      ),
    );
  }
  if (samples.isEmpty || previous != cursor) {
    throw const FormatException('Invalid telemetry cursor');
  }
  return TelemetryBatch(cursor, List.unmodifiable(samples));
}
