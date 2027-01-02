import '../../../core/domain/history_month.dart';
import '../../auth/domain/auth_scope.dart';

typedef CreditRead<T> = ({Future<T> result, void Function() cancel});

enum CreditStatus { active, inShortfall, closed, none }

// T253: idleFee = phí chiếm chỗ; T259: subscriptionFee = phí gói thành viên; other = loại server thêm sau, hiện nhãn chung thay vì làm hỏng sổ.
enum LedgerKind {
  topUp,
  sessionDebit,
  refund,
  adjustment,
  reservationFee,
  idleFee,
  subscriptionFee,
  other,
}

enum LedgerAdjustmentReason { manual, sessionCorrection, other }

enum CreditLedgerFilter {
  all,
  topUps,
  debits,
  refunds,
  adjustments,
  reservationFees,
}

class ChargingCredit {
  const ChargingCredit({
    required this.balanceVnd,
    required this.heldVnd,
    required this.availableVnd,
    required this.status,
    required this.unresolvedRfidSessions,
    required this.blockingRfidSessions,
  });

  final int balanceVnd;
  final int heldVnd;
  final int availableVnd;
  final CreditStatus status;
  final int unresolvedRfidSessions;
  final int blockingRfidSessions;
}

class LedgerEntry {
  const LedgerEntry({
    required this.transactionId,
    required this.kind,
    required this.amountVnd,
    required this.createdAt,
    this.sessionId,
    this.topUpId,
    this.reservationNumber,
    this.adjustmentReason = LedgerAdjustmentReason.other,
  });

  final String transactionId;
  final LedgerKind kind;
  final int amountVnd;
  final DateTime createdAt;
  final String? sessionId;
  final String? topUpId;
  final int? reservationNumber;
  final LedgerAdjustmentReason adjustmentReason;
}

extension CreditLedgerRows on Iterable<LedgerEntry> {
  Iterable<LedgerEntry> forFilter(CreditLedgerFilter filter) =>
      switch (filter) {
        CreditLedgerFilter.all => this,
        CreditLedgerFilter.topUps => where(
          (entry) => entry.kind == LedgerKind.topUp,
        ),
        CreditLedgerFilter.debits => where((entry) => entry.amountVnd < 0),
        CreditLedgerFilter.refunds => where(
          (entry) => entry.kind == LedgerKind.refund,
        ),
        CreditLedgerFilter.adjustments => where(
          (entry) => entry.kind == LedgerKind.adjustment,
        ),
        CreditLedgerFilter.reservationFees => where(
          (entry) => entry.kind == LedgerKind.reservationFee,
        ),
      };

  Iterable<LedgerEntry> inMonth(HistoryMonth? month) =>
      month == null ? this : where((entry) => month.contains(entry.createdAt));

  Iterable<LedgerEntry> get sessionDebits =>
      where((entry) => entry.kind == LedgerKind.sessionDebit);
}

class CreditLedgerPage {
  const CreditLedgerPage({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
  });

  final List<LedgerEntry> items;
  final int page;
  final int pageSize;
  final int total;

  Iterable<LedgerEntry> get sessionDebits => items.sessionDebits;

  bool get hasNext => page < 100000 && page * pageSize < total;
}

abstract interface class ChargingCreditRepository {
  CreditRead<ChargingCredit> summary(AuthScope scope);
  CreditRead<CreditLedgerPage> transactions(AuthScope scope, int page);
}
