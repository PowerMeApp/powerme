import '../../../core/api/driver_api_exception.dart';
import '../domain/station_tariff.dart';

StationTariff? driverTariff(Object? raw) {
  if (raw == null) return null;
  if (raw is! Map<String, dynamic> ||
      raw['currency'] != 'VND' ||
      raw['unit'] != 'kWh' ||
      raw['timezone'] != 'Asia/Ho_Chi_Minh' ||
      !raw.containsKey('current')) {
    throw _malformed;
  }
  final date = raw['effective_date'];
  if (date is! String ||
      !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(date) ||
      DateTime.tryParse(date)?.toIso8601String().substring(0, 10) != date) {
    throw _malformed;
  }
  final rows = raw['periods'];
  if (rows is! List || rows.isEmpty) throw _malformed;
  final periods = List<TariffPeriod>.unmodifiable(rows.map(_period));
  final maximum = _price(raw['max_price_per_kwh_vnd']);
  var last = '00:00';
  for (final period in periods) {
    if (period.timeStart.compareTo(last) < 0 ||
        period.pricePerKwhVnd > maximum) {
      throw _malformed;
    }
    last = period.timeEnd;
  }
  final current = raw['current'] == null ? null : _period(raw['current']);
  if (current != null &&
      !periods.any(
        (p) =>
            p.band == current.band &&
            p.timeStart == current.timeStart &&
            p.timeEnd == current.timeEnd &&
            p.pricePerKwhVnd == current.pricePerKwhVnd,
      )) {
    throw _malformed;
  }
  return StationTariff(
    currency: 'VND',
    unit: 'kWh',
    timezone: 'Asia/Ho_Chi_Minh',
    effectiveDate: date,
    current: current,
    maxPricePerKwhVnd: maximum,
    periods: periods,
  );
}

TariffPeriod _period(Object? raw) {
  if (raw is! Map<String, dynamic>) throw _malformed;
  final start = raw['time_start'];
  final end = raw['time_end'];
  final time = RegExp(r'^([01][0-9]|2[0-3]):[0-5][0-9]$');
  if (start is! String ||
      end is! String ||
      !time.hasMatch(start) ||
      !(time.hasMatch(end) || end == '24:00') ||
      start.compareTo(end) >= 0) {
    throw _malformed;
  }
  return TariffPeriod(
    band: switch (raw['band']) {
      'off_peak' => TariffBand.offPeak,
      'normal' => TariffBand.normal,
      'peak' => TariffBand.peak,
      _ => throw _malformed,
    },
    timeStart: start,
    timeEnd: end,
    pricePerKwhVnd: _price(raw['price_per_kwh_vnd']),
  );
}

int _price(Object? raw) =>
    raw is int && raw > 0 && raw <= 9007199254740991 ? raw : throw _malformed;
const _malformed = DriverApiException(DriverApiProblem.malformed);
