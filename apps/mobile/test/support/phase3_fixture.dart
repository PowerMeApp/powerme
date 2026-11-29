Map<String, Object?> loyaltySummary({
  int available = 1200,
  String status = 'active',
}) => {
  'status': status,
  'points_available': available,
  'points_earned_total': status == 'none' ? 0 : 2500,
  'points_redeemed_total': status == 'none' ? 0 : 600,
  'points_expiring_soon': status == 'none' ? 0 : 300,
  'expiring_within_days': 30,
  'expiring_soon': [
    if (status != 'none') {'expires_at': '2026-12-10T03:00:00Z', 'points': 300},
  ],
  'as_of': '2026-11-29T08:00:00Z',
};

Map<String, Object?> pointEntry(String type, int points, {int id = 1}) => {
  'transaction_id': '$id',
  'entry_no': id,
  'transaction_type': type,
  'points': points,
  'expires_at': '2026-01-01T00:00:00Z',
  'session_id': null,
  'top_up_id': null,
  'created_at': '2025-01-01T00:00:00Z',
};

Map<String, Object?> tariffFixture({
  bool unknownCurrent = false,
  String date = '2026-11-29',
}) {
  final periods = [
    {
      'band': 'off_peak',
      'time_start': '00:00',
      'time_end': '04:00',
      'price_per_kwh_vnd': 2800,
    },
    {
      'band': 'normal',
      'time_start': '04:00',
      'time_end': '09:30',
      'price_per_kwh_vnd': 3800,
    },
    {
      'band': 'peak',
      'time_start': '09:30',
      'time_end': '11:30',
      'price_per_kwh_vnd': 5500,
    },
    {
      'band': 'normal',
      'time_start': '11:30',
      'time_end': '17:00',
      'price_per_kwh_vnd': 3800,
    },
    {
      'band': 'peak',
      'time_start': '17:00',
      'time_end': '20:00',
      'price_per_kwh_vnd': 5500,
    },
    {
      'band': 'normal',
      'time_start': '20:00',
      'time_end': '24:00',
      'price_per_kwh_vnd': 3800,
    },
  ];
  return {
    'currency': 'VND',
    'unit': 'kWh',
    'timezone': 'Asia/Ho_Chi_Minh',
    'effective_date': date,
    'current': unknownCurrent ? null : periods.last,
    'max_price_per_kwh_vnd': 5500,
    'periods': periods,
  };
}
