import '../../auth/domain/auth_input.dart';

bool isProfileNameInput(String raw) {
  final name = raw.trim();
  return name.isNotEmpty &&
      name.runes.length <= 100 &&
      !RegExp(r'[\x00-\x1f\x7f]').hasMatch(name);
}

String? profilePhoneNumber(String raw) =>
    raw.trim().isEmpty ? null : normalizePhoneNumberInput(raw);
