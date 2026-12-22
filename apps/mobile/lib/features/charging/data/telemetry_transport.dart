abstract interface class TelemetrySocket {
  Stream<Object?> get messages;
  int? get closeCode;
  void send(String text);
  Future<void> close();
}

typedef TelemetryDial = Future<TelemetrySocket> Function(Uri uri);
