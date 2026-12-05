import 'dart:async';
import '../domain/station_tariff.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/driver_api_exception.dart';
import '../domain/connector_lookup.dart';
import 'station_discovery_controller.dart';
import '../../reservations/application/reservation_controller.dart';

final connectorLookupRepositoryProvider =
    Provider.autoDispose<ConnectorLookupRepository>(
      (ref) => throw StateError('Configure connector lookup in ApiApp.'),
    );

enum ConnectorLookupFailure { invalidCode, notFound, unavailable }

class ConnectorLookupState {
  const ConnectorLookupState({this.busy = false, this.connector, this.failure});

  final bool busy;
  final ResolvedConnector? connector;
  final ConnectorLookupFailure? failure;
}

final connectorLookupProvider =
    NotifierProvider.autoDispose<
      ConnectorLookupController,
      ConnectorLookupState
    >(ConnectorLookupController.new);

class ConnectorLookupController extends Notifier<ConnectorLookupState> {
  @override
  ConnectorLookupState build() {
    ref.watch(discoverySessionProvider);
    ref.watch(connectorLookupRepositoryProvider);
    ref.onDispose(_cancel);
    return const ConnectorLookupState();
  }

  Completer<void>? _cancellation;
  void _cancel() {
    _cancellation?.complete();
    _cancellation = null;
  }

  void clear() {
    _cancel();
    state = const ConnectorLookupState();
  }

  Future<void> refresh() async {
    final connector = state.connector;
    if (connector == null || state.busy) return;
    await _resolve((
      displayCode: connector.displayCode,
      number: connector.number,
    ), retain: true);
  }

  void markReportedIssue(String id) {
    final connector = state.connector;
    if (connector == null || connector.id != id || connector.reportedIssue) {
      return;
    }
    state = ConnectorLookupState(
      connector: (
        id: connector.id,
        displayCode: connector.displayCode,
        number: connector.number,
        stationName: connector.stationName,
        status: connector.status,
        reportedIssue: true,
        canRequestStart: connector.canRequestStart,
        suspended: connector.suspended,
        tariff: connector.tariff,
        chargerModel: connector.chargerModel,
        vehicleFit: connector.vehicleFit,
      ),
    );
  }

  Future<void> resolve(String raw) async {
    final session = ref.read(discoverySessionProvider);
    if (state.busy || session.vehicleId.isEmpty) return;
    final code = parseConnectorReference(raw);
    final booking = ref.read(reservationQrGuardProvider);
    if (booking != null &&
        (booking.vehicleId != session.vehicleId ||
            code?.displayCode != booking.displayCode ||
            code?.number != booking.connectorNo)) {
      state = const ConnectorLookupState(
        failure: ConnectorLookupFailure.invalidCode,
      );
      return;
    }
    if (code == null) {
      state = const ConnectorLookupState(
        failure: ConnectorLookupFailure.invalidCode,
      );
      return;
    }

    await _resolve(code);
  }

  Future<void> _resolve(ConnectorReference code, {bool retain = false}) async {
    final session = ref.read(discoverySessionProvider);
    _cancel();
    final cancellation = Completer<void>();
    _cancellation = cancellation;
    final previous = retain ? state.connector : null;
    final pending = ConnectorLookupState(busy: true, connector: previous);
    state = pending;
    bool current() =>
        ref.mounted &&
        session == ref.read(discoverySessionProvider) &&
        identical(state, pending);
    try {
      final connector = await ref
          .read(connectorLookupRepositoryProvider)
          .resolve(session.vehicleId, code, cancelled: cancellation.future);
      if (current()) state = ConnectorLookupState(connector: connector);
    } catch (error) {
      if (!current()) return;
      state = ConnectorLookupState(
        connector: previous,
        failure: error is DriverApiException && error.status == 404
            ? ConnectorLookupFailure.notFound
            : ConnectorLookupFailure.unavailable,
      );
    } finally {
      if (identical(_cancellation, cancellation)) _cancellation = null;
    }
  }
}

// Reopening details reads one connector, never repeats provider-backed search.
final stationTariffProvider = FutureProvider.autoDispose
    .family<StationTariff?, String>((ref, id) async {
      final session = ref.watch(discoverySessionProvider);
      final station = ref.watch(selectedDiscoveryStationProvider);
      if (station == null || station.id != id || session.vehicleId.isEmpty) {
        return null;
      }
      final connector = station.connectors
          .where((c) => c.displayCode != null)
          .firstOrNull;
      if (connector == null) return station.tariff;
      final cancelled = Completer<void>();
      ref.onDispose(() => cancelled.complete());
      final result = await ref.watch(connectorLookupRepositoryProvider).resolve(
        session.vehicleId,
        (displayCode: connector.displayCode!, number: connector.number),
        cancelled: cancelled.future,
      );
      if (result.id != connector.id) {
        throw StateError('Connector selection changed.');
      }
      return result.tariff;
    }, retry: (_, _) => null);
