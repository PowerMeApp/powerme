import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/auth_repository.dart';
import '../domain/auth_scope.dart';

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => throw StateError('Select an auth adapter in composition.'),
);
final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);
final registrationOptionsProvider =
    Provider<({bool enabled, bool needsVehicle})>(
      (ref) => (enabled: true, needsVehicle: true),
    );
const signedOutScope = AuthScope(principalId: '', generation: -1);
final authScopeProvider = Provider<AuthScope>(
  (ref) => ref.watch(authControllerProvider).scope ?? signedOutScope,
);

class AuthState {
  const AuthState({
    this.restoring = false,
    this.busy = false,
    this.scope,
    this.failure,
  });
  final bool restoring;
  final bool busy;
  final AuthScope? scope;
  final AuthFailure? failure;
}

class AuthController extends Notifier<AuthState> {
  int _generation = 0;
  @override
  AuthState build() {
    final repository = ref.watch(authRepositoryProvider);
    if (repository case AuthSessionEvents events) {
      final subscription = events.sessionEnded.listen((failure) {
        if (!ref.mounted || state.scope == null) return;
        ++_generation;
        state = AuthState(failure: failure);
      });
      ref.onDispose(() => unawaited(subscription.cancel()));
    }
    final generation = ++_generation;
    Future.microtask(() => _restore(generation));
    return const AuthState(restoring: true);
  }

  Future<void> _restore(int generation) async {
    if (!ref.mounted || generation != _generation) return;
    try {
      final principal = await ref.read(authRepositoryProvider).restore();
      if (!ref.mounted || generation != _generation) return;
      state = AuthState(
        scope: principal == null
            ? null
            : AuthScope(principalId: principal, generation: generation),
      );
    } catch (_) {
      if (ref.mounted && generation == _generation) {
        state = const AuthState(failure: AuthFailure.expired);
      }
    }
  }

  Future<void> signIn(String identifier, String password) => _authenticate(
    () => ref
        .read(authRepositoryProvider)
        .signIn(
          identifier.contains('@') ? identifier.trim() : identifier,
          password,
        ),
  );
  Future<void> register(Registration registration) => _authenticate(
    () => ref.read(authRepositoryProvider).register(registration),
  );
  Future<void> _authenticate(Future<String> Function() action) async {
    if (state.busy || state.restoring || state.scope != null) return;
    final generation = ++_generation;
    state = const AuthState(busy: true);
    try {
      final principal = await action();
      if (!ref.mounted || generation != _generation) return;
      state = AuthState(
        scope: AuthScope(principalId: principal, generation: generation),
      );
    } catch (error) {
      if (ref.mounted && generation == _generation) {
        state = AuthState(
          failure: error is AuthException
              ? error.failure
              : AuthFailure.unavailable,
        );
      }
    }
  }

  void clearFailure() {
    if (!state.busy && !state.restoring && state.scope == null) {
      state = const AuthState();
    }
  }

  Future<bool> logout(AuthScope scope, {bool allDevices = false}) async {
    if (!identical(state.scope, scope) || state.busy) return false;
    final repository = ref.read(authRepositoryProvider);
    state = AuthState(scope: scope, busy: true);
    try {
      if (repository case UserLogoutRepository logoutRepository) {
        if (allDevices) {
          await logoutRepository.logoutAll();
        } else {
          await logoutRepository.logout();
        }
      } else if (allDevices) {
        throw const AuthException(AuthFailure.logoutAllFailed);
      }
      if (!ref.mounted || !identical(state.scope, scope)) return false;
      signOut();
      return true;
    } catch (_) {
      if (ref.mounted && identical(state.scope, scope)) {
        if (allDevices) {
          state = AuthState(scope: scope, failure: AuthFailure.logoutAllFailed);
        } else {
          signOut();
        }
      }
      return false;
    }
  }

  void signOut() {
    ++_generation;
    ref.read(authRepositoryProvider).signOut();
    state = const AuthState();
  }
}
