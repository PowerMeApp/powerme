import '../domain/charging_estimate.dart';

// Optional forecasts fail independently of authoritative status and billing data.
TimeLeftEstimate? decodeTimeLeft(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  final at = _time(raw['computed_at']);
  final samples = raw['sample_count'];
  final reasons = raw['fallback_reasons'];
  final target = switch (raw['target']) {
    'charging_end' => EstimateTarget.chargingEnd,
    'bulk_soc' => EstimateTarget.bulkSoc,
    _ => null,
  };
  if (at == null ||
      target == null ||
      raw['connector_available'] != false ||
      samples is! int ||
      samples < 0 ||
      samples > _safe ||
      reasons is! List ||
      reasons.any((v) => v is! String) ||
      (raw['reason'] != null && raw['reason'] is! String) ||
      (raw['basis'] != null && raw['basis'] is! String) ||
      (raw['capacity_source'] != null && raw['capacity_source'] is! String) ||
      (target == EstimateTarget.bulkSoc && raw['target_soc'] != 80)) {
    return null;
  }
  final kind = switch (raw['kind']) {
    'limit' => EstimateKind.limit,
    'soc_curve' => EstimateKind.socCurve,
    'history' => EstimateKind.history,
    _ => EstimateKind.unknown,
  };
  final quality = raw['quality'] == 'uncalibrated'
      ? EstimateQuality.uncalibrated
      : EstimateQuality.unknown;
  final known =
      kind != EstimateKind.unknown && quality == EstimateQuality.uncalibrated;
  final low = _number(raw['min_minutes']);
  final high = _number(raw['max_minutes']);
  if (known &&
      (low == null ||
          high == null ||
          low > high ||
          low % 5 != 0 ||
          high % 5 != 0)) {
    return null;
  }
  return TimeLeftEstimate(
    kind: known ? kind : EstimateKind.unknown,
    target: target,
    quality: quality,
    computedAt: at,
    sampleCount: samples,
    minMinutes: known ? low : null,
    maxMinutes: known ? high : null,
    targetSoc: target == EstimateTarget.bulkSoc ? 80 : null,
    reason: raw['reason'] as String?,
    basis: raw['basis'] as String?,
    capacitySource: raw['capacity_source'] as String?,
    fallbackReasons: List<String>.unmodifiable(reasons),
  );
}

ArrivalWaitEstimate? decodeArrivalWait(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  final at = _time(raw['computed_at']);
  if (at == null) return null;
  final source = switch (raw['source']) {
    'time_left_limit' => ArrivalWaitSource.limit,
    'time_left_history' => ArrivalWaitSource.history,
    'time_left_soc_curve' => ArrivalWaitSource.socCurve,
    'brief_available' => ArrivalWaitSource.briefAvailable,
    'brief_freeing_soon' => ArrivalWaitSource.briefFreeingSoon,
    'brief_in_use' => ArrivalWaitSource.briefInUse,
    _ => ArrivalWaitSource.unknown,
  };
  final low = _number(raw['min_minutes']);
  final high = _number(raw['max_minutes']);
  final known = source != ArrivalWaitSource.unknown;
  if (known && (low == null || high == null || low > high)) return null;
  return ArrivalWaitEstimate(
    source: source,
    computedAt: at,
    minMinutes: known ? low : null,
    maxMinutes: known ? high : null,
  );
}

const _safe = 9007199254740991;
double? _number(Object? v) =>
    v is num && v.isFinite && v >= 0 && v <= _safe ? v.toDouble() : null;
DateTime? _time(Object? raw) {
  if (raw is! String || !RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(raw)) {
    return null;
  }
  final at = DateTime.tryParse(raw);
  return at != null &&
          at.isUtc &&
          at.toIso8601String().substring(0, 10) == raw.substring(0, 10)
      ? at
      : null;
}
