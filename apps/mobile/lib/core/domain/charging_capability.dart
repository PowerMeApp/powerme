enum CapabilityLimiter { vehicle, charger, unknown }

class ChargerModel {
  const ChargerModel({
    this.code,
    this.vendor,
    this.series,
    this.minVoltageV,
    this.maxVoltageV,
    this.maxCurrentA,
  });
  final String? code, vendor, series;
  final double? minVoltageV, maxVoltageV, maxCurrentA;
}

class VehicleFit {
  const VehicleFit({
    this.compatible,
    this.effectiveKw,
    this.limitedBy = CapabilityLimiter.unknown,
  });
  final bool? compatible;
  final double? effectiveKw;
  final CapabilityLimiter limitedBy;
}

class EvInfo {
  const EvInfo({
    this.maxVoltageV,
    this.maxCurrentA,
    this.maxPowerKw,
    this.batteryCapacityKwh,
    this.energyNeededKwh,
    this.socAtReport,
    this.socNow,
    this.fullSoc,
    this.bulkSoc,
    this.reportedAt,
  });
  final double? maxVoltageV,
      maxCurrentA,
      maxPowerKw,
      batteryCapacityKwh,
      energyNeededKwh,
      socAtReport,
      socNow,
      fullSoc,
      bulkSoc;
  final DateTime? reportedAt;
}

class EvFit {
  const EvFit({
    this.voltageOk,
    this.effectiveKw,
    this.limitedBy = CapabilityLimiter.unknown,
    this.estMinutesToBulk,
    this.estMinutesToFull,
  });
  final bool? voltageOk;
  final double? effectiveKw;
  final CapabilityLimiter limitedBy;
  final int? estMinutesToBulk;
  final int? estMinutesToFull;
}
