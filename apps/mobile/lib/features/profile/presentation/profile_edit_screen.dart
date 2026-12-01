import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/l10n/app_copy.dart';
import '../../../core/theme/powerme_theme.dart';
import '../../../core/widgets/app_page.dart';
import '../../../core/widgets/flow_page.dart';
import '../../auth/domain/auth_input.dart';
import '../application/profile_controller.dart';
import '../domain/profile_input.dart';
import '../domain/profile_repository.dart';

class ProfileEditScreen extends ConsumerStatefulWidget {
  const ProfileEditScreen({super.key, this.apiMode = false});
  final bool apiMode;
  @override
  ConsumerState<ProfileEditScreen> createState() => _ProfileEditScreenState();
}

class _ProfileEditScreenState extends ConsumerState<ProfileEditScreen> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _name;
  final _phone = TextEditingController();
  bool _loading = false;
  bool _ready = false;
  bool _initialized = false;
  ProfileFailure? _failure;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(
      text: ref.read(profileControllerProvider).profile.displayName,
    );
    _ready = !widget.apiMode;
    if (widget.apiMode) unawaited(Future.microtask(_load));
  }

  Future<void> _load() async {
    if (!mounted || _loading) return;
    setState(() => _loading = true);
    final loaded = await ref
        .read(profileControllerProvider.notifier)
        .loadPersonalProfile(
          onFailure: (failure) {
            if (mounted) setState(() => _failure = failure);
          },
        );
    if (!mounted) return;
    setState(() {
      _loading = false;
      _ready = loaded;
      if (loaded) _failure = null;
      if (loaded && !_initialized) {
        final profile = ref.read(profileControllerProvider).profile;
        _name.text = profile.displayName;
        _phone.text = profile.phoneNumber ?? '';
        _initialized = true;
      }
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_ready ||
        _loading ||
        !ref.read(profileControllerProvider).canChange ||
        !_form.currentState!.validate()) {
      return;
    }
    final controller = ref.read(profileControllerProvider.notifier);
    final saved = widget.apiMode
        ? await controller.updatePersonalProfile(
            _name.text,
            _phone.text,
            onFailure: (failure) {
              if (mounted) setState(() => _failure = failure);
            },
          )
        : await controller.updateName(_name.text);
    if (saved && mounted) {
      context.canPop() ? context.pop() : context.go('/profile');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(profileControllerProvider);
    final copy = AppCopy(state.profile.language);
    final failure = _failure ?? state.failure;
    final enabled = _ready && !_loading && !state.busy;
    return Scaffold(
      appBar: AppBar(
        title: Text(copy.text('Sửa hồ sơ', 'Edit profile')),
        leading: IconButton(
          tooltip: copy.back,
          onPressed: () =>
              context.canPop() ? context.pop() : context.go('/profile'),
          icon: const Icon(Icons.arrow_back_rounded),
        ),
      ),
      body: AppPage(
        children: [
          InfoCard(
            spacing: 16,
            children: [
              if (_loading)
                Text(copy.text('Đang tải hồ sơ…', 'Loading profile…')),
              Form(
                key: _form,
                child: Column(
                  children: [
                    TextFormField(
                      key: const Key('profile-name'),
                      controller: _name,
                      maxLength: 100,
                      maxLengthEnforcement: MaxLengthEnforcement.none,
                      enabled: enabled,
                      autofillHints: const [AutofillHints.name],
                      textCapitalization: TextCapitalization.words,
                      textInputAction: widget.apiMode
                          ? TextInputAction.next
                          : TextInputAction.done,
                      onFieldSubmitted: widget.apiMode ? null : (_) => _save(),
                      decoration: InputDecoration(
                        labelText: copy.text('Họ và tên', 'Full name'),
                        fillColor: PowerMeColors.black,
                        prefixIcon: const Icon(Icons.person_outline_rounded),
                      ),
                      validator: (value) => isProfileNameInput(value ?? '')
                          ? null
                          : copy.text(
                              'Nhập họ tên từ 1–100 ký tự, không có ký tự điều khiển.',
                              'Enter 1–100 characters without control characters.',
                            ),
                    ),
                    if (widget.apiMode) ...[
                      const SizedBox(height: 16),
                      TextFormField(
                        key: const Key('profile-phone'),
                        controller: _phone,
                        enabled: enabled,
                        keyboardType: TextInputType.phone,
                        autofillHints: const [AutofillHints.telephoneNumber],
                        textInputAction: TextInputAction.done,
                        onFieldSubmitted: (_) => _save(),
                        decoration: InputDecoration(
                          labelText: copy.text('Số điện thoại', 'Phone number'),
                          helperText: copy.text(
                            'Để trống để gỡ số. Bạn vẫn có thể đăng nhập bằng email.',
                            'Leave blank to remove. You can still sign in by email.',
                          ),
                          helperMaxLines: 5,
                          fillColor: PowerMeColors.black,
                          prefixIcon: const Icon(Icons.phone_outlined),
                        ),
                        validator: (value) =>
                            value == null ||
                                value.trim().isEmpty ||
                                isPhoneNumberInput(value)
                            ? null
                            : copy.text(
                                'Nhập số điện thoại hợp lệ.',
                                'Enter a valid phone number.',
                              ),
                      ),
                    ],
                  ],
                ),
              ),
              InputDecorator(
                decoration: InputDecoration(
                  labelText: 'Email',
                  helperText: copy.text(
                    'Email đăng nhập không thể thay đổi.',
                    'Sign-in email cannot be changed.',
                  ),
                  helperMaxLines: 3,
                  fillColor: PowerMeColors.black,
                  prefixIcon: const Icon(Icons.mail_outline_rounded),
                  suffixIcon: const Icon(Icons.lock_outline_rounded),
                  enabled: false,
                ),
                child: SelectableText(state.profile.email),
              ),
              if (failure != null)
                FailureNotice(
                  failure == ProfileFailure.loadFailed
                      ? copy.text(
                          'Chưa tải được hồ sơ. Hãy thử tải lại.',
                          'Could not load your profile. Please retry.',
                        )
                      : failure == ProfileFailure.invalidData
                      ? copy.text(
                          'Dữ liệu hồ sơ không hợp lệ. Hãy thử tải lại.',
                          'Profile data is invalid. Please reload.',
                        )
                      : failure == ProfileFailure.invalid
                      ? copy.text(
                          'Kiểm tra họ tên và số điện thoại.',
                          'Check your name and phone number.',
                        )
                      : failure == ProfileFailure.unavailable
                      ? copy.text(
                          'Chưa thể cập nhật hồ sơ. Hãy thử lại.',
                          'Could not update your profile. Please retry.',
                        )
                      : failure == ProfileFailure.phoneTaken
                      ? copy.text(
                          'Số điện thoại đã được sử dụng. Chưa có thay đổi nào được lưu.',
                          'This phone number is already in use. No changes were saved.',
                        )
                      : copy.text(
                          'Chưa xác nhận lưu hồ sơ. Tải lại hồ sơ rồi thử lại; nội dung bạn nhập vẫn được giữ.',
                          'Profile save could not be confirmed. Reload and retry; your draft is kept.',
                        ),
                ),
              if (widget.apiMode && !_loading && (!_ready || failure != null))
                OutlinedButton(
                  key: const Key('profile-reload'),
                  onPressed: state.busy ? null : _load,
                  child: Text(copy.text('Tải lại hồ sơ', 'Reload profile')),
                ),
              FilledButton(
                key: const Key('profile-save'),
                onPressed: enabled && state.canChange ? _save : null,
                child: Text(
                  state.busy && !_loading
                      ? copy.text('Đang lưu…', 'Saving…')
                      : copy.text('Lưu thay đổi', 'Save changes'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
