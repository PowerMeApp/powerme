import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import '../../auth/domain/auth_scope.dart';
import 'discovery_sharing_storage_native.dart'
    if (dart.library.js_interop) 'discovery_sharing_storage_web.dart'
    as storage;

final discoverySharingChoicesProvider =
    NotifierProvider<DiscoverySharingChoices, Set<String>>(
      DiscoverySharingChoices.new,
    );

final discoveryStoredSharingConsentProvider =
    FutureProvider.family<bool, String>(
      (ref, principal) => principal.isEmpty
          ? Future.value(false)
          : storage.read(_key(principal)),
    );

final discoverySharingConsentProvider = Provider<AsyncValue<bool>>((ref) {
  final principal = ref.watch(authScopeProvider).principalId;
  if (principal.isEmpty) return const AsyncData(false);
  if (ref.watch(discoverySharingChoicesProvider).contains(principal)) {
    return const AsyncData(true);
  }
  return ref.watch(discoveryStoredSharingConsentProvider(principal));
});

String _key(String principal) =>
    'discovery_sharing_v1/${Uri.encodeComponent(principal)}';

class DiscoverySharingChoices extends Notifier<Set<String>> {
  @override
  Set<String> build() => const {};

  Future<void> accept(AuthScope scope) async {
    if (scope.principalId.isEmpty ||
        !identical(scope, ref.read(authScopeProvider))) {
      return;
    }
    // Remember only the versioned disclosure decision, never GPS or OS permission.
    state = Set.unmodifiable({...state, scope.principalId});
    await storage.accept(_key(scope.principalId));
  }
}
