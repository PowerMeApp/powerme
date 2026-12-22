import 'telemetry_transport.dart';

const telemetrySupported = false;
Future<TelemetrySocket> connectTelemetry(Uri uri) =>
    Future.error(UnsupportedError('Telemetry uses REST on this platform'));
