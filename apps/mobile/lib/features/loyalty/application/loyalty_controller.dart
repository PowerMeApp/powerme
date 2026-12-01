import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/loyalty.dart';

final loyaltyBalanceRepositoryProvider = Provider<LoyaltyBalanceRepository>(
  (ref) => throw StateError('Configure loyalty in ApiApp.'),
);
final loyaltyControllerProvider =
    NotifierProvider<LoyaltyController, LoyaltyView>(LoyaltyController.new);
typedef LoyaltyView = ({
  LoyaltyBalance? balance,
  bool loading,
  bool unavailable,
  LoyaltyTransactionPage? history,
  bool historyLoading,
  bool historyUnavailable,
  int requestedPage,
});

class LoyaltyController extends Notifier<LoyaltyView> {
  late AuthScope _scope;
  Object? _visibleRoute;
  LoyaltyRead? _request;
  LoyaltyRequest<LoyaltyTransactionPage>? _historyRequest;
  LoyaltyBalance? _balance;
  LoyaltyTransactionPage? _history;
  bool _unavailable = false;
  bool _historyUnavailable = false;
  int _page = 1;

  @override
  LoyaltyView build() {
    _scope = ref.watch(authScopeProvider);
    ref.watch(loyaltyBalanceRepositoryProvider);
    ref.onDispose(() {
      _stop();
      _visibleRoute = null;
      _balance = null;
      _history = null;
      _unavailable = _historyUnavailable = false;
      _page = 1;
    });
    return _view;
  }

  LoyaltyView get _view => (
    balance: _balance,
    loading: _request != null,
    unavailable: _unavailable,
    history: _history,
    historyLoading: _historyRequest != null,
    historyUnavailable: _historyUnavailable,
    requestedPage: _page,
  );
  bool _owned(AuthScope scope) =>
      ref.mounted &&
      scope != signedOutScope &&
      ref.read(authScopeProvider) == scope;

  void setVisible(Object route, bool visible) {
    if (!ref.mounted) return;
    if (visible && _visibleRoute != route && _scope != signedOutScope) {
      _visibleRoute = route;
      refresh();
    } else if (!visible && _visibleRoute == route) {
      _visibleRoute = null;
      _stop();
      _balance = null;
      _history = null;
      _unavailable = _historyUnavailable = false;
      _page = 1;
      state = _view;
    }
  }

  void refresh() {
    if (!_canRead) return;
    _historyRequest?.cancel();
    _historyRequest = null;
    _history = null;
    _page = 1;
    refreshSummary();
    unawaited(_loadHistory());
  }

  bool get _canRead => ref.mounted && _visibleRoute != null && _owned(_scope);
  void refreshSummary() {
    if (!_canRead) return;
    _request?.cancel();
    _request = null;
    _balance = null;
    _unavailable = false;
    unawaited(_load());
  }

  void retryHistory() {
    if (!_canRead || _historyRequest != null) return;
    unawaited(_loadHistory());
  }

  void loadMoreHistory() {
    if (!_canRead ||
        _historyRequest != null ||
        _historyUnavailable ||
        _history?.hasNext != true ||
        _history!.page >= 100000) {
      return;
    }
    _page = _history!.page + 1;
    unawaited(_loadHistory());
  }

  Future<void> _load() async {
    final scope = _scope;
    final request = ref.read(loyaltyBalanceRepositoryProvider).read(scope);
    _request = request;
    state = _view;
    try {
      final balance = await request.result;
      if (_owned(scope) && _request == request) {
        if (balance.scope != scope) throw StateError('Driver session changed.');
        _balance = balance;
      }
    } catch (_) {
      if (_owned(scope) && _request == request) _unavailable = true;
    } finally {
      if (_owned(scope) && _request == request) {
        _request = null;
        state = _view;
      }
    }
  }

  Future<void> _loadHistory() async {
    final scope = _scope;
    final page = _page;
    _historyUnavailable = false;
    final request = ref
        .read(loyaltyBalanceRepositoryProvider)
        .transactions(scope, page);
    _historyRequest = request;
    state = _view;
    try {
      final result = await request.result;
      if (_owned(scope) && _historyRequest == request) {
        if (result.page != page) throw StateError('Unexpected history page.');
        final ids = <String>{};
        final rows = [if (page > 1) ...?_history?.items, ...result.items];
        _history = LoyaltyTransactionPage(
          items: List.unmodifiable(rows.where((row) => ids.add(row.id))),
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
        );
      }
    } catch (_) {
      if (_owned(scope) && _historyRequest == request) {
        _historyUnavailable = true;
      }
    } finally {
      if (_owned(scope) && _historyRequest == request) {
        _historyRequest = null;
        state = _view;
      }
    }
  }

  void _stop() {
    _request?.cancel();
    _request = null;
    _historyRequest?.cancel();
    _historyRequest = null;
  }
}
