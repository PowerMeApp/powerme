import 'package:driver_app/features/auth/domain/auth_scope.dart';
import 'package:driver_app/features/loyalty/domain/loyalty.dart';

class LoyaltySnapshot {
  const LoyaltySnapshot(
    this.scope,
    this.version,
    this.available,
    this.reserved,
    this.expiringSoon,
    this.lots,
    this.entries,
  );
  final AuthScope scope;
  final int version;
  final int available;
  final int reserved;
  final int expiringSoon;
  final List<PointLot> lots;
  final List<PointMovement> entries;
}

abstract interface class LoyaltyRepository {
  Future<LoyaltySnapshot> loyalty();
}
