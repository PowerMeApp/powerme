import '../domain/charging_capability.dart';

// Optional children degrade independently; status and billing remain authoritative.
ChargerModel? decodeChargerModel(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  var low = _integer(raw['min_voltage_v']);
  var high = _integer(raw['max_voltage_v']);
  if (low != null && high != null && low > high) {
    low = null;
    high = null;
  }
  return ChargerModel(
    code: _text(raw['code']),
    vendor: _text(raw['vendor']),
    series: _text(raw['series']),
    minVoltageV: low,
    maxVoltageV: high,
    maxCurrentA: _integer(raw['max_current_a']),
  );
}

VehicleFit? decodeVehicleFit(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  return VehicleFit(
    compatible: _boolean(raw['compatible']),
    effectiveKw: _number(raw['effective_kw']),
    limitedBy: _limiter(raw['limited_by']),
  );
}

EvInfo? decodeEvInfo(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  return EvInfo(
    maxVoltageV: _integer(raw['max_voltage_v']),
    maxCurrentA: _integer(raw['max_current_a']),
    maxPowerKw: _number(raw['max_power_kw']),
    batteryCapacityKwh: _number(raw['battery_capacity_kwh']),
    energyNeededKwh: _number(raw['energy_needed_kwh']),
    socAtReport: _soc(raw['soc_at_report']),
    socNow: _soc(raw['soc_now']),
    fullSoc: _soc(raw['full_soc']),
    bulkSoc: _soc(raw['bulk_soc']),
    reportedAt: _time(raw['reported_at']),
  );
}

EvFit? decodeEvFit(Object? raw) {
  if (raw is! Map<String, dynamic>) return null;
  final minutes = _integer(raw['est_minutes_to_bulk']);
  final full = _integer(raw['est_minutes_to_full']);
  return EvFit(
    voltageOk: _boolean(raw['voltage_ok']),
    effectiveKw: _number(raw['effective_kw']),
    limitedBy: _limiter(raw['limited_by']),
    estMinutesToBulk: minutes?.toInt(),
    estMinutesToFull: full?.toInt(),
  );
}

const _safe = 9007199254740991;
double? _number(Object? v) =>
    v is num && v.isFinite && v >= 0 && v <= _safe ? v.toDouble() : null;
double? _integer(Object? v) {
  final n = _number(v);
  return n != null && n == n.truncateToDouble() ? n : null;
}

double? _soc(Object? v) {
  final n = _integer(v);
  return n != null && n <= 100 ? n : null;
}

bool? _boolean(Object? v) => v is bool ? v : null;
String? _text(Object? v) => v is String && v.trim().isNotEmpty ? v : null;
CapabilityLimiter _limiter(Object? v) => switch (v) {
  'vehicle' => CapabilityLimiter.vehicle,
  'charger' => CapabilityLimiter.charger,
  _ => CapabilityLimiter.unknown,
};
DateTime? _time(Object? v) {
  if (v is! String || !RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(v)) return null;
  final t = DateTime.tryParse(v);
  return t != null &&
          t.isUtc &&
          t.toIso8601String().substring(0, 10) == v.substring(0, 10)
      ? t
      : null;
}
