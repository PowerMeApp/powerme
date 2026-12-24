import 'dart:async';
import 'dart:io';
import 'telemetry_transport.dart';

final telemetrySupported = Platform.isAndroid || Platform.isIOS;
Future<TelemetrySocket> connectTelemetry(Uri uri) async {
  final client = _NoRedirectClient();
  var expired = false;
  try {
    final socket = await WebSocket.connect(uri.toString(), customClient: client)
        .then((socket) {
          if (expired) {
            unawaited(socket.close());
          }
          return socket;
        })
        .timeout(const Duration(seconds: 10));
    socket.pingInterval = const Duration(seconds: 30);
    return _Socket(socket, client);
  } catch (_) {
    expired = true;
    client.close(force: true);
    rethrow;
  }
}

class _Socket implements TelemetrySocket {
  _Socket(this.socket, this.client);
  final WebSocket socket;
  final HttpClient client;
  @override
  Stream<Object?> get messages => socket;
  @override
  int? get closeCode => socket.closeCode;
  @override
  void send(String text) => socket.add(text);
  @override
  Future<void> close() async {
    try {
      await socket.close().timeout(const Duration(seconds: 2));
    } catch (_) {
      /* Closing remains bounded when the peer disappears. */
    } finally {
      client.close(force: true);
    }
  }
}

class _NoRedirectClient implements HttpClient {
  final HttpClient _client = HttpClient()
    ..connectionTimeout = const Duration(seconds: 10);
  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async {
    final request = await _client.openUrl(method, url);
    request.followRedirects = false;
    return request;
  }

  @override
  void close({bool force = false}) => _client.close(force: force);
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
