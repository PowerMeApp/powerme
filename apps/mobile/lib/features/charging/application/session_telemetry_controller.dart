import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/charge_session.dart';
import '../domain/session_telemetry.dart';

final sessionTelemetryRepositoryProvider =
    Provider<SessionTelemetryRepository?>((ref) => null);

class TelemetryPoint {
  const TelemetryPoint(
    this.time,
    this.receivedAt,
    this.powerKw,
    this.soc,
    this.reason,
  );
  final DateTime time, receivedAt;
  final double? powerKw, soc;
  final String? reason;
}

enum TelemetryStatus { waiting, connected, disconnected }

class SessionTelemetryController extends ChangeNotifier {
  SessionTelemetryController(
    this.repository,
    this.target, {
    DateTime Function()? now,
  }) : now = now ?? DateTime.now;
  final SessionTelemetryRepository? repository;
  final ChargeSessionTarget target;
  final DateTime Function() now;
  TelemetryConnection? _connection;
  StreamSubscription<TelemetryBatch>? _subscription;
  Timer? _retry, _freshness;
  int _generation = 0, _failures = 0;
  bool _visible = false, _disposed = false, _denied = false;
  bool connected = false;
  TelemetryStatus status = TelemetryStatus.waiting;
  BigInt _cursor = BigInt.zero;
  String get cursor => _cursor.toString();
  final _samples = <TelemetrySample>[];
  List<TelemetryPoint> points = const [];
  TelemetryPoint? get current {
    if (!connected || points.isEmpty) return null;
    final point = points.last;
    final age = now().toUtc().difference(point.receivedAt);
    return age.isNegative || age > const Duration(seconds: 120) ? null : point;
  }

  void setVisible(bool visible) {
    if (_disposed || _visible == visible) return;
    _visible = visible;
    final generation = ++_generation;
    _retry?.cancel();
    _freshness?.cancel();
    _disconnect();
    if (visible && repository != null) {
      status = points.isEmpty
          ? TelemetryStatus.waiting
          : TelemetryStatus.disconnected;
      _freshness = Timer.periodic(
        const Duration(seconds: 5),
        (_) => notifyListeners(),
      );
      unawaited(_connect(generation, renew: false));
    }
  }

  bool _current(int generation) =>
      !_disposed && _visible && generation == _generation;
  void _disconnect() {
    connected = false;
    final subscription = _subscription;
    _subscription = null;
    if (subscription != null) unawaited(subscription.cancel());
    final connection = _connection;
    _connection = null;
    if (connection != null) {
      unawaited(connection.close().catchError((Object _) {}));
    }
  }

  Future<void> _connect(int generation, {required bool renew}) async {
    try {
      final connection = await repository!.open(
        target,
        after: cursor,
        renewToken: renew,
        isLive: () => _current(generation),
      );
      if (!_current(generation)) {
        await connection.close();
        return;
      }
      _connection = connection;
      status = TelemetryStatus.waiting;
      _subscription = connection.batches.listen(
        (batch) {
          if (!_current(generation) || _connection != connection) return;
          if (batch.cursor <= _cursor) return;
          _samples.addAll(
            batch.samples.where(
              (s) =>
                  s.id > _cursor &&
                  !s.replayed &&
                  s.phase == null &&
                  (s.measurand == 'Power.Active.Import' ||
                      s.measurand == 'SoC'),
            ),
          );
          _cursor = batch.cursor;
          if (_samples.length > 256) {
            _samples.removeRange(0, _samples.length - 256);
          }
          _rebuild();
          connected = true;
          status = TelemetryStatus.connected;
          _failures = 0;
          _denied = false;
          notifyListeners();
        },
        onError: (Object _) => _lost(generation, connection),
        onDone: () => _lost(generation, connection),
        cancelOnError: true,
      );
      notifyListeners();
    } catch (_) {
      if (_current(generation)) {
        status = TelemetryStatus.disconnected;
        notifyListeners();
        _schedule(generation);
      }
    }
  }

  void _lost(int generation, TelemetryConnection connection) {
    if (!_current(generation) || _connection != connection) return;
    final rejected = connection.closeCode == 1008;
    final stop = rejected && _denied;
    if (rejected) _denied = true;
    _disconnect();
    status = TelemetryStatus.disconnected;
    notifyListeners();
    if (!stop) _schedule(generation, renew: rejected);
  }

  void _schedule(int generation, {bool renew = false}) {
    if (!_current(generation)) return;
    final seconds = math.min(30, 2 * (1 << math.min(_failures++, 4)));
    _retry?.cancel();
    _retry = Timer(
      Duration(seconds: seconds),
      () => unawaited(_connect(generation, renew: renew)),
    );
  }

  void _rebuild() {
    final groups = <List<TelemetrySample>>[];
    for (final sample in _samples) {
      final matches = groups.where((g) => g.first.sameFrame(sample));
      if (matches.isEmpty) {
        groups.add([sample]);
      } else {
        matches.first.add(sample);
      }
    }
    groups.sort((a, b) {
      final byTime = a.first.cpTime.compareTo(b.first.cpTime);
      return byTime != 0
          ? byTime
          : a.first.receivedAt.compareTo(b.first.receivedAt);
    });
    double? unique(Iterable<double?> values) {
      final all = values.toList();
      final known = all.whereType<double>().toSet();
      return all.isNotEmpty && !all.contains(null) && known.length == 1
          ? known.single
          : null;
    }

    points = List.unmodifiable(
      groups.map((g) {
        final powers = g
            .where((s) => s.measurand == 'Power.Active.Import')
            .toList();
        final power = unique(powers.map((s) => s.powerKw));
        final reasons = powers.map((s) => s.reason).toSet();
        return TelemetryPoint(
          g.first.cpTime,
          g.first.receivedAt,
          power,
          unique(g.where((s) => s.measurand == 'SoC').map((s) => s.soc)),
          power != null && reasons.length == 1 ? reasons.single : null,
        );
      }),
    );
  }

  @override
  void dispose() {
    setVisible(false);
    _disposed = true;
    super.dispose();
  }
}
