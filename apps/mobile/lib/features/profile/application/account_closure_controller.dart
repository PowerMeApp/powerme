import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/account_closure.dart';
import '../domain/driver_profile.dart';

final accountClosureRepositoryProvider = Provider<AccountClosureRepository>(
  (ref) =>
      throw StateError('Select the account closure adapter in composition.'),
);
final accountClosureProvider =
    NotifierProvider<AccountClosureController, ClosureState>(
      AccountClosureController.new,
    );
final closureOutcomeProvider =
    NotifierProvider<ClosureOutcomeController, ClosureOutcome?>(
      ClosureOutcomeController.new,
    );

class ClosureOutcome {
  const ClosureOutcome(this.result, this.language);
  final ClosureResult? result;
  final AppLanguage language;
}

class ClosureOutcomeController extends Notifier<ClosureOutcome?> {
  @override
  ClosureOutcome? build() {
    ref.listen(authScopeProvider, (_, next) {
      if (next != signedOutScope) state = null;
    });
    return null;
  }

  void show(ClosureResult? result, AppLanguage language) =>
      state = ClosureOutcome(result, language);
  void clear() => state = null;
}

enum ClosureIssue { previewFailed, blocked, unknown }

class ClosureState {
  const ClosureState({
    this.preview,
    this.loading = false,
    this.busy = false,
    this.waive = false,
    this.consent = false,
    this.issue,
    this.blockers = const [],
  });
  final ClosurePreview? preview;
  final bool loading;
  final bool busy;
  final bool waive;
  final bool consent;
  final ClosureIssue? issue;
  final List<ClosureBlocker> blockers;
  bool get canConfirm =>
      !loading &&
      !busy &&
      issue == null &&
      preview?.canClose == true &&
      (!waive || preview!.balanceVnd == 0 || consent);
}

class AccountClosureController extends Notifier<ClosureState> {
  int _generation = 0;
  void Function()? _cancel;
  late AuthScope _scope;

  @override
  ClosureState build() {
    _scope = ref.watch(authScopeProvider);
    ++_generation;
    ref.onDispose(() {
      ++_generation;
      _cancel?.call();
    });
    return const ClosureState();
  }

  bool _current(int generation, AuthScope scope) =>
      ref.mounted &&
      generation == _generation &&
      identical(ref.read(authScopeProvider), scope);

  Future<void> refresh() async {
    if (state.busy || state.loading || _scope == signedOutScope) return;
    _cancel?.call();
    final scope = _scope;
    final generation = ++_generation;
    state = const ClosureState(loading: true);
    final read = ref.read(accountClosureRepositoryProvider).preview(scope);
    _cancel = read.cancel;
    try {
      final preview = await read.result;
      if (_current(generation, scope)) {
        ref.read(closureOutcomeProvider.notifier).clear();
        state = ClosureState(preview: preview);
      }
    } catch (_) {
      if (_current(generation, scope)) {
        state = const ClosureState(issue: ClosureIssue.previewFailed);
      }
    } finally {
      if (_current(generation, scope)) _cancel = null;
    }
  }

  void chooseWaive(bool value) {
    if (state.busy || state.loading || state.issue != null) return;
    state = ClosureState(preview: state.preview, waive: value);
  }

  void consent(bool value) {
    if (state.busy || state.loading || state.issue != null) return;
    state = ClosureState(
      preview: state.preview,
      waive: state.waive,
      consent: value,
    );
  }

  void leave(AuthScope scope) {
    if (!ref.mounted || !identical(_scope, scope) || !state.loading) return;
    ++_generation;
    _cancel?.call();
    _cancel = null;
    state = const ClosureState();
  }

  Future<void> close(
    ClosurePreview confirmedPreview,
    AppLanguage language,
  ) async {
    if (!state.canConfirm || !identical(state.preview, confirmedPreview)) {
      return;
    }
    final scope = _scope;
    final generation = ++_generation;
    final preview = state.preview!;
    final waive = state.waive;
    state = ClosureState(preview: preview, waive: waive, busy: true);
    final outcome = ref.read(closureOutcomeProvider.notifier);
    // Preserve an honest message if auth ends before this response arrives.
    outcome.show(null, language);
    final read = ref
        .read(accountClosureRepositoryProvider)
        .close(scope, waiveBalance: waive);
    _cancel = read.cancel;
    try {
      final result = await read.result;
      if (!_current(generation, scope)) return;
      outcome.show(result, language);
      ref.read(authControllerProvider.notifier).signOut();
    } on ClosureBlocked catch (error) {
      if (!_current(generation, scope)) return;
      outcome.clear();
      state = ClosureState(
        preview: preview,
        issue: ClosureIssue.blocked,
        blockers: error.blockers,
      );
    } catch (_) {
      if (!_current(generation, scope)) return;
      state = ClosureState(preview: preview, issue: ClosureIssue.unknown);
    } finally {
      if (_current(generation, scope)) _cancel = null;
    }
  }
}
