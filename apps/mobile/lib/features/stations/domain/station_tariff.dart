enum TariffBand { offPeak, normal, peak }

class TariffPeriod {
  const TariffPeriod({
    required this.band,
    required this.timeStart,
    required this.timeEnd,
    required this.pricePerKwhVnd,
  });
  final TariffBand band;
  final String timeStart;
  final String timeEnd;
  final int pricePerKwhVnd;
}

class StationTariff {
  const StationTariff({
    required this.currency,
    required this.unit,
    required this.timezone,
    required this.effectiveDate,
    required this.current,
    required this.maxPricePerKwhVnd,
    required this.periods,
  });
  final String currency;
  final String unit;
  final String timezone;
  final String effectiveDate;
  final TariffPeriod? current;
  final int maxPricePerKwhVnd;
  final List<TariffPeriod> periods;

  // Schedule a read at the server's boundary; never select a band locally.
  DateTime? get refreshAt {
    final end = current?.timeEnd;
    if (end == null) return null;
    final midnight = DateTime.parse('${effectiveDate}T00:00:00Z');
    final parts = end.split(':').map(int.parse).toList();
    return midnight.add(Duration(hours: parts[0] - 7, minutes: parts[1]));
  }
}
