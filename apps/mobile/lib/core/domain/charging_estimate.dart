enum EstimateKind { limit, socCurve, history, unknown }

enum EstimateTarget { chargingEnd, bulkSoc }

enum EstimateQuality { uncalibrated, unknown }

enum ArrivalWaitSource {
  limit,
  history,
  socCurve,
  briefAvailable,
  briefFreeingSoon,
  briefInUse,
  unknown,
}

class TimeLeftEstimate {
  const TimeLeftEstimate({
    required this.kind,
    required this.target,
    required this.quality,
    required this.computedAt,
    required this.sampleCount,
    this.minMinutes,
    this.maxMinutes,
    this.targetSoc,
    this.reason,
    this.basis,
    this.capacitySource,
    this.fallbackReasons = const [],
  });
  final EstimateKind kind;
  final EstimateTarget target;
  final EstimateQuality quality;
  final DateTime computedAt;
  final int sampleCount;
  final double? minMinutes;
  final double? maxMinutes;
  final int? targetSoc;
  final String? reason;
  final String? basis;
  final String? capacitySource;
  final List<String> fallbackReasons;
  bool get hasRange =>
      kind != EstimateKind.unknown &&
      quality == EstimateQuality.uncalibrated &&
      minMinutes != null &&
      maxMinutes != null;
}

class ArrivalWaitEstimate {
  const ArrivalWaitEstimate({
    required this.source,
    required this.computedAt,
    this.minMinutes,
    this.maxMinutes,
  });
  final ArrivalWaitSource source;
  final DateTime computedAt;
  final double? minMinutes;
  final double? maxMinutes;
  bool get hasRange =>
      source != ArrivalWaitSource.unknown &&
      minMinutes != null &&
      maxMinutes != null;
}
