import 'charge_session.dart';

class TelemetrySample {
  const TelemetrySample({
    required this.id,
    required this.cpTime,
    required this.receivedAt,
    required this.measurand,
    required this.value,
    required this.unit,
    required this.replayed,
    required this.phase,
    required this.frameId,
    required this.reason,
  });
  final BigInt id;
  final DateTime cpTime, receivedAt;
  final String measurand;
  final double? value;
  final String? unit, phase, frameId, reason;
  final bool replayed;
  double? get powerKw =>
      !replayed &&
          phase == null &&
          measurand == 'Power.Active.Import' &&
          value != null
      ? switch (unit) {
          'W' => value! / 1000,
          'kW' => value,
          _ => null,
        }
      : null;
  double? get soc =>
      !replayed &&
          phase == null &&
          measurand == 'SoC' &&
          (unit == null || unit == 'Percent' || unit == '%') &&
          value != null &&
          value! <= 100
      ? value
      : null;
  bool sameFrame(TelemetrySample other) =>
      cpTime == other.cpTime &&
      receivedAt == other.receivedAt &&
      frameId == other.frameId;
}

class TelemetryBatch {
  const TelemetryBatch(this.cursor, this.samples);
  final BigInt cursor;
  final List<TelemetrySample> samples;
}

abstract interface class TelemetryConnection {
  Stream<TelemetryBatch> get batches;
  int? get closeCode;
  Future<void> close();
}

abstract interface class SessionTelemetryRepository {
  Future<TelemetryConnection> open(
    ChargeSessionTarget target, {
    required String after,
    required bool renewToken,
    required bool Function() isLive,
  });
}
