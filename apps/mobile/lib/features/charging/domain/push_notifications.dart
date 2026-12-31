import '../../auth/domain/auth_scope.dart';
import 'charge_session.dart';
import 'session_notice.dart';

typedef PushSettings = ({bool enabled, bool authorized});

abstract interface class PushMessaging {
  Future<bool> initialize();
  Stream<String> get registered;
  Stream<SessionNotice> get messages;
  Stream<SessionNotice> get opened;
  Future<SessionNotice?> initialMessage();
  Future<void> register();
  Future<PushSettings> settings();
  Future<void> setEnabled(bool value);
  Future<void> requestPermission(bool Function() current);
  Future<void> openSettings();
  void dispose();
}

abstract interface class PushDeviceRepository {
  ChargeSessionRead<void> put(AuthScope scope, String fid);
  ChargeSessionRead<void> delete(AuthScope scope);
}
