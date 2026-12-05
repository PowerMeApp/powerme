import '../features/stations/application/navigation_controller.dart';
import '../features/stations/application/station_discovery_controller.dart';
import '../features/stations/domain/station_navigation.dart';
import '../features/stations/presentation/navigation_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../core/l10n/app_copy.dart';
import '../core/api/driver_api_values.dart';
import '../features/payments/presentation/top_up_detail_screen.dart';
import 'driver_tab_bar.dart';
import '../core/theme/powerme_theme.dart';
import '../features/profile/application/profile_controller.dart';
import '../features/profile/presentation/profile_screen.dart';
import '../features/profile/presentation/account_closure_screen.dart';
import '../features/reservations/presentation/reservation_screens.dart';
import '../features/reservations/domain/reservation.dart';
import '../features/profile/application/account_closure_controller.dart';
import '../features/profile/presentation/profile_edit_screen.dart';
import '../features/profile/presentation/vehicle_add_screen.dart';
import '../features/profile/presentation/api_vehicle_screens.dart';
import '../features/auth/application/auth_controller.dart';
import '../features/auth/presentation/auth_screen.dart';
import '../features/auth/presentation/onboarding_screen.dart';
import '../features/stations/presentation/api_discovery_screen.dart';
import '../features/stations/presentation/api_station_detail_screen.dart';
import '../features/stations/presentation/api_suggestions_screen.dart';
import '../features/charging/application/charge_session_controller.dart';
import '../features/charging/presentation/charge_session_screen.dart';
import '../features/charging/presentation/qr_connect_screen.dart';
import '../features/loyalty/presentation/loyalty_screen.dart';
import '../features/payments/presentation/charging_credit_screen.dart';
import '../features/history/presentation/owned_session_history_screen.dart';
import '../features/payments/presentation/credit_top_up_screen.dart';
import '../features/support/application/connector_fault_report_controller.dart';
import '../features/support/presentation/connector_fault_report_screen.dart';

final apiRouterProvider = Provider<bool>((ref) => false);

final previewRoutesProvider = Provider<List<RouteBase>>((ref) => const []);

final _apiVehiclePath = RegExp(
  r'^/vehicles/[1-9][0-9]{0,18}(/manage|/history)?$',
);

final routerProvider = Provider<GoRouter>((ref) {
  final apiMode = ref.watch(apiRouterProvider);
  final registrationEnabled = ref.watch(registrationOptionsProvider).enabled;
  final refresh = _RouterRefresh();
  ref.listen(authControllerProvider, (_, _) => refresh.changed());
  ref.listen(closureOutcomeProvider, (_, _) => refresh.changed());
  String? pendingStation;
  final router = GoRouter(
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final path = state.uri.path;
      if (apiMode) {
        if (auth.restoring) return path == '/loading' ? null : '/loading';
        if (auth.scope == null) {
          if (ref.read(closureOutcomeProvider) != null) {
            return path == '/account-closure-outcome'
                ? null
                : '/account-closure-outcome';
          }
          return path == '/login' ||
                  (path == '/register' && registrationEnabled)
              ? null
              : '/login';
        }
        if (path == '/profile/close') {
          return state.uri.toString() == path ? null : '/profile';
        }
        if (path == '/bookings/confirm') {
          final target = state.extra;
          return !state.uri.hasQuery &&
                  target is ReservationTarget &&
                  identical(target.scope, auth.scope) &&
                  target.locationConsent &&
                  target.vehicleId == ref.read(discoveryVehicleProvider) &&
                  identical(
                    target.origin,
                    ref.read(discoveryContextProvider).origin,
                  )
              ? null
              : '/discover';
        }
        if (path == '/bookings' || path.startsWith('/bookings/')) {
          return !state.uri.hasQuery &&
                  (path == '/bookings' ||
                      RegExp(r'^/bookings/[1-9][0-9]{0,9}$').hasMatch(path) &&
                          int.parse(path.split('/').last) <= 2147483647)
              ? null
              : '/profile';
        }
        if (path.startsWith('/credit/top-ups/')) {
          final id = path.substring('/credit/top-ups/'.length);
          return isDriverApiId(id) && state.uri.toString() == path
              ? null
              : '/credit';
        }
        if (path == '/charge-session' || path == '/history/session') {
          return state.uri.hasQuery ||
                  ref.read(confirmedChargeSessionProvider) == null
              ? '/scan'
              : null;
        }
        if (path == '/navigation') {
          final target = state.extra;
          return !state.uri.hasQuery &&
                  target is NavigationTarget &&
                  ref.read(navigationTargetAllowedProvider(target))
              ? null
              : '/discover';
        }
        if (path == '/connector-report') {
          final target = state.extra;
          return !state.uri.hasQuery &&
                  target is FaultReportTarget &&
                  target.session.scope == auth.scope
              ? null
              : '/discover';
        }
        return path == '/profile' ||
                path == '/profile/edit' ||
                path == '/credit' ||
                path == '/credit/top-up' ||
                path == '/loyalty' ||
                path == '/history' ||
                path == '/vehicles' ||
                path == '/vehicles/new' ||
                _apiVehiclePath.hasMatch(path) ||
                path == '/discover' ||
                path == '/scan' ||
                path == '/suggestions' ||
                RegExp(r'^/station/[1-9][0-9]{0,18}(/history)?$').hasMatch(path)
            ? null
            : '/discover';
      }
      if (auth.scope == null &&
          RegExp(r'^/station/[a-zA-Z0-9_-]{1,100}$').hasMatch(path)) {
        pendingStation = path;
      }
      if (auth.restoring) return path == '/loading' ? null : '/loading';
      if (auth.scope == null) {
        return path == '/login' || path == '/register' ? null : '/login';
      }
      if (path == '/login' || path == '/register' || path == '/loading') {
        final destination = pendingStation ?? '/';
        pendingStation = null;
        return destination;
      }
      return null;
    },
    routes: [
      GoRoute(
        path: '/loading',
        builder: (context, state) => const Scaffold(
          body: Center(
            child: CircularProgressIndicator(
              semanticsLabel: 'Đang mở tài khoản',
            ),
          ),
        ),
      ),
      GoRoute(path: '/login', builder: (context, state) => const AuthScreen()),
      GoRoute(
        path: '/register',
        builder: (context, state) => const OnboardingScreen(),
      ),
      if (apiMode) ...[
        GoRoute(
          path: '/bookings/confirm',
          builder: (context, state) => DriverPrivatePage(
            child: ReservationConfirmScreen(
              target: state.extra! as ReservationTarget,
            ),
          ),
        ),
        GoRoute(
          path: '/bookings',
          builder: (context, state) =>
              const DriverPrivatePage(child: ReservationsScreen()),
        ),
        GoRoute(
          path: '/bookings/:number',
          builder: (context, state) => DriverPrivatePage(
            child: ReservationDetailScreen(
              number: state.pathParameters['number']!,
            ),
          ),
        ),
        GoRoute(
          path: '/account-closure-outcome',
          builder: (context, state) => const AccountClosureOutcomeScreen(),
        ),
        GoRoute(
          path: '/profile/close',
          builder: (context, state) =>
              const DriverPrivatePage(child: AccountClosureScreen()),
        ),
        GoRoute(
          path: '/profile/edit',
          builder: (context, state) =>
              const DriverPrivatePage(child: ProfileEditScreen(apiMode: true)),
        ),
        GoRoute(
          path: '/navigation',
          builder: (context, state) => DriverPrivatePage(
            child: NavigationPage(target: state.extra! as NavigationTarget),
          ),
        ),
        ShellRoute(
          builder: (context, state, child) => DriverPrivatePage(
            child: DriverAppShell(
              path: state.uri.path,
              apiMode: true,
              child: child,
            ),
          ),
          routes: [
            GoRoute(
              path: '/profile',
              builder: (context, state) =>
                  const Scaffold(body: ProfileScreen(apiMode: true)),
            ),
            GoRoute(
              path: '/discover',
              builder: (context, state) => const ApiDiscoveryScreen(),
            ),
            GoRoute(
              path: '/scan',
              builder: (context, state) => QrConnectScreen(
                apiMode: true,
                reservation: state.extra is Reservation
                    ? state.extra! as Reservation
                    : null,
              ),
            ),
            GoRoute(
              path: '/suggestions',
              builder: (context, state) => const ApiSuggestionsScreen(),
            ),
            GoRoute(
              path: '/history',
              builder: (context, state) {
                final q = state.uri.queryParametersAll;
                final valid =
                    q.keys.every((k) => k == 'site_id' || k == 'vehicle_id') &&
                    q.values.every((v) => v.length == 1);
                return OwnedSessionHistoryScreen(
                  siteId: valid
                      ? state.uri.queryParameters['site_id']
                      : 'invalid',
                  vehicleId: state.uri.queryParameters['vehicle_id'],
                );
              },
            ),
            GoRoute(
              path: '/credit',
              builder: (context, state) => const ChargingCreditScreen(),
            ),
            GoRoute(
              path: '/charge-session',
              builder: (context, state) => const ChargeSessionScreen(),
            ),
          ],
        ),
        GoRoute(
          path: '/history/session',
          builder: (context, state) =>
              const DriverPrivatePage(child: ChargeSessionScreen()),
        ),
        GoRoute(
          path: '/connector-report',
          builder: (context, state) => DriverPrivatePage(
            child: ConnectorFaultReportScreen(
              target: state.extra! as FaultReportTarget,
            ),
          ),
        ),
        GoRoute(
          path: '/loyalty',
          builder: (context, state) =>
              const DriverPrivatePage(child: LoyaltyScreen()),
        ),
        GoRoute(
          path: '/credit/top-ups/:id',
          builder: (context, state) => DriverPrivatePage(
            child: TopUpDetailScreen(id: state.pathParameters['id']!),
          ),
        ),
        GoRoute(
          path: '/credit/top-up',
          builder: (context, state) =>
              const DriverPrivatePage(child: CreditTopUpScreen()),
        ),
        GoRoute(
          path: '/vehicles/new',
          builder: (context, state) =>
              const DriverPrivatePage(child: VehicleAddScreen()),
        ),
        GoRoute(
          path: '/vehicles',
          builder: (context, state) =>
              const DriverPrivatePage(child: VehicleGarageScreen()),
        ),
        GoRoute(
          path: '/vehicles/:id',
          builder: (context, state) => DriverPrivatePage(
            child: ApiVehicleDetailScreen(id: state.pathParameters['id']!),
          ),
          routes: [
            GoRoute(
              path: 'history',
              builder: (context, state) => DriverPrivatePage(
                child: OwnedSessionHistoryScreen(
                  vehicleId: state.pathParameters['id']!,
                ),
              ),
            ),
            GoRoute(
              path: 'manage',
              builder: (context, state) => DriverPrivatePage(
                child: ApiVehicleDetailScreen(
                  id: state.pathParameters['id']!,
                  manage: true,
                ),
              ),
            ),
          ],
        ),
        GoRoute(
          path: '/station/:id',
          builder: (context, state) => DriverPrivatePage(
            child: ApiStationDetailScreen(id: state.pathParameters['id']!),
          ),
          routes: [
            GoRoute(
              path: 'history',
              builder: (context, state) => DriverPrivatePage(
                child: OwnedSessionHistoryScreen(
                  siteId: state.pathParameters['id']!,
                ),
              ),
            ),
          ],
        ),
      ],
      if (!apiMode) ...ref.watch(previewRoutesProvider),
    ],
    errorBuilder: (context, state) => Scaffold(
      body: SafeArea(
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('Không tìm thấy trang'),
              TextButton(
                onPressed: () => context.go('/'),
                child: const Text('Về trang chính'),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  void refreshNavigation() {
    if (router.routeInformationProvider.value.uri.path == '/navigation') {
      refresh.changed();
    }
  }

  if (apiMode) {
    ref.listen(discoverySessionProvider, (_, _) => refreshNavigation());
    ref.listen(selectedDiscoveryStationProvider, (_, _) => refreshNavigation());
  }
  ref.onDispose(router.dispose);
  ref.onDispose(refresh.dispose);
  return router;
});

class _RouterRefresh extends ChangeNotifier {
  void changed() => notifyListeners();
}

class DriverPrivatePage extends ConsumerWidget {
  const DriverPrivatePage({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scope = ref.watch(authControllerProvider).scope;
    return scope == null
        ? const SizedBox.shrink()
        : KeyedSubtree(
            key: ValueKey('${scope.principalId}/${scope.generation}'),
            child: child,
          );
  }
}

class DriverAppShell extends ConsumerWidget {
  const DriverAppShell({
    super.key,
    required this.path,
    required this.child,
    this.apiMode = false,
  });
  final String path;
  final Widget child;
  final bool apiMode;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final copy = AppCopy(ref.watch(profileControllerProvider).profile.language);
    if (apiMode) {
      final hasSession = ref.watch(confirmedChargeSessionProvider) != null;
      final activeTab = switch (path) {
        '/history' => DriverTab.history,
        '/scan' || '/charge-session' => DriverTab.charging,
        '/credit' => DriverTab.credit,
        '/profile' => DriverTab.account,
        _ => DriverTab.discover,
      };
      return Scaffold(
        body: child,
        bottomNavigationBar: DriverTabBar(
          copy: copy,
          selected: activeTab,
          hasSession: hasSession,
          onSelect: (tab) {
            final destination = switch (tab) {
              DriverTab.discover => '/discover',
              DriverTab.history => '/history',
              DriverTab.charging => hasSession ? '/charge-session' : '/scan',
              DriverTab.credit => '/credit',
              DriverTab.account => '/profile',
            };
            if (path != destination) context.go(destination);
          },
        ),
      );
    }
    final selected = switch (path) {
      '/charging' || '/scan' => 1,
      '/profile' => 2,
      _ => 0,
    };
    const paths = ['/', '/scan', '/profile'];
    final destinations = [
      (
        key: 'nav-discovery',
        icon: Icons.explore_outlined,
        selected: Icons.explore,
        label: copy.home,
      ),
      (
        key: 'nav-charging',
        icon: Icons.qr_code_scanner_rounded,
        selected: Icons.qr_code_rounded,
        label: copy.scanQr,
      ),
      (
        key: 'nav-account',
        icon: Icons.person_outline_rounded,
        selected: Icons.person_rounded,
        label: copy.profile,
      ),
    ];
    void select(int index) {
      if (path != paths[index]) context.go(paths[index]);
    }

    final scaler = MediaQuery.textScalerOf(context);
    final labelSize = scaler.scale(12.5);
    final largeText = labelSize > 16;
    return Scaffold(
      body: child,
      bottomNavigationBar: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(
            top: BorderSide(
              color: Theme.of(
                context,
              ).colorScheme.outline.withValues(alpha: .3),
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.only(top: 1),
          child: NavigationBar(
            selectedIndex: selected,
            height: largeText ? 36 + labelSize * 3.7 : null,
            onDestinationSelected: select,
            destinations: [
              for (final (index, item) in destinations.indexed)
                if (largeText)
                  Semantics(
                    key: Key(item.key),
                    button: true,
                    selected: selected == index,
                    child: InkWell(
                      onTap: () => select(index),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(
                            selected == index ? item.selected : item.icon,
                            color: selected == index
                                ? PowerMeColors.teal
                                : PowerMeColors.muted,
                          ),
                          const SizedBox(height: 4),
                          Flexible(
                            child: Text(
                              item.label,
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.labelMedium
                                  ?.copyWith(
                                    color: selected == index
                                        ? PowerMeColors.teal
                                        : PowerMeColors.muted,
                                  ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  )
                else
                  NavigationDestination(
                    key: Key(item.key),
                    icon: Icon(item.icon),
                    selectedIcon: Icon(item.selected),
                    label: item.label,
                  ),
            ],
          ),
        ),
      ),
    );
  }
}
