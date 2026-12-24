import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/charging/data/session_telemetry_socket_io.dart';

void main() {
  test('native socket echoes and closes, redirects are rejected', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final sockets = <WebSocket>[];
    addTearDown(() async {
      for (final s in sockets) {
        await s.close();
      }
      await server.close(force: true);
    });
    var redirected = 0;
    server.listen((request) async {
      if (request.uri.path == '/redirect') {
        request.response.statusCode = 302;
        request.response.headers.set(
          'location',
          'http://127.0.0.1:${server.port}/destination',
        );
        await request.response.close();
        return;
      }
      if (request.uri.path == '/destination') {
        redirected++;
        request.response.statusCode = 400;
        await request.response.close();
        return;
      }
      final socket = await WebSocketTransformer.upgrade(request);
      sockets.add(socket);
      socket.listen(socket.add);
    });
    final socket = await connectTelemetry(
      Uri.parse('ws://127.0.0.1:${server.port}/echo'),
    );
    final message = socket.messages.first;
    socket.send('synthetic');
    expect(await message, 'synthetic');
    await socket.close();
    await expectLater(
      connectTelemetry(Uri.parse('ws://127.0.0.1:${server.port}/redirect')),
      throwsA(anything),
    );
    expect(redirected, 0);
  });
}
