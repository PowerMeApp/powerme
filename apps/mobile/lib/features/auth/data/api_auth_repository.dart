import '../../../core/api/driver_api_exception.dart';
import '../../../core/api/driver_api_session.dart';
import '../domain/auth_repository.dart';

class ApiAuthRepository
    implements
        AuthRepository,
        RegistrationOtpRepository,
        AuthSessionEvents,
        UserLogoutRepository {
  ApiAuthRepository(this._session, {required this._consentVersion});

  final DriverApiSession _session;
  final String? _consentVersion;

  @override
  Stream<AuthFailure> get sessionEnded => _session.ended.map(
    (reason) => switch (reason) {
      DriverSessionEnd.expired => AuthFailure.expired,
      DriverSessionEnd.forbidden => AuthFailure.accessDenied,
    },
  );

  @override
  Future<String?> restore() async => _session.account?.id;

  @override
  Future<String> signIn(String identifier, String password) =>
      _authenticate(() => _session.signIn(identifier, password));

  @override
  Future<void> sendOtp(String email) =>
      _authenticate(() => _session.sendRegistrationOtp(email));

  @override
  Future<String> register(Registration registration) async {
    final version = _consentVersion;
    if (version == null) {
      throw const AuthException(AuthFailure.registrationUnavailable);
    }
    if (!registration.consent) {
      throw const AuthException(AuthFailure.consentRequired);
    }
    return _authenticate(
      () => _session.register({
        'email': registration.email.trim(),
        'password': registration.password,
        if (registration.phoneNumber?.trim().isNotEmpty ?? false)
          'phone_number': registration.phoneNumber,
        'full_name': registration.displayName.trim(),
        if (registration.otp != null) 'otp': registration.otp,
        'consent': true,
        'consent_version': version,
      }),
      registering: true,
    );
  }

  Future<T> _authenticate<T>(
    Future<T> Function() action, {
    bool registering = false,
  }) async {
    try {
      return await action();
    } on DriverApiException catch (error) {
      final failure = switch (error) {
        DriverApiException(problem: DriverApiProblem.registrationUnconfirmed) =>
          AuthFailure.registrationUnconfirmed,
        DriverApiException(code: 'invalid_credentials') =>
          AuthFailure.invalidCredentials,
        DriverApiException(code: 'otp_invalid_or_expired') =>
          AuthFailure.otpInvalid,
        DriverApiException(code: 'email_taken') => AuthFailure.emailInUse,
        DriverApiException(code: 'phone_taken') => AuthFailure.phoneInUse,
        DriverApiException(code: 'account_locked') => AuthFailure.accountLocked,
        DriverApiException(code: 'consent_required') =>
          AuthFailure.consentRequired,
        DriverApiException(status: 400) when registering =>
          AuthFailure.invalidRegistration,
        DriverApiException(status: 401) => AuthFailure.expired,
        DriverApiException(status: 403) => AuthFailure.accessDenied,
        DriverApiException(status: 429) => AuthFailure.rateLimited,
        DriverApiException(problem: DriverApiProblem.ended) =>
          AuthFailure.expired,
        _ when registering => AuthFailure.registrationUnconfirmed,
        DriverApiException(problem: DriverApiProblem.connection) =>
          AuthFailure.connection,
        DriverApiException(problem: DriverApiProblem.malformed) =>
          AuthFailure.profileUnavailable,
        _ => AuthFailure.unavailable,
      };
      throw AuthException(failure);
    }
  }

  @override
  Future<void> logout() => _session.logout();

  @override
  Future<void> logoutAll() => _session.logoutAll();

  @override
  void signOut() => _session.signOut();
}
