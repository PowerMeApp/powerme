import '../../../core/api/driver_api_values.dart';
import '../domain/statement_details.dart';

// Optional extensions degrade independently; settled totals keep their authority.
StatementDetails decodeStatementDetails(Map<String, dynamic> json) {
  return StatementDetails(
    idleFee: json.containsKey('idle_fee') ? _idleFee(json['idle_fee']) : null,
    totalVnd: _int(json['total_vnd']),
    startedAt: driverApiTimestamp(json['started_at']),
    stoppedAt: driverApiTimestamp(json['stopped_at']),
    siteName: _childText(json['site'], 'name'),
    vehicleLabel: _childText(json['vehicle'], 'label'),
    displayCode: _text(json['charge_point_display_code']),
    connectorNo: _int(json['connector_no'], minimum: 1),
    grossVnd: _int(json['gross_vnd']),
    roundingVnd: _int(json['rounding_vnd'], minimum: -9007199254740991),
    creditCappedVnd: _int(json['credit_capped_vnd']),
    pricingNote: _text(json['pricing_note']),
    segments: _rows(json['segments'], (r) {
      final from = driverApiTimestamp(r['from']),
          to = driverApiTimestamp(r['to']);
      final energy = _int(r['energy_wh']),
          rate = _int(r['price_per_kwh_vnd']),
          amount = _int(r['amount_vnd']);
      final label = _text(r['label']);
      if (from == null ||
          to == null ||
          !to.isAfter(from) ||
          energy == null ||
          rate == null ||
          amount == null ||
          !['off_peak', 'normal', 'peak'].contains(label)) {
        return null;
      }
      return (
        label: label!,
        from: from,
        to: to,
        energyWh: energy,
        rateVnd: rate,
        amountVnd: amount,
      );
    }),
    adjustments: _rows(json['adjustments'], (r) {
      final at = driverApiTimestamp(r['created_at']),
          amount = _int(r['amount_vnd'], minimum: -9007199254740991);
      if (at == null || amount == null || !isDriverApiId(r['id'])) return null;
      return (id: r['id'] as String, at: at, amountVnd: amount);
    }),
    meters: _meters(json['meter_values']),
  );
}

List<T> _rows<T>(Object? value, T? Function(Map<String, dynamic>) decode) {
  if (value is! List) return const [];
  final rows = <T>[];
  for (final r in value) {
    if (r is! Map<String, dynamic>) return const [];
    final item = decode(r);
    if (item == null) return const [];
    rows.add(item);
  }
  return List.unmodifiable(rows);
}

List<StatementMeter> _meters(Object? value) {
  if (value is! List || value.length > 200) return const [];
  final rows = _rows<StatementMeter>(value, (r) {
    final at = driverApiTimestamp(r['at']), wh = _int(r['wh']);
    return at == null || wh == null ? null : (at: at, wh: wh);
  });
  for (var i = 1; i < rows.length; i++) {
    if (!rows[i].at.isAfter(rows[i - 1].at) || rows[i].wh < rows[i - 1].wh) {
      return const [];
    }
  }
  return rows;
}

int? _int(Object? value, {int minimum = 0}) =>
    value is int && value >= minimum && value <= 9007199254740991
    ? value
    : null;
String? _text(Object? value) => value is String ? value : null;
String? _childText(Object? value, String key) =>
    value is Map<String, dynamic> ? _text(value[key]) : null;

StatementIdleFee _idleFee(Object? value) {
  if (value == null) {
    return const StatementIdleFee(state: StatementIdleFeeState.notCharged);
  }
  if (value is Map<String, dynamic>) {
    if (value['state'] == 'pending') {
      return const StatementIdleFee(state: StatementIdleFeeState.pending);
    }
    final amount = _int(value['amount_vnd']);
    if (value['state'] == 'final' && amount != null) {
      return StatementIdleFee(
        state: StatementIdleFeeState.finalized,
        amountVnd: amount,
        minutes: _int(value['minutes']),
      );
    }
  }
  return const StatementIdleFee(state: StatementIdleFeeState.unknown);
}
