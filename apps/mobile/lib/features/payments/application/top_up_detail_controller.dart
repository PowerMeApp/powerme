import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../auth/application/auth_controller.dart';
import '../domain/credit_top_up.dart';
import '../domain/top_up_detail.dart';

final topUpDetailRepositoryProvider = Provider<TopUpDetailRepository>(
  (ref) => throw StateError('Configure top-up detail in ApiApp.'),
);
final invoicePdfOpenerProvider = Provider<Future<bool> Function(InvoiceLink)>(
  (ref) => throw StateError('Configure invoice PDF in ApiApp.'),
);
typedef TopUpDetailOwner = ({TopUpDetailTarget target, Object owner});

final topUpDetailControllerProvider = Provider.autoDispose
    .family<TopUpDetailController, TopUpDetailOwner>((ref, owner) {
      final target = owner.target;
      ref.watch(authScopeProvider);
      final controller = TopUpDetailController(
        repository: ref.watch(topUpDetailRepositoryProvider),
        target: target,
        openPdf: ref.watch(invoicePdfOpenerProvider),
        isOwned: () =>
            ref.mounted &&
            target.scope != signedOutScope &&
            ref.read(authScopeProvider) == target.scope,
      );
      ref.onDispose(controller.dispose);
      return controller;
    });

class TopUpDetailController extends ChangeNotifier {
  TopUpDetailController({
    required this.repository,
    required this.target,
    required this.openPdf,
    required this.isOwned,
  });
  final TopUpDetailRepository repository;
  final TopUpDetailTarget target;
  final Future<bool> Function(InvoiceLink) openPdf;
  final bool Function() isOwned;
  bool Function()? sourceVisible;
  TopUpDetail? detail;
  TopUpDetailIssue? issue;
  InvoiceOpenIssue? invoiceIssue;
  bool loading = false;
  bool opening = false;
  Object? _attempt;
  bool _launching = false;
  bool _visible = false;
  bool _disposed = false;
  int _generation = 0;
  TopUpRead<TopUpDetail>? _read;
  TopUpRead<InvoiceLink>? _link;

  bool get _allowed =>
      !_disposed && _visible && isOwned() && (sourceVisible?.call() ?? true);
  bool _current(int generation) => _allowed && generation == _generation;

  void setVisible(bool visible, {bool notify = true}) {
    if (_disposed || visible == _visible) return;
    _visible = visible;
    _invalidate();
    if (visible) {
      refresh();
    } else if (notify) {
      notifyListeners();
    }
  }

  void _invalidate() {
    _generation++;
    if (!_launching) {
      _attempt = null;
      opening = false;
    }
    _read?.cancel();
    _read = null;
    _link?.cancel();
    _link = null;
    loading = false;
  }

  Future<void> refresh() async {
    if (!_allowed || loading || opening) return;
    final generation = ++_generation;
    loading = true;
    issue = null;
    invoiceIssue = null;
    notifyListeners();
    try {
      final request = repository.read(target.scope, target.id);
      _read = request;
      final result = await request.result;
      if (!_current(generation)) return;
      if (result.order.id != target.id) {
        throw const TopUpDetailException(TopUpDetailIssue.invalidData);
      }
      detail = result;
    } catch (error) {
      if (_current(generation)) {
        issue = error is TopUpDetailException
            ? error.issue
            : TopUpDetailIssue.unavailable;
        detail = null;
      }
    } finally {
      if (_current(generation)) {
        _read = null;
        loading = false;
        notifyListeners();
      }
    }
  }

  Future<void> openInvoice() async {
    if (!_allowed || loading || opening || detail?.invoice.canOpen != true) {
      return;
    }
    final generation = _generation;
    final attempt = Object();
    _attempt = attempt;
    opening = true;
    invoiceIssue = null;
    notifyListeners();
    try {
      final request = repository.invoiceLink(target.scope, target.id);
      _link = request;
      final link = await request.result;
      if (!_current(generation)) return;
      _launching = true;
      // Keep the signed URL only in this explicit click's stack frame.
      final opened = await openPdf(link);
      if (_current(generation) && !opened) {
        invoiceIssue = InvoiceOpenIssue.launchFailed;
      }
    } catch (error) {
      if (_current(generation)) {
        invoiceIssue = error is InvoiceOpenException
            ? error.issue
            : InvoiceOpenIssue.retry;
      }
    } finally {
      if (!_disposed && identical(_attempt, attempt)) {
        _attempt = null;
        _launching = false;
        _link = null;
        opening = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _visible = false;
    sourceVisible = null;
    _invalidate();
    super.dispose();
  }
}
