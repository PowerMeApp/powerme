import '../../../core/api/charging_capability_json.dart';
import 'dart:async';
import 'driver_tariff.dart';
import 'package:dio/dio.dart';

import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../../../core/api/driver_api_values.dart';
import '../domain/connector_lookup.dart';
import '../domain/station.dart';

class ApiConnectorLookupRepository implements ConnectorLookupRepository {
  ApiConnectorLookupRepository(this._session);

  final DriverApiSession _session;
  final _reads = <CancelToken>{};
  bool _disposed = false;

  @override
  Future<ResolvedConnector> resolve(
    String vehicleId,
    ConnectorReference code, {
    Future<void>? cancelled,
  }) async {
    if (_disposed) throw const DriverApiException(DriverApiProblem.ended);
    final cancel = CancelToken();
    _reads.add(cancel);
    if (cancelled != null) unawaited(cancelled.then((_) => cancel.cancel()));
    try {
      final json = await _session.readForVehicle(
        'connectors/by-code/${Uri.encodeComponent(code.displayCode)}/${code.number}',
        vehicleId,
        const {},
        cancel: cancel,
      );
      final id = json['connector_id'];
      final name = json['site_name'];
      final online = json['is_online'];
      final rawStatus = json['status'];
      final issue = json['reported_issue'];
      final blocked = json['blocked'];
      if (!isDriverApiId(id) ||
          name is! String ||
          name.trim().isEmpty ||
          online is! bool ||
          rawStatus is! String ||
          (issue != null && issue is! bool) ||
          (blocked != null && blocked is! bool) ||
          (json['suspended'] != null && json['suspended'] is! bool) ||
          (json['display_code'] != null &&
              json['display_code'] != code.displayCode) ||
          json['connector_no'] != code.number) {
        throw const DriverApiException(DriverApiProblem.malformed);
      }
      final status = online
          ? switch (rawStatus) {
              'Available' => StationStatus.available,
              'Preparing' ||
              'Charging' ||
              'SuspendedEV' ||
              'SuspendedEVSE' => StationStatus.inUse,
              'Finishing' => StationStatus.freeingSoon,
              'Faulted' ||
              'Unavailable' ||
              'Reserved' => StationStatus.unavailable,
              _ => StationStatus.unknown,
            }
          : StationStatus.offline;
      return (
        id: id as String,
        displayCode: code.displayCode,
        number: code.number,
        stationName: name,
        status: status,
        reportedIssue: issue == true,
        suspended: json['suspended'] == true,
        tariff: driverTariff(json['tariff']),
        chargerModel: decodeChargerModel(json['charger_model']),
        vehicleFit: decodeVehicleFit(json['vehicle_fit']),
        canRequestStart:
            online &&
            blocked != true &&
            json['suspended'] != true &&
            (rawStatus == 'Available' || rawStatus == 'Preparing'),
      );
    } finally {
      _reads.remove(cancel);
    }
  }

  void dispose() {
    _disposed = true;
    for (final cancel in _reads) {
      cancel.cancel();
    }
    _reads.clear();
  }
}
