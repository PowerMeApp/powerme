import '../../../core/domain/history_month.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/application/load_more_controller.dart';

import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/charging_credit.dart';

final chargingCreditRepositoryProvider = Provider<ChargingCreditRepository>(
  (ref) => throw StateError('Configure charging credit in ApiApp.'),
);

final creditLedgerFilterProvider =
    NotifierProvider.autoDispose<
      CreditLedgerFilterController,
      CreditLedgerFilter
    >(CreditLedgerFilterController.new);

class CreditLedgerFilterController extends Notifier<CreditLedgerFilter> {
  @override
  CreditLedgerFilter build() {
    ref.watch(authScopeProvider);
    return CreditLedgerFilter.all;
  }

  void select(CreditLedgerFilter filter) => state = filter;
}

final chargingCreditProvider = FutureProvider.autoDispose<ChargingCredit>(
  (ref) =>
      _readOwnedCredit(ref, (repository, scope) => repository.summary(scope)),
  retry: (_, _) => null,
);

final creditLedgerProvider = FutureProvider.autoDispose
    .family<CreditLedgerPage, int>(
      (ref, page) => _readOwnedCredit(
        ref,
        (repository, scope) => repository.transactions(scope, page),
      ),
      retry: (_, _) => null,
    );

Future<T> _readOwnedCredit<T>(
  Ref ref,
  CreditRead<T> Function(ChargingCreditRepository, AuthScope) read,
) async {
  final scope = ref.watch(authScopeProvider);
  if (scope == signedOutScope) throw StateError('Driver is signed out.');
  final request = read(ref.watch(chargingCreditRepositoryProvider), scope);
  ref.onDispose(request.cancel);
  final result = await request.result;
  if (!ref.mounted || ref.read(authScopeProvider) != scope) {
    throw StateError('Driver session changed.');
  }
  return result;
}

final creditTransactionsControllerProvider =
    Provider.autoDispose<LoadMoreController<LedgerEntry>>((ref) {
      final scope = ref.watch(authScopeProvider);
      final repository = ref.watch(chargingCreditRepositoryProvider);
      final controller = LoadMoreController<LedgerEntry>(
        identity: (item) => item.transactionId,
        read: (page) {
          if (scope == signedOutScope) {
            throw StateError('Authentication required');
          }
          final request = repository.transactions(scope, page);
          return (
            cancel: request.cancel,
            result: request.result.then((result) {
              if (!ref.mounted ||
                  !identical(ref.read(authScopeProvider), scope)) {
                throw StateError('Session changed');
              }
              return (items: result.items, hasNext: result.hasNext);
            }),
          );
        },
      );
      ref.onDispose(controller.dispose);
      return controller;
    });

final creditHistoryMonthProvider =
    NotifierProvider.autoDispose<CreditHistoryMonthController, HistoryMonth?>(
      CreditHistoryMonthController.new,
    );

class CreditHistoryMonthController extends Notifier<HistoryMonth?> {
  @override
  HistoryMonth? build() {
    ref.watch(authScopeProvider);
    return null;
  }

  void select(HistoryMonth? value) => state = value;
}
