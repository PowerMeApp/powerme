abstract interface class CompletionAlerts {
  Future<void> prepare(bool Function() isCurrent);
  Future<int?> claim(String accountId, String sessionId);
  Future<bool> show(
    int id,
    String title,
    String body,
    bool Function() isCurrent,
  );
}
