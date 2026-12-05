class HistoryMonth {
  const HistoryMonth(this.year, this.month);
  final int year;
  final int month;
  DateTime get from =>
      DateTime.utc(year, month).subtract(const Duration(hours: 7));
  DateTime get to =>
      DateTime.utc(year, month + 1).subtract(const Duration(hours: 7));
  bool contains(DateTime at) => !at.isBefore(from) && at.isBefore(to);
  static HistoryMonth of(DateTime at) {
    final ict = at.toUtc().add(const Duration(hours: 7));
    return HistoryMonth(ict.year, ict.month);
  }

  @override
  bool operator ==(Object other) =>
      other is HistoryMonth && year == other.year && month == other.month;
  @override
  int get hashCode => Object.hash(year, month);
}
