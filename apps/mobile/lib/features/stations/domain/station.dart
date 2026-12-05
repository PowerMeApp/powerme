import '../../../core/domain/charging_capability.dart';
import '../../../core/domain/charging_estimate.dart';
import 'station_tariff.dart';
import 'map_location.dart';
import 'station_route.dart';

enum StationStatus {
  available,
  inUse,
  freeingSoon,
  unavailable,
  offline,
  unknown,
}

enum DataQuality { observed, stale, unknown }

enum StationFilter { all, available, highPower }

class StationConnector {
  const StationConnector({
    required this.number,
    required this.type,
    required this.powerW,
    required this.status,
    required this.updatedAt,
    required this.quality,
    this.id,
    this.chargePointId,
    this.displayCode,
    this.availableNow,
    this.suspended = false,
    this.hardwarePowerW,
    this.chargerModel,
    this.vehicleFit,
    this.timeLeft,
    this.waitAtArrival,
  });
  final String? id;
  final String? chargePointId;
  final String? displayCode;
  final bool? availableNow;
  final bool suspended;
  final ChargerModel? chargerModel;
  final VehicleFit? vehicleFit;
  final TimeLeftEstimate? timeLeft;
  final ArrivalWaitEstimate? waitAtArrival;
  final DateTime? updatedAt;
  final DataQuality quality;
  final int number;
  final String type;
  final int? powerW;
  final int? hardwarePowerW;
  final StationStatus status;
}

class Station {
  const Station({
    required this.id,
    required this.name,
    required this.address,
    required this.status,
    required this.quality,
    required this.updatedAt,
    required this.availableCount,
    required this.connectors,
    this.operatorName = 'PowerMe',
    this.tariffVndPerKwh,
    this.tariff,
    this.reportedIssue = false,
    this.location,
    this.mapX = 0.5,
    this.mapY = 0.5,
  });
  final String id;
  int? get markerPowerW {
    int? power;
    for (final connector in connectors) {
      final value = connector.hardwarePowerW;
      if (value != null && value > 0 && (power == null || value > power)) {
        power = value;
      }
    }
    return power;
  }

  final String name;
  final String? address;
  final StationStatus status;
  final DataQuality quality;
  final DateTime? updatedAt;
  final int availableCount;
  final List<StationConnector> connectors;
  final String operatorName;
  final int? tariffVndPerKwh;
  final StationTariff? tariff;
  final bool reportedIssue;
  final MapLocation? location;
  final double mapX;
  final double mapY;
}

class StationOption {
  const StationOption({
    required this.station,
    required this.connectorId,
    required this.status,
    required this.updatedAt,
    this.rank,
    this.estimatedTariffVndPerKwh,
    this.etaSeconds,
    this.waitingSeconds,
    this.suggestionReason,
    this.chargingSeconds,
    this.estimatedCostVnd,
    this.estimateSource,
    this.rangeLabel,
    this.roadRoute,
  });
  StationConnector get connector => station.connectors.firstWhere(
    (c) => connectorId == (c.id ?? '${station.id}/${c.number}'),
  );
  final Station station;
  final String connectorId;
  final StationStatus status;
  final DateTime? updatedAt;
  final int? rank;
  final int? estimatedTariffVndPerKwh;
  final int? etaSeconds;
  final int? waitingSeconds;
  final String? suggestionReason;
  final int? chargingSeconds;
  final int? estimatedCostVnd;
  final String? estimateSource;
  final String? rangeLabel;
  final RoadRoute? roadRoute;
}
