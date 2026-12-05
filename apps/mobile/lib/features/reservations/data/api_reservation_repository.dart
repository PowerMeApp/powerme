import 'package:dio/dio.dart';
import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/reservation.dart';

class ApiReservationRepository implements ReservationRepository {
  ApiReservationRepository(this.session);
  final DriverApiSession session;

  ReservationRead<T> _request<T>(
    AuthScope scope,
    String path,
    T Function(int, Map<String, dynamic>) decode, {
    Map<String, Object?>? body,
    Map<String, Object?>? query,
    bool mutation = false,
    bool post = false,
  }) {
    final cancel = CancelToken();
    Future<T> run() async {
      try {
        final response = await session.reservationRequest(
          scope.principalId,
          path,
          cancel,
          body: body,
          query: query,
          post: post,
        );
        return decode(response.status, response.json);
      } on DriverApiException catch (e) {
        throw ReservationFailure(
          e.code ?? 'unavailable',
          uncertain:
              mutation &&
              !const [
                'provider_unavailable',
                'eta_unavailable',
              ].contains(e.code) &&
              (e.status == null ||
                  e.status! >= 500 ||
                  e.code == 'cancel_unconfirmed'),
        );
      } on FormatException {
        throw ReservationFailure('invalid_response', uncertain: mutation);
      }
    }

    return ReservationRead(run(), cancel.cancel);
  }

  Map<String, Object> _target(AuthScope scope, ReservationTarget t) {
    if (!identical(scope, t.scope)) {
      throw const ReservationFailure('scope_changed');
    }
    if (!t.locationConsent) {
      throw const ReservationFailure('location_consent_required');
    }
    if (!t.origin.location.valid) {
      throw const ReservationFailure('origin_coordinates_required');
    }
    return {
      'vehicle_id': t.vehicleId,
      'connector_id': t.connectorId,
      'latitude': t.origin.location.latitude,
      'longitude': t.origin.location.longitude,
      'location_consent': t.locationConsent,
    };
  }

  @override
  ReservationRead<ReservationPreview> preview(
    AuthScope scope,
    ReservationTarget target,
  ) => _request(
    scope,
    'reservations/preview',
    (_, j) => decodeReservationPreview(j),
    body: _target(scope, target),
    post: true,
  );

  @override
  ReservationRead<ReservationCreated> create(
    AuthScope scope,
    ReservationTarget target,
  ) => _request(
    scope,
    'reservations',
    (status, j) {
      final number = _number(j['reservation_no']);
      final state = ReservationStatus.fromWire(_string(j['status']));
      final pin = j['pin'];
      if (pin != null &&
          (pin is! String || !RegExp(r'^\d{6}$').hasMatch(pin))) {
        throw const FormatException();
      }
      return ReservationCreated(
        number: number,
        expiresAt: _date(j['expires_at']),
        status: state,
        outcome: _string(j['outcome']),
        heldVnd: _int(j['held_vnd']),
        pin: state == ReservationStatus.active ? pin as String? : null,
      );
    },
    body: _target(scope, target),
    mutation: true,
    post: true,
  );

  @override
  ReservationRead<ReservationPage<Reservation>> list(
    AuthScope scope,
    ReservationFilter filter,
    int page,
  ) => _request(
    scope,
    'reservations',
    (_, j) => decodeReservationPage(j),
    query: filter.query(page),
  );

  @override
  ReservationRead<Reservation> detail(AuthScope scope, String number) =>
      _request(
        scope,
        'reservations/${_number(number)}',
        (_, j) => decodeReservation(j),
      );

  @override
  ReservationRead<void> cancel(AuthScope scope, String number) => _request(
    scope,
    'reservations/${_number(number)}/cancel',
    (_, j) {},
    mutation: true,
    post: true,
  );

  @override
  ReservationRead<ReservationPage<ReservationRow>> collection(
    AuthScope scope,
    String number,
    ReservationCollection collection,
    Map<String, Object> query,
  ) => _request(
    scope,
    'reservations/${_number(number)}/${collection.name}',
    (_, j) => _page(j, (x) => _row(x, collection)),
    query: query,
  );
}

ReservationPreview decodeReservationPreview(Map<String, dynamic> j) {
  if (j['eligible'] is! bool) throw const FormatException();
  return ReservationPreview(
    etaSeconds: _int(j['eta_seconds']),
    bufferMinutes: _int(j['buffer_minutes']),
    holdMinutes: _int(j['hold_minutes']),
    eligible: j['eligible'] as bool,
    heldVnd: _int(j['held_vnd']),
    lateCancelFeeVnd: _int(j['late_cancel_fee_vnd']),
    noShowFeeVnd: _int(j['no_show_fee_vnd']),
    freeCancelGraceSeconds: _int(j['free_cancel_grace_seconds']),
    lateCancelWindowSeconds: _int(j['late_cancel_window_seconds']),
    policyVersion: _string(j['policy_version']),
  );
}

ReservationPage<Reservation> decodeReservationPage(Map<String, dynamic> j) =>
    _page(j, decodeReservation);

Reservation decodeReservation(Map<String, dynamic> j) {
  final vehicle = _optionalObject(j['vehicle']);
  final connector = _optionalObject(j['connector']);
  final site = _optionalObject(j['site']);
  final cancellation = _optionalObject(j['cancellation']);
  ReservationPage<ReservationRow> children(
    ReservationCollection kind,
    String field,
  ) {
    final raw = j[field];
    if (raw == null) return const ReservationPage();
    if (raw is! List) throw const FormatException();
    final pages = _optionalObject(j['collection_pages']);
    final meta = _optionalObject(pages?[field]);
    return _page({
      'items': raw,
      'total': meta?['total'] ?? raw.length,
      'page': meta?['page'] ?? 1,
      'page_size': meta?['page_size'] ?? 10,
    }, (x) => _row(x, kind));
  }

  return Reservation(
    number: _number(j['reservation_no']),
    status: ReservationStatus.fromWire(_string(j['status'])),
    expiresAt: _date(j['expires_at']),
    createdAt: j['created_at'] == null ? null : _date(j['created_at']),
    heldVnd: _int(j['held_vnd']),
    feeVnd: _int(j['fee_vnd']),
    deliveryState: _optionalString(j['delivery_state']),
    expiryReason: _optionalString(j['expiry_reason']),
    cancellationResult: _optionalString(cancellation?['result']),
    cancellationCause: _optionalString(cancellation?['cause']),
    vehicleId: _id(vehicle?['id']),
    vehicleLabel: vehicle == null
        ? null
        : [
            if (vehicle['brand'] != null) _string(vehicle['brand']),
            if (vehicle['model_name'] != null) _string(vehicle['model_name']),
          ].join(' '),
    connectorId: _id(connector?['id']),
    siteId: _id(site?['id']),
    siteName: _optionalString(site?['name']),
    address: _optionalString(site?['address']),
    displayCode: _optionalString(j['display_code']),
    connectorNo: j['connector_no'] == null ? null : _int(j['connector_no']),
    historyComplete: j['history_complete'] == true,
    events: children(ReservationCollection.events, 'timeline'),
    transactions: children(
      ReservationCollection.transactions,
      'fee_transactions',
    ),
    sessions: children(ReservationCollection.sessions, 'sessions'),
    connectors: children(ReservationCollection.connectors, 'guns'),
  );
}

ReservationPage<T> _page<T>(
  Map<String, dynamic> j,
  T Function(Map<String, dynamic>) decode,
) {
  final total = _int(j['total']),
      page = _int(j['page']),
      size = _int(j['page_size']);
  final items = j['items'];
  if (page < 1 ||
      page > 10000 ||
      size < 1 ||
      size > 100 ||
      items is! List ||
      items.length > size ||
      items.length > total) {
    throw const FormatException();
  }
  return ReservationPage(
    items: List.unmodifiable(items.map((x) => decode(_object(x)))),
    total: total,
    page: page,
    pageSize: size,
  );
}

ReservationRow _row(Map<String, dynamic> j, ReservationCollection kind) =>
    ReservationRow(
      id: _id(j['id']) ?? (throw const FormatException()),
      status: _optionalString(j['status'] ?? j['to_status']),
      type: _optionalString(j['type'] ?? j['origin']),
      event: _optionalString(j['event']),
      at: (j['occurred_at'] ?? j['created_at'] ?? j['started_at']) == null
          ? null
          : _date(j['occurred_at'] ?? j['created_at'] ?? j['started_at']),
      amountVnd: j['amount_vnd'] == null
          ? null
          : _int(j['amount_vnd'], signed: true),
      number: j['number'] == null ? null : _int(j['number']),
      messageCode: _optionalString(
        _optionalObject(j['cancellation'])?['message_code'],
      ),
      statement: _statement(j['statement']),
    );

ReservationStatement? _statement(Object? raw) {
  if (raw == null) return null;
  final j = _object(raw);
  return ReservationStatement(
    sessionId: _id(j['session_id']) ?? (throw const FormatException()),
    energyWh: _int(j['energy_wh']),
    amountVnd: _int(j['amount_vnd']),
    createdAt: _date(j['created_at']),
  );
}

Map<String, dynamic> _object(Object? x) {
  if (x is! Map<String, dynamic>) throw const FormatException();
  return x;
}

Map<String, dynamic>? _optionalObject(Object? x) =>
    x == null ? null : _object(x);
String _string(Object? x) {
  if (x is! String || x.isEmpty) throw const FormatException();
  return x;
}

String? _optionalString(Object? x) => x == null ? null : _string(x);
String? _id(Object? x) {
  if (x == null) return null;
  final s = _string(x);
  if (!RegExp(r'^[1-9]\d{0,18}$').hasMatch(s)) throw const FormatException();
  return s;
}

String _number(Object? x) {
  final s = x is int ? x.toString() : _string(x);
  if (!RegExp(r'^[1-9]\d{0,9}$').hasMatch(s) || int.parse(s) > 2147483647) {
    throw const FormatException();
  }
  return s;
}

int _int(Object? x, {bool signed = false}) {
  final value = x is String && RegExp(r'^-?\d+$').hasMatch(x)
      ? int.tryParse(x)
      : x;
  if (value is! int ||
      value.abs() > 9007199254740991 ||
      (!signed && value < 0)) {
    throw const FormatException();
  }
  return value;
}

DateTime _date(Object? x) {
  final s = _string(x);
  final d = DateTime.tryParse(s);
  if (d == null || !RegExp(r'(Z|[+-]\d\d:\d\d)$').hasMatch(s)) {
    throw const FormatException();
  }
  return d.toUtc();
}
