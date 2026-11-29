import 'app_copy.dart';

String updatedLabel(DateTime? time, AppCopy copy) {
  if (time == null) {
    return copy.text('Chưa rõ thời điểm cập nhật', 'Update time unknown');
  }
  final ict = time.toUtc().add(const Duration(hours: 7));
  String two(int n) => n.toString().padLeft(2, '0');
  return '${copy.text('Cập nhật', 'Updated')} ${two(ict.hour)}:${two(ict.minute)} · ${two(ict.day)}/${two(ict.month)}/${ict.year} ICT';
}
