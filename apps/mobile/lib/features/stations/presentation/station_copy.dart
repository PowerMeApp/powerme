export '../../../core/l10n/update_time.dart' show updatedLabel;
import '../../../core/l10n/app_copy.dart';
import '../domain/station.dart';

String statusLabel(StationStatus status, AppCopy copy) => switch (status) {
  StationStatus.available => copy.text('Có thể sạc', 'Available'),
  StationStatus.inUse => copy.text('Đang sử dụng', 'In use'),
  StationStatus.freeingSoon => copy.text('Sắp trống', 'Freeing soon'),
  StationStatus.unavailable => copy.text('Không khả dụng', 'Unavailable'),
  StationStatus.offline => copy.text('Mất kết nối', 'Offline'),
  StationStatus.unknown => copy.text('Chưa rõ trạng thái', 'Status unknown'),
};

String stationAddress(Station station, AppCopy copy) =>
    station.address ?? copy.text('Chưa rõ địa chỉ', 'Address unknown');

String connectorPower(StationConnector connector, AppCopy copy) {
  final watts = connector.powerW;
  if (watts == null) return copy.text('Chưa rõ công suất', 'Power unknown');
  return '${watts % 1000 == 0 ? watts ~/ 1000 : watts / 1000} kW';
}

String connectorLabel(StationConnector connector, AppCopy copy) {
  final number = copy.text(
    'Súng ${gunLetter(connector.number)}',
    'Gun ${gunLetter(connector.number)}',
  );
  final point = connector.displayCode ?? connector.chargePointId;
  return point == null
      ? number
      : '${copy.text('Trụ', 'Charger')} $point · $number';
}

String connectorStatus(StationConnector connector, AppCopy copy) {
  final status = connector.suspended
      ? copy.text('Tạm ngừng', 'Suspended')
      : statusLabel(connector.status, copy);
  final quality = switch (connector.quality) {
    DataQuality.observed => null,
    DataQuality.stale => copy.text('Dữ liệu có thể đã cũ', 'Data may be stale'),
    DataQuality.unknown => copy.text('Chưa rõ độ mới', 'Freshness unknown'),
  };
  return quality == null ? status : '$status · $quality';
}

String arrivalBatteryLabel(double? soc, AppCopy copy) {
  if (soc == null || !soc.isFinite) {
    return copy.text('Chưa xác định', 'Unknown');
  }
  if (soc > 0 && soc < .1) return copy.text('Khoảng <0,1%', 'Approx. <0.1%');
  final value = ((soc * 10).floor() / 10).toStringAsFixed(1);
  return copy.text('Khoảng ${value.replaceAll('.', ',')}%', 'Approx. $value%');
}

String gunLetter(int number) =>
    number >= 1 && number <= 8 ? String.fromCharCode(64 + number) : '$number';
