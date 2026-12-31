import 'package:dio/dio.dart';
import '../../../core/api/driver_api_session.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/charge_session.dart';
import '../domain/push_notifications.dart';

class ApiPushDeviceRepository implements PushDeviceRepository {
  const ApiPushDeviceRepository(this.session);
  final DriverApiSession session;
  @override
  ChargeSessionRead<void> put(AuthScope scope, String fid) =>
      _write(scope, fid);
  @override
  ChargeSessionRead<void> delete(AuthScope scope) => _write(scope, null);
  ChargeSessionRead<void> _write(AuthScope scope, String? fid) {
    final cancel = CancelToken();
    return (
      result: session.updatePushDevice(scope.principalId, fid, cancel),
      cancel: cancel.cancel,
    );
  }
}
