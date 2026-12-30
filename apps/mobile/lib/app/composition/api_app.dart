import '../../features/charging/application/push_notifications_controller.dart';
import '../../features/charging/data/firebase_push_messaging.dart';
import '../../features/charging/data/api_push_device_repository.dart';
import '../../features/charging/domain/push_notifications.dart';
import '../../features/charging/domain/session_notice.dart';
import '../../features/charging/domain/completion_alerts.dart';
import '../../features/charging/data/local_completion_alerts.dart';
import '../../features/charging/application/session_completion_controller.dart';
import '../../features/charging/domain/session_telemetry.dart';
import '../../features/charging/application/session_telemetry_controller.dart';
import '../../features/charging/data/api_session_telemetry_repository.dart';
import '../../features/charging/data/session_telemetry_socket.dart';
import 'package:flutter/foundation.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_config.dart';
import '../../core/api/driver_api_session.dart';
import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/data/api_auth_repository.dart';
import '../../features/charging/application/charge_session_controller.dart';
import '../../features/charging/application/charge_start_controller.dart';
import '../../features/charging/application/owned_sessions_controller.dart';
import '../../features/charging/data/api_owned_session_repository.dart';
import '../../features/charging/data/api_charge_session_repository.dart';
import '../../features/charging/data/api_charge_start_repository.dart';
import '../../features/loyalty/application/loyalty_controller.dart';
import '../../features/loyalty/data/api_loyalty_repository.dart';
import '../../features/payments/application/charging_credit_controller.dart';
import '../../features/payments/application/credit_top_up_controller.dart';
import '../../features/payments/data/api_charging_credit_repository.dart';
import '../../features/payments/data/api_credit_top_up_repository.dart';
import '../../features/payments/data/vnpay_checkout_launcher.dart';
import '../../features/payments/application/top_up_detail_controller.dart';
import '../../features/payments/data/api_top_up_detail_repository.dart';
import '../../features/payments/data/invoice_pdf_launcher.dart';
import '../../features/profile/application/profile_controller.dart';
import '../../features/profile/data/api_profile_repository.dart';
import '../../features/profile/application/account_closure_controller.dart';
import '../../features/profile/data/api_account_closure_repository.dart';
import '../../features/reservations/application/reservation_controller.dart';
import '../../features/reservations/data/api_reservation_repository.dart';
import '../../features/stations/application/connector_lookup_controller.dart';
import '../../features/stations/application/map_location_controller.dart';
import '../../features/stations/application/station_discovery_controller.dart';
import '../../features/stations/application/stations_controller.dart';
import '../../features/stations/data/api_connector_lookup_repository.dart';
import '../../features/stations/data/api_station_repository.dart';
import '../../features/stations/data/device_location_repository.dart';
import '../../features/stations/domain/map_location.dart';
import '../../features/support/application/connector_fault_report_controller.dart';
import '../../features/support/data/api_connector_fault_report_repository.dart';
import '../powerme_app.dart';
import '../router.dart';
import 'vietmap_config.dart';
import '../../features/stations/application/navigation_controller.dart';
import '../../features/stations/data/api_navigation_repository.dart';
import '../../features/stations/presentation/navigation_page.dart';
import '../../features/stations/presentation/native_navigation_surface.dart';

final _apiSessionProvider = Provider<DriverApiSession>(
  (ref) => throw StateError('Configure the Driver API session in ApiApp.'),
);

class ApiApp extends StatelessWidget {
  const ApiApp({
    super.key,
    required this.config,
    this.httpAdapter,
    this.completionAlerts,
    this.pushMessaging,
    this.noticeLedger,
    this.telemetryRepository,
    this.vietmapConfig,
    this.locationRepository,
  });

  final ApiConfig config;
  final HttpClientAdapter? httpAdapter;
  final CompletionAlerts? completionAlerts;
  final PushMessaging? pushMessaging;
  final SessionNoticeLedger? noticeLedger;
  final SessionTelemetryRepository? telemetryRepository;
  final VietmapConfig? vietmapConfig;
  final MapLocationRepository? locationRepository;

  @override
  Widget build(BuildContext context) => ProviderScope(
    overrides: [
      apiRouterProvider.overrideWithValue(true),
      pushMessagingProvider.overrideWith(
        (ref) => pushMessaging ?? nativePushMessaging(),
      ),
      sessionNoticeLedgerProvider.overrideWith(
        (ref) =>
            noticeLedger ??
            NativeSessionNoticeLedger(
              memory: ref.watch(sessionNoticeMemoryProvider),
            ),
      ),
      pushDeviceRepositoryProvider.overrideWith(
        (ref) => ApiPushDeviceRepository(ref.watch(_apiSessionProvider)),
      ),
      completionAlertsProvider.overrideWith(
        (ref) =>
            completionAlerts ??
            nativeCompletionAlerts(
              memory: ref.watch(sessionNoticeMemoryProvider),
              onPermissionChanged: () =>
                  ref.read(pushNotificationsProvider)?.refreshRegistration(),
            ),
      ),
      registrationOptionsProvider.overrideWithValue((
        enabled: config.consentVersion != null,
        needsVehicle: false,
      )),
      _apiSessionProvider.overrideWith((ref) {
        final session = DriverApiSession(config, adapter: httpAdapter);
        ref.onDispose(session.dispose);
        return session;
      }),
      authRepositoryProvider.overrideWith(
        (ref) => ApiAuthRepository(
          ref.watch(_apiSessionProvider),
          consentVersion: config.consentVersion,
        ),
      ),
      profileRepositoryProvider.overrideWith(
        (ref) => ApiProfileRepository(ref.watch(_apiSessionProvider)),
      ),
      accountClosureRepositoryProvider.overrideWith(
        (ref) => ApiAccountClosureRepository(ref.watch(_apiSessionProvider)),
      ),
      reservationRepositoryProvider.overrideWith(
        (ref) => ApiReservationRepository(ref.watch(_apiSessionProvider)),
      ),
      chargingCreditRepositoryProvider.overrideWith(
        (ref) => ApiChargingCreditRepository(ref.watch(_apiSessionProvider)),
      ),
      creditTopUpRepositoryProvider.overrideWith(
        (ref) => ApiCreditTopUpRepository(ref.watch(_apiSessionProvider)),
      ),
      topUpDetailRepositoryProvider.overrideWith(
        (ref) => ApiTopUpDetailRepository(
          ref.watch(_apiSessionProvider),
          InvoiceLinkPolicy(config, allowTunnelHttp: kDebugMode),
        ),
      ),
      invoicePdfOpenerProvider.overrideWithValue(
        (link) => openInvoicePdf(
          link,
          InvoiceLinkPolicy(config, allowTunnelHttp: kDebugMode),
        ),
      ),
      loyaltyBalanceRepositoryProvider.overrideWith(
        (ref) => ApiLoyaltyRepository(ref.watch(_apiSessionProvider)),
      ),
      openVnpayCheckoutProvider.overrideWithValue(openVnpayCheckout),
      connectorFaultReportRepositoryProvider.overrideWith(
        (ref) =>
            ApiConnectorFaultReportRepository(ref.watch(_apiSessionProvider)),
      ),
      chargeStartRepositoryProvider.overrideWith(
        (ref) => ApiChargeStartRepository(ref.watch(_apiSessionProvider)),
      ),
      ownedSessionRepositoryProvider.overrideWith(
        (ref) => ApiOwnedSessionRepository(ref.watch(_apiSessionProvider)),
      ),
      sessionTelemetryRepositoryProvider.overrideWith(
        (ref) =>
            telemetryRepository ??
            (telemetrySupported
                ? ApiSessionTelemetryRepository(ref.watch(_apiSessionProvider))
                : null),
      ),
      chargeSessionRepositoryProvider.overrideWith(
        (ref) => ApiChargeSessionRepository(ref.watch(_apiSessionProvider)),
      ),
      connectorLookupRepositoryProvider.overrideWith((ref) {
        ref.watch(discoverySessionProvider);
        final repository = ApiConnectorLookupRepository(
          ref.watch(_apiSessionProvider),
        );
        ref.onDispose(repository.dispose);
        return repository;
      }),
      stationRepositoryProvider.overrideWith((ref) {
        ref.watch(authScopeProvider);
        final repository = ApiStationRepository(
          ref.watch(_apiSessionProvider),
          ref.watch(discoveryVehicleProvider),
        );
        ref.onDispose(repository.dispose);
        return repository;
      }),
      navigationRepositoryProvider.overrideWith(
        (ref) => ApiNavigationRepository(
          ref.watch(_apiSessionProvider),
          config.baseUrl,
        ),
      ),
      navigationAvailableProvider.overrideWithValue(
        !kIsWeb &&
            defaultTargetPlatform == TargetPlatform.android &&
            vietmapConfig?.configured == true,
      ),
      navigationSurfaceBuilderProvider.overrideWithValue(
        (controller, {required styleUrl, required language}) =>
            NativeNavigationSurface(
              key: ValueKey(controller.surfaceLease!.id),
              controller: controller,
              styleUrl: styleUrl,
              language: language,
            ),
      ),
      vietmapConfigProvider.overrideWithValue(vietmapConfig),
      mapLocationRepositoryProvider.overrideWith(
        (ref) => locationRepository ?? DeviceLocationRepository(),
      ),
    ],
    child: const PowerMeApp(),
  );
}
