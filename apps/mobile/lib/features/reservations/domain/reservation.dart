import '../../auth/domain/auth_scope.dart';
import '../../stations/domain/station_discovery.dart';

enum ReservationStatus {
  active,
  fulfilled,
  cancelledFree,
  cancelledLate,
  expiredNoShow,
  voided,
  unknown;

  static ReservationStatus fromWire(String value) => switch (value) {
    'active' => active,
    'fulfilled' => fulfilled,
    'cancelled_free' => cancelledFree,
    'cancelled_late' => cancelledLate,
    'expired_no_show' => expiredNoShow,
    'voided' => voided,
    _ => unknown,
  };
}

class ReservationTarget {
  const ReservationTarget({
    required this.vehicleId,
    required this.connectorId,
    required this.origin,
    required this.scope,
    required this.locationConsent,
    this.siteId,
    this.label = '',
  });
  final String vehicleId, connectorId, label;
  final String? siteId;
  final DiscoveryOrigin origin;
  final bool locationConsent;
  final AuthScope scope;
}

class ReservationPreview {
  const ReservationPreview({
    required this.etaSeconds,
    required this.bufferMinutes,
    required this.holdMinutes,
    required this.eligible,
    required this.heldVnd,
    required this.lateCancelFeeVnd,
    required this.noShowFeeVnd,
    required this.freeCancelGraceSeconds,
    required this.lateCancelWindowSeconds,
    required this.policyVersion,
  });
  final int etaSeconds,
      bufferMinutes,
      holdMinutes,
      heldVnd,
      lateCancelFeeVnd,
      noShowFeeVnd,
      freeCancelGraceSeconds,
      lateCancelWindowSeconds;
  final bool eligible;
  final String policyVersion;
}

class ReservationPage<T> {
  const ReservationPage({
    this.items = const [],
    this.total = 0,
    this.page = 1,
    this.pageSize = 20,
  });
  final List<T> items;
  final int total, page, pageSize;
  bool get hasNext => page * pageSize < total && page < 10000;
}

class ReservationFilter {
  const ReservationFilter({
    this.status,
    this.siteId,
    this.vehicleId,
    this.dateFrom,
    this.dateTo,
    this.pageSize = 20,
  });
  final String? status, siteId, vehicleId, dateFrom, dateTo;
  final int pageSize;
  Map<String, Object> query(int page) => {
    'page': page,
    'page_size': pageSize,
    'status': ?status,
    'site_id': ?siteId,
    'vehicle_id': ?vehicleId,
    'date_from': ?dateFrom,
    'date_to': ?dateTo,
  };
}

enum ReservationCollection { events, transactions, sessions, connectors }

class ReservationRow {
  const ReservationRow({
    required this.id,
    this.status,
    this.type,
    this.event,
    this.at,
    this.amountVnd,
    this.number,
    this.messageCode,
    this.statement,
  });
  final String id;
  final String? status, type, event, messageCode;
  final DateTime? at;
  final int? amountVnd, number;
  final ReservationStatement? statement;
}

class ReservationStatement {
  const ReservationStatement({
    required this.sessionId,
    required this.energyWh,
    required this.amountVnd,
    required this.createdAt,
  });
  final String sessionId;
  final int energyWh, amountVnd;
  final DateTime createdAt;
}

class Reservation {
  const Reservation({
    required this.number,
    required this.status,
    required this.expiresAt,
    required this.heldVnd,
    required this.feeVnd,
    this.createdAt,
    this.deliveryState,
    this.expiryReason,
    this.cancellationResult,
    this.cancellationCause,
    this.vehicleId,
    this.vehicleLabel,
    this.connectorId,
    this.siteId,
    this.siteName,
    this.address,
    this.displayCode,
    this.connectorNo,
    this.historyComplete = false,
    this.pin,
    this.events = const ReservationPage(),
    this.transactions = const ReservationPage(),
    this.sessions = const ReservationPage(),
    this.connectors = const ReservationPage(),
  });
  final String number;
  final ReservationStatus status;
  final DateTime expiresAt;
  final DateTime? createdAt;
  final int heldVnd, feeVnd;
  final String? deliveryState,
      expiryReason,
      cancellationResult,
      cancellationCause,
      vehicleId,
      vehicleLabel,
      connectorId,
      siteId,
      siteName,
      address,
      displayCode,
      pin;
  final int? connectorNo;
  final bool historyComplete;
  final ReservationPage<ReservationRow> events,
      transactions,
      sessions,
      connectors;
  bool get isActive => status == ReservationStatus.active;
  bool get cancellationPending =>
      const ['pending', 'unknown', 'accepted'].contains(cancellationResult);
  Reservation withPin(String? value) => Reservation(
    number: number,
    status: status,
    expiresAt: expiresAt,
    heldVnd: heldVnd,
    feeVnd: feeVnd,
    createdAt: createdAt,
    deliveryState: deliveryState,
    expiryReason: expiryReason,
    cancellationResult: cancellationResult,
    cancellationCause: cancellationCause,
    vehicleId: vehicleId,
    vehicleLabel: vehicleLabel,
    connectorId: connectorId,
    siteId: siteId,
    siteName: siteName,
    address: address,
    displayCode: displayCode,
    connectorNo: connectorNo,
    historyComplete: historyComplete,
    pin: isActive ? value : null,
    events: events,
    transactions: transactions,
    sessions: sessions,
    connectors: connectors,
  );
}

class ReservationCreated {
  const ReservationCreated({
    required this.number,
    required this.expiresAt,
    required this.status,
    required this.outcome,
    required this.heldVnd,
    this.pin,
  });
  final String number, outcome;
  final String? pin;
  final DateTime expiresAt;
  final ReservationStatus status;
  final int heldVnd;
}

class ReservationRead<T> {
  const ReservationRead(this.result, this.cancel);
  final Future<T> result;
  final void Function() cancel;
}

class ReservationFailure implements Exception {
  const ReservationFailure(this.code, {this.uncertain = false});
  final String code;
  final bool uncertain;
}

abstract interface class ReservationRepository {
  ReservationRead<ReservationPreview> preview(
    AuthScope scope,
    ReservationTarget target,
  );
  ReservationRead<ReservationCreated> create(
    AuthScope scope,
    ReservationTarget target,
  );
  ReservationRead<ReservationPage<Reservation>> list(
    AuthScope scope,
    ReservationFilter filter,
    int page,
  );
  ReservationRead<Reservation> detail(AuthScope scope, String number);
  ReservationRead<void> cancel(AuthScope scope, String number);
  ReservationRead<ReservationPage<ReservationRow>> collection(
    AuthScope scope,
    String number,
    ReservationCollection collection,
    Map<String, Object> query,
  );
}
