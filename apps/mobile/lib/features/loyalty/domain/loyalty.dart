import '../../auth/domain/auth_scope.dart';

// Driver API §14 / BR-P35; the live quote still limits redemption.
const minRedemptionPoints = 500;

enum LoyaltyStatus { active, none }

enum LoyaltyTransactionKind { earn, redeem, restore, expire, adjust }

class LoyaltyBalance {
  const LoyaltyBalance({
    required this.scope,
    required this.status,
    required this.availablePoints,
    required this.earnedTotal,
    required this.redeemedTotal,
    required this.expiringSoonPoints,
    required this.expiringWithinDays,
    required this.expiringSoon,
    required this.asOf,
  });
  final AuthScope scope;
  final LoyaltyStatus status;
  final int availablePoints;
  final int earnedTotal;
  final int redeemedTotal;
  final int expiringSoonPoints;
  final int expiringWithinDays;
  final List<LoyaltyExpiringLot> expiringSoon;
  final DateTime asOf;
}

typedef LoyaltyExpiringLot = ({int points, DateTime expiresAt});
typedef LoyaltyRequest<T> = ({Future<T> result, void Function() cancel});
typedef LoyaltyRead = LoyaltyRequest<LoyaltyBalance>;

class LoyaltyTransaction {
  const LoyaltyTransaction({
    required this.id,
    required this.entryNo,
    required this.kind,
    required this.points,
    required this.expiresAt,
    required this.sessionId,
    required this.topUpId,
    required this.createdAt,
  });
  final String id;
  final int entryNo;
  final LoyaltyTransactionKind kind;
  final int points;
  final DateTime? expiresAt;
  final String? sessionId;
  final String? topUpId;
  final DateTime createdAt;
}

class LoyaltyTransactionPage {
  const LoyaltyTransactionPage({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
  });
  final List<LoyaltyTransaction> items;
  final int page;
  final int pageSize;
  final int total;
  int get pageCount => (total + pageSize - 1) ~/ pageSize;
  bool get hasNext => page < pageCount && page < 100000;
}

abstract interface class LoyaltyBalanceRepository {
  LoyaltyRead read(AuthScope scope);
  LoyaltyRequest<LoyaltyTransactionPage> transactions(
    AuthScope scope,
    int page,
  );
}

class PointLot {
  const PointLot(this.id, this.points, this.expiresAt);
  final String id;
  final int points;
  final DateTime expiresAt;
}

class PointMovement {
  const PointMovement(this.reference, this.label, this.points, this.at);
  final String reference;
  final String label;
  final int points;
  final DateTime at;
}
