import 'package:dio/dio.dart';
import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../../../core/api/driver_api_values.dart';
import '../../auth/domain/auth_scope.dart';
import '../domain/account_closure.dart';

class ApiAccountClosureRepository implements AccountClosureRepository {
  ApiAccountClosureRepository(this._session);
  final DriverApiSession _session;

  @override
  ClosureRead<ClosurePreview> preview(AuthScope scope) {
    final cancel = CancelToken();
    return ClosureRead(_preview(scope, cancel), cancel.cancel);
  }

  Future<ClosurePreview> _preview(AuthScope scope, CancelToken cancel) async {
    try {
      final json = await _session.readClosurePreview(scope.principalId, cancel);
      final raw = json['blockers'];
      if (raw is! List) throw const FormatException();
      final blockers = raw
          .map((item) {
            if (item is! Map ||
                item['code'] is! String ||
                (item['code'] as String).isEmpty) {
              throw const FormatException();
            }
            return ClosureBlocker(item['code'] as String);
          })
          .toList(growable: false);
      return ClosurePreview(
        balanceVnd: _integer(json, 'balance_vnd', signed: true),
        refundableVnd: _integer(json, 'refundable_vnd'),
        nonRefundableVnd: _integer(json, 'non_refundable_vnd'),
        waivedVnd: _integer(json, 'waived_vnd'),
        pointsForfeited: _integer(json, 'points_forfeited'),
        blockers: List.unmodifiable(blockers),
      );
    } catch (_) {
      throw const ClosureException();
    }
  }

  @override
  ClosureRead<ClosureResult> close(
    AuthScope scope, {
    required bool waiveBalance,
  }) {
    final cancel = CancelToken();
    return ClosureRead(_close(scope, waiveBalance, cancel), cancel.cancel);
  }

  Future<ClosureResult> _close(
    AuthScope scope,
    bool waive,
    CancelToken cancel,
  ) async {
    try {
      final json = await _session.closeAccount(
        scope.principalId,
        waive,
        cancel,
      );
      final reference = json['closure_ref'];
      final ids = json['refund_ids'];
      if (json['closed'] != true ||
          reference is! String ||
          !RegExp(r'^DC-[0-9]+-[0-9]{14}$').hasMatch(reference) ||
          ids is! List ||
          ids.any((id) => !isDriverApiId(id))) {
        throw const FormatException();
      }
      return ClosureResult(
        closureRef: reference,
        refundIds: List<String>.unmodifiable(ids),
        refundTotalVnd: _integer(json, 'refund_total_vnd'),
        nonRefundableVnd: _integer(json, 'non_refundable_vnd'),
        waivedVnd: _integer(json, 'waived_vnd'),
        pointsForfeited: _integer(json, 'points_forfeited'),
      );
    } on DriverApiException catch (error) {
      if (error.closureBlockers case final codes?) {
        throw ClosureBlocked(List.unmodifiable(codes.map(ClosureBlocker.new)));
      }
      throw const ClosureException(unknown: true);
    } catch (_) {
      throw const ClosureException(unknown: true);
    }
  }
}

int _integer(Map<String, dynamic> json, String key, {bool signed = false}) {
  final value = json[key];
  if (value is! int ||
      value.abs() > 9007199254740991 ||
      (!signed && value < 0)) {
    throw const FormatException();
  }
  return value;
}
