typedef StatementSegment = ({
  String label,
  DateTime from,
  DateTime to,
  int energyWh,
  int rateVnd,
  int amountVnd,
});
typedef StatementAdjustment = ({String id, DateTime at, int amountVnd});
typedef StatementMeter = ({DateTime at, int wh});

class StatementDetails {
  const StatementDetails({
    this.startedAt,
    this.stoppedAt,
    this.siteName,
    this.vehicleLabel,
    this.displayCode,
    this.connectorNo,
    this.grossVnd,
    this.roundingVnd,
    this.creditCappedVnd,
    this.pricingNote,
    this.segments = const [],
    this.adjustments = const [],
    this.meters = const [],
  });
  final DateTime? startedAt, stoppedAt;
  final String? siteName, vehicleLabel, displayCode, pricingNote;
  final int? connectorNo, grossVnd, roundingVnd, creditCappedVnd;
  final List<StatementSegment> segments;
  final List<StatementAdjustment> adjustments;
  final List<StatementMeter> meters;
}
