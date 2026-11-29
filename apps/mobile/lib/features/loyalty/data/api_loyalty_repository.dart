import 'package:dio/dio.dart';
import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../../../core/api/driver_api_values.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/loyalty.dart';

class ApiLoyaltyRepository implements LoyaltyBalanceRepository {
  const ApiLoyaltyRepository(this._session);
  final DriverApiSession _session;
  static const pageSize = 20;

  @override
  LoyaltyRead read(AuthScope scope) => _read((cancel) async {
    final json = await _session.readLoyalty(scope.principalId, cancel);
    final status = switch (json['status']) {
      'active' => LoyaltyStatus.active,
      'none' => LoyaltyStatus.none,
      _ => throw _malformed,
    };
    final lots = json['expiring_soon'];
    if (lots is! List || json['expiring_within_days'] != 30) throw _malformed;
    final balance = LoyaltyBalance(
      scope: scope,
      status: status,
      availablePoints: _integer(json['points_available']),
      earnedTotal: _integer(json['points_earned_total']),
      redeemedTotal: _integer(json['points_redeemed_total']),
      expiringSoonPoints: _integer(json['points_expiring_soon']),
      expiringWithinDays: 30,
      expiringSoon: List.unmodifiable(
        lots.map((raw) {
          if (raw is! Map<String, dynamic>) throw _malformed;
          return (
            points: _integer(raw['points'], minimum: 1),
            expiresAt: _time(raw['expires_at']),
          );
        }),
      ),
      asOf: _time(json['as_of']),
    );
    if (status == LoyaltyStatus.none &&
        (balance.availablePoints != 0 ||
            balance.earnedTotal != 0 ||
            balance.redeemedTotal != 0 ||
            balance.expiringSoonPoints != 0 ||
            balance.expiringSoon.isNotEmpty)) {
      throw _malformed;
    }
    return balance;
  });

  @override
  LoyaltyRequest<LoyaltyTransactionPage> transactions(
    AuthScope scope,
    int page,
  ) => _read((cancel) async {
    if (page < 1 || page > 100000) throw _malformed;
    final json = await _session.readLoyaltyTransactions(
      scope.principalId,
      page,
      pageSize,
      cancel,
    );
    final rows = json['items'];
    final total = _integer(json['total']);
    if (rows is! List ||
        rows.length > pageSize ||
        json['page'] != page ||
        json['page_size'] != pageSize ||
        rows.length > total) {
      throw _malformed;
    }
    final ids = <String>{};
    final numbers = <int>{};
    final items = rows.map((raw) {
      if (raw is! Map<String, dynamic>) throw _malformed;
      final id = _id(raw['transaction_id']);
      final number = _integer(raw['entry_no'], minimum: 1);
      if (!ids.add(id) || !numbers.add(number)) throw _malformed;
      final kind = switch (raw['transaction_type']) {
        'earn' => LoyaltyTransactionKind.earn,
        'redeem' => LoyaltyTransactionKind.redeem,
        'restore' => LoyaltyTransactionKind.restore,
        'expire' => LoyaltyTransactionKind.expire,
        'adjust' => LoyaltyTransactionKind.adjust,
        _ => throw _malformed,
      };
      final points = _integer(raw['points'], minimum: -9007199254740991);
      if (!(switch (kind) {
        LoyaltyTransactionKind.earn ||
        LoyaltyTransactionKind.restore => points > 0,
        LoyaltyTransactionKind.redeem ||
        LoyaltyTransactionKind.expire => points < 0,
        LoyaltyTransactionKind.adjust => points == 0,
      })) {
        throw _malformed;
      }
      for (final field in ['expires_at', 'session_id', 'top_up_id']) {
        if (!raw.containsKey(field)) throw _malformed;
      }
      return LoyaltyTransaction(
        id: id,
        entryNo: number,
        kind: kind,
        points: points,
        expiresAt: raw['expires_at'] == null ? null : _time(raw['expires_at']),
        sessionId: raw['session_id'] == null ? null : _id(raw['session_id']),
        topUpId: raw['top_up_id'] == null ? null : _id(raw['top_up_id']),
        createdAt: _time(raw['created_at']),
      );
    });
    return LoyaltyTransactionPage(
      items: List.unmodifiable(items),
      page: page,
      pageSize: pageSize,
      total: total,
    );
  });

  LoyaltyRequest<T> _read<T>(Future<T> Function(CancelToken) load) {
    final cancel = CancelToken();
    return (result: load(cancel), cancel: cancel.cancel);
  }
}

const _malformed = DriverApiException(DriverApiProblem.malformed);
int _integer(Object? value, {int minimum = 0}) =>
    value is int && value >= minimum && value <= 9007199254740991
    ? value
    : throw _malformed;
DateTime _time(Object? value) =>
    driverApiTimestamp(value)?.toUtc() ?? (throw _malformed);
String _id(Object? value) =>
    isDriverApiId(value) ? value as String : throw _malformed;
