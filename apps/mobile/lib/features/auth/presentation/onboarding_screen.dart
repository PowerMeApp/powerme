import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/app_page.dart';
import '../../../core/widgets/brand_mark.dart';
import '../../../core/widgets/flow_page.dart';
import '../../profile/domain/driver_profile.dart';
import '../../profile/presentation/vehicle_fields.dart';
import '../application/auth_controller.dart';
import '../domain/auth_repository.dart';
import '../domain/auth_input.dart';
import 'auth_screen.dart';

class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({
    super.key,
    this.copy = const AppCopy(AppLanguage.vietnamese),
  });
  final AppCopy copy;
  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  AppCopy get _copy => widget.copy;

  static final _emailPattern = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');
  static final _controlCharacters = RegExp(r'[\x00-\x1f\x7f]');
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _confirmPassword = TextEditingController();
  VehicleDraft _vehicle = const VehicleDraft(
    brand: '',
    model: '',
    connectors: [],
  );
  final _otp = TextEditingController();
  String? _sentTo;
  String? _mailMessage;
  bool _sending = false;
  int _step = 0;
  bool _consent = false;
  bool _consentError = false;
  bool _visible = false;
  bool _confirmVisible = false;
  @override
  void dispose() {
    _otp.dispose();
    _name.dispose();
    _email.dispose();
    _phone.dispose();
    _password.dispose();
    _confirmPassword.dispose();
    super.dispose();
  }

  Future<void> _sendOtp(RegistrationOtpRepository repository) async {
    final email = _email.text.trim();
    if (_sending) return;
    if (!_emailPattern.hasMatch(email)) {
      setState(
        () => _mailMessage = _copy.text(
          'Nhập email hợp lệ.',
          'Enter a valid email.',
        ),
      );
      return;
    }
    setState(() {
      _sending = true;
      _mailMessage = null;
    });
    try {
      await repository.sendOtp(email);
      if (!mounted) return;
      setState(() {
        _sentTo = email;
        _otp.clear();
        _mailMessage = _copy.text(
          'Đã gửi mã đến $email. Mã có hiệu lực 5 phút.',
          'Code sent to $email. It expires in 5 minutes.',
        );
      });
    } on AuthException catch (error) {
      if (mounted) {
        setState(
          () => _mailMessage = error.failure == AuthFailure.rateLimited
              ? _copy.text(
                  'Chờ ít nhất 60 giây giữa hai lần gửi. Nếu đã chạm giới hạn, hãy thử lại sau.',
                  'Wait at least 60 seconds between requests. If the limit is reached, try again later.',
                )
              : authFailureText(error.failure, _copy),
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  void _next(bool needsVehicle) {
    final auth = ref.read(authControllerProvider);
    if (auth.busy || auth.restoring || _sending) return;
    if (_step == 0) {
      if (!_consent) {
        setState(() => _consentError = true);
        return;
      }
    } else if (!_form.currentState!.validate()) {
      return;
    }
    if (_step < (needsVehicle ? 2 : 1)) {
      setState(() => _step++);
      return;
    }
    ref
        .read(authControllerProvider.notifier)
        .register(
          Registration(
            otp: _sentTo == null ? null : _otp.text,
            displayName: _name.text,
            email: _email.text,
            phoneNumber: _phone.text,
            password: _password.text,
            vehicle: needsVehicle ? _vehicle : null,
            consent: _consent,
          ),
        );
  }

  void _back() {
    ref.read(authControllerProvider.notifier).clearFailure();
    if (_step > 0) {
      setState(() => _step--);
    } else {
      context.go('/login');
    }
  }

  void _login() {
    ref.read(authControllerProvider.notifier).clearFailure();
    context.go('/login');
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final needsVehicle = ref.watch(registrationOptionsProvider).needsVehicle;
    final stepCount = needsVehicle ? 3 : 2;
    final lastStep = _step == stepCount - 1;
    final registrationUnconfirmed =
        auth.failure == AuthFailure.registrationUnconfirmed;
    final text = Theme.of(context).textTheme;
    final action = auth.busy
        ? _copy.text('Đang tạo tài khoản…', 'Creating account…')
        : registrationUnconfirmed
        ? _copy.text('Về đăng nhập', 'Back to sign in')
        : lastStep
        ? _copy.text('Tạo tài khoản', 'Create account')
        : _copy.text('Tiếp tục', 'Continue');

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop || auth.busy) return;
        if (_step > 0) {
          setState(() => _step--);
        } else {
          context.go('/login');
        }
      },
      child: Scaffold(
        appBar: AppBar(
          centerTitle: true,
          leadingWidth: 68,
          leading: Padding(
            padding: const EdgeInsets.only(left: 20),
            child: IconButton.filledTonal(
              tooltip: _copy.text('Quay lại', 'Back'),
              style: IconButton.styleFrom(
                backgroundColor: PowerMeColors.graphite,
                foregroundColor: PowerMeColors.text,
              ),
              onPressed: auth.busy ? null : _back,
              icon: const Icon(Icons.arrow_back_rounded, size: 20),
            ),
          ),
          title: const SizedBox(
            width: 138,
            height: 40,
            child: FittedBox(child: BrandMark()),
          ),
        ),
        body: AppPage(
          key: ValueKey(_step),
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    _step == 2
                        ? _copy.text('Xe của bạn', 'Your vehicle')
                        : _copy.text('Tạo tài khoản', 'Create account'),
                    style: text.headlineLarge,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  [
                    _copy.text(
                      'Đọc và xác nhận mục đích xử lý dữ liệu của PowerMe.',
                      'Read and confirm how PowerMe uses your data.',
                    ),
                    _copy.text(
                      'Nhập thông tin để tạo tài khoản PowerMe.',
                      'Enter your details to create a PowerMe account.',
                    ),
                    _copy.text(
                      'Lưu cấu hình xe để lọc trạm sạc tương thích.',
                      'Save your vehicle to find compatible stations.',
                    ),
                  ][_step],
                  style: text.bodyLarge?.copyWith(color: PowerMeColors.muted),
                ),
                const SizedBox(height: 16),
                Text(
                  _copy.text(
                    'Bước ${_step + 1} / $stepCount',
                    'Step ${_step + 1} / $stepCount',
                  ),
                  style: text.labelLarge?.copyWith(color: PowerMeColors.gold),
                ),
                const SizedBox(height: 10),
                ExcludeSemantics(
                  child: LinearProgressIndicator(
                    value: (_step + 1) / stepCount,
                    minHeight: 3,
                  ),
                ),
                const SizedBox(height: 16),
                if (_step == 0)
                  _consentCard(needsVehicle: needsVehicle, busy: auth.busy)
                else
                  AutofillGroup(
                    child: _accountForm(
                      needsVehicle: needsVehicle,
                      busy: auth.busy,
                    ),
                  ),
                if (_step == 0 && _consentError)
                  FailureNotice(
                    _copy.text(
                      'Cần sự đồng ý của bạn để tạo tài khoản.',
                      'Your consent is required to create an account.',
                    ),
                  ),
                if (auth.failure != null &&
                    auth.failure != AuthFailure.phoneInUse)
                  FailureNotice(
                    !needsVehicle &&
                            auth.failure == AuthFailure.invalidRegistration
                        ? _copy.text(
                            'Vui lòng kiểm tra thông tin tài khoản và số điện thoại (nếu có).',
                            'Please check your account details and optional phone number.',
                          )
                        : authFailureText(auth.failure!, _copy),
                  ),
                const SizedBox(height: 20),
                FilledButton(
                  key: const Key('onboarding-next'),
                  onPressed: auth.busy
                      ? null
                      : registrationUnconfirmed
                      ? _login
                      : () => _next(needsVehicle),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(action, textAlign: TextAlign.center),
                      ),
                      if (!auth.busy) ...[
                        const SizedBox(width: 8),
                        const Icon(Icons.arrow_forward_rounded, size: 18),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  alignment: WrapAlignment.center,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      _copy.text(
                        'Đã có tài khoản?',
                        'Already have an account?',
                      ),
                      style: text.bodyMedium?.copyWith(
                        color: PowerMeColors.muted,
                      ),
                    ),
                    TextButton(
                      style: TextButton.styleFrom(
                        foregroundColor: PowerMeColors.gold,
                      ),
                      onPressed: auth.busy ? null : _login,
                      child: Text(_copy.text('Đăng nhập', 'Sign in')),
                    ),
                  ],
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _consentCard({required bool needsVehicle, required bool busy}) {
    final text = Theme.of(context).textTheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Align(
              alignment: Alignment.centerLeft,
              child: Icon(
                Icons.verified_user_outlined,
                color: PowerMeColors.gold,
                size: 24,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              _copy.text('Quyền riêng tư của bạn', 'Your privacy'),
              style: text.titleLarge,
            ),
            const SizedBox(height: 8),
            Text(
              _copy.text(
                'PowerMe xử lý thông tin tài khoản và xe để cung cấp dịch vụ sạc. Khi bạn sử dụng dịch vụ, thông tin phiên sạc, thanh toán và tín dụng sạc được dùng để vận hành, đối soát và hỗ trợ tài khoản.',
                'PowerMe processes account and vehicle details to provide charging services. Charging sessions, payments and charging credit are used to operate the service, reconcile charges and support your account.',
              ),
            ),
            const SizedBox(height: 12),
            Text(
              needsVehicle
                  ? _copy.text(
                      'Bạn có thể xem và cập nhật hồ sơ trong Tài khoản. Chỉ tiếp tục nếu bạn đồng ý với mục đích xử lý dữ liệu trên.',
                      'You can view and update your profile in Account. Continue only if you agree to the data processing described above.',
                    )
                  : _copy.text(
                      'Bạn có thể xem hồ sơ trong Tài khoản. Chỉ tiếp tục nếu bạn đồng ý với mục đích xử lý dữ liệu trên.',
                      'You can view your profile in Account. Continue only if you agree to the data processing described above.',
                    ),
            ),
            const SizedBox(height: 16),
            Material(
              color: _consent
                  ? Color.alphaBlend(
                      PowerMeColors.teal.withValues(alpha: .1),
                      PowerMeColors.black,
                    )
                  : PowerMeColors.black,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(
                  color: _consent ? PowerMeColors.teal : PowerMeColors.outline,
                ),
              ),
              clipBehavior: Clip.antiAlias,
              child: CheckboxListTile(
                key: const Key('consent'),
                contentPadding: const EdgeInsets.fromLTRB(6, 4, 12, 4),
                controlAffinity: ListTileControlAffinity.leading,
                value: _consent,
                onChanged: busy
                    ? null
                    : (value) => setState(() {
                        _consent = value ?? false;
                        _consentError = false;
                      }),
                title: Text(
                  _copy.text(
                    'Tôi đồng ý xử lý dữ liệu cá nhân cho các mục đích trên.',
                    'I consent to the processing of my personal data for these purposes.',
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _accountForm({required bool needsVehicle, required bool busy}) => Form(
    key: _form,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_step == 1) ...[
          _fieldLabel(
            _copy.text('Họ và tên', 'Full name'),
            TextFormField(
              key: const Key('register-name'),
              controller: _name,
              autofillHints: const [AutofillHints.name],
              enabled: !busy,
              maxLength: needsVehicle ? 80 : 100,
              textInputAction: TextInputAction.next,
              decoration: _fieldDecoration(
                hint: 'Nguyễn Văn A',
                icon: Icons.person_outline_rounded,
                counterText: '',
              ),
              validator: (value) {
                final name = value?.trim() ?? '';
                if (name.isEmpty) {
                  return _copy.text('Nhập họ và tên.', 'Enter your full name.');
                }
                if (!needsVehicle &&
                    (name.runes.length > 100 ||
                        _controlCharacters.hasMatch(name))) {
                  return _copy.text(
                    'Nhập họ và tên hợp lệ, tối đa 100 ký tự.',
                    'Enter a valid full name, up to 100 characters.',
                  );
                }
                return null;
              },
            ),
          ),
          const SizedBox(height: 16),
          _fieldLabel(
            'Email',
            TextFormField(
              key: const Key('register-email'),
              controller: _email,
              autofillHints: const [AutofillHints.email],
              autocorrect: false,
              enableSuggestions: false,
              enabled: !busy,
              keyboardType: TextInputType.emailAddress,
              textInputAction: TextInputAction.next,
              decoration: _fieldDecoration(
                hint: 'email@example.com',
                icon: Icons.mail_outline_rounded,
              ),
              validator: (value) {
                final email = value?.trim() ?? '';
                if (!_emailPattern.hasMatch(email)) {
                  return _copy.text(
                    'Nhập email hợp lệ.',
                    'Enter a valid email.',
                  );
                }
                if (needsVehicle) return null;
                final normalized = email.toLowerCase();
                if (normalized.length > 254 ||
                    normalized.indexOf('@') > 64 ||
                    normalized.endsWith('.') ||
                    _controlCharacters.hasMatch(normalized)) {
                  return _copy.text(
                    'Nhập email hợp lệ.',
                    'Enter a valid email.',
                  );
                }
                return null;
              },
            ),
          ),
          if (ref.watch(authRepositoryProvider)
              case final RegistrationOtpRepository sender) ...[
            TextButton(
              key: const Key('send-registration-otp'),
              onPressed: busy || _sending ? null : () => _sendOtp(sender),
              child: Text(
                _sentTo == null
                    ? _copy.text('Gửi mã xác minh', 'Send verification code')
                    : _copy.text('Gửi lại mã', 'Resend code'),
              ),
            ),
            if (_mailMessage != null) Text(_mailMessage!),
            TextFormField(
              key: const Key('registration-otp'),
              controller: _otp,
              enabled: !busy && !_sending,
              decoration: InputDecoration(
                labelText: _copy.text(
                  'Mã xác minh email',
                  'Email verification code',
                ),
              ),
              autofillHints: const [AutofillHints.oneTimeCode],
              keyboardType: TextInputType.number,
              maxLength: 6,
              validator: (v) =>
                  _sentTo != _email.text.trim() ||
                      !RegExp(r'^\d{6}$').hasMatch(v ?? '')
                  ? _copy.text(
                      'Gửi mã đến email này và nhập đủ 6 số.',
                      'Request a code for this email and enter all 6 digits.',
                    )
                  : null,
            ),
          ],
          const SizedBox(height: 16),
          _fieldLabel(
            _copy.text(
              'Số điện thoại (không bắt buộc)',
              'Phone number (optional)',
            ),
            TextFormField(
              key: const Key('register-phone'),
              autovalidateMode: AutovalidateMode.onUserInteraction,
              controller: _phone,
              onChanged: (_) {
                if (ref.read(authControllerProvider).failure ==
                    AuthFailure.phoneInUse) {
                  ref.read(authControllerProvider.notifier).clearFailure();
                }
              },
              enabled: !busy,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              textInputAction: TextInputAction.next,
              decoration: _fieldDecoration(
                hint: '0901 234 567 / +84 901 234 567',
                icon: Icons.phone_outlined,
              ),
              validator: (value) =>
                  (value?.trim().isEmpty ?? true) ||
                      isPhoneNumberInput(value ?? '')
                  ? null
                  : _copy.text(
                      'Nhập số điện thoại hợp lệ (tối đa 32 ký tự).',
                      'Enter a valid phone number (up to 32 characters).',
                    ),
            ),
          ),
          if (ref.watch(authControllerProvider).failure ==
              AuthFailure.phoneInUse)
            FailureNotice(authFailureText(AuthFailure.phoneInUse, _copy)),
          const SizedBox(height: 16),
          _fieldLabel(
            _copy.text('Mật khẩu', 'Password'),
            TextFormField(
              key: const Key('register-password'),
              controller: _password,
              autofillHints: const [AutofillHints.newPassword],
              enabled: !busy,
              textInputAction: TextInputAction.next,
              obscureText: !_visible,
              autocorrect: false,
              enableSuggestions: false,
              decoration: _fieldDecoration(
                hint: _copy.text('Nhập mật khẩu', 'Enter password'),
                icon: Icons.lock_outline_rounded,
                suffixIcon: IconButton(
                  tooltip: _visible
                      ? _copy.text('Ẩn mật khẩu', 'Hide password')
                      : _copy.text('Hiện mật khẩu', 'Show password'),
                  onPressed: busy
                      ? null
                      : () => setState(() => _visible = !_visible),
                  icon: Icon(
                    _visible
                        ? Icons.visibility_off_outlined
                        : Icons.visibility_outlined,
                  ),
                ),
              ),
              validator: (value) {
                final length = needsVehicle
                    ? value?.length ?? 0
                    : value?.runes.length ?? 0;
                if (length < 8) {
                  return _copy.text(
                    'Mật khẩu cần ít nhất 8 ký tự.',
                    'Use at least 8 characters.',
                  );
                }
                if (!needsVehicle && length > 128) {
                  return _copy.text(
                    'Mật khẩu tối đa 128 ký tự.',
                    'Use up to 128 characters.',
                  );
                }
                return null;
              },
            ),
          ),
          const SizedBox(height: 6),
          Text(
            needsVehicle
                ? _copy.text('Ít nhất 8 ký tự.', 'At least 8 characters.')
                : _copy.text(
                    'Dùng từ 8 đến 128 ký tự.',
                    'Use 8 to 128 characters.',
                  ),
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 16),
          _fieldLabel(
            _copy.text('Xác nhận mật khẩu', 'Confirm password'),
            TextFormField(
              key: const Key('register-confirm-password'),
              controller: _confirmPassword,
              autofillHints: const [AutofillHints.newPassword],
              textInputAction: TextInputAction.done,
              onFieldSubmitted: (_) => _next(needsVehicle),
              enabled: !busy,
              obscureText: !_confirmVisible,
              autocorrect: false,
              enableSuggestions: false,
              decoration: _fieldDecoration(
                hint: _copy.text('Nhập lại mật khẩu', 'Re-enter password'),
                icon: Icons.verified_user_outlined,
                suffixIcon: IconButton(
                  tooltip: _confirmVisible
                      ? _copy.text(
                          'Ẩn mật khẩu nhập lại',
                          'Hide confirmation password',
                        )
                      : _copy.text(
                          'Hiện mật khẩu nhập lại',
                          'Show confirmation password',
                        ),
                  onPressed: busy
                      ? null
                      : () =>
                            setState(() => _confirmVisible = !_confirmVisible),
                  icon: Icon(
                    _confirmVisible
                        ? Icons.visibility_off_outlined
                        : Icons.visibility_outlined,
                  ),
                ),
              ),
              validator: (value) {
                if (value == null || value.isEmpty) {
                  return _copy.text(
                    'Vui lòng nhập lại mật khẩu.',
                    'Please re-enter your password.',
                  );
                }
                if (value != _password.text) {
                  return _copy.text(
                    'Mật khẩu nhập lại không khớp.',
                    'Passwords do not match.',
                  );
                }
                return null;
              },
            ),
          ),
        ] else
          VehicleFields(
            copy: _copy,
            enabled: !busy,
            inputFillColor: PowerMeColors.black,
            vehicle: Vehicle(
              id: '',
              brand: _vehicle.brand,
              model: _vehicle.model,
              connectors: _vehicle.connectors,
            ),
            onChanged: (value) => _vehicle = value,
          ),
      ],
    ),
  );

  Widget _fieldLabel(String label, Widget field) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      ExcludeSemantics(
        child: Text(label, style: Theme.of(context).textTheme.labelLarge),
      ),
      const SizedBox(height: 5),
      Semantics(label: label, child: field),
    ],
  );

  InputDecoration _fieldDecoration({
    required String hint,
    required IconData icon,
    String? counterText,
    Widget? suffixIcon,
  }) => InputDecoration(
    constraints: const BoxConstraints(minHeight: 52),
    hintText: hint,
    hintMaxLines: 1,
    hintStyle: TextStyle(color: PowerMeColors.muted.withValues(alpha: .68)),
    prefixIcon: Icon(icon, size: 20),
    prefixIconColor: PowerMeColors.muted,
    counterText: counterText,
    suffixIcon: suffixIcon,
    errorMaxLines: 3,
  );
}
