import 'package:flutter_test/flutter_test.dart';
import 'package:driver_app/features/charging/data/statement_details_json.dart';
import 'package:driver_app/core/domain/history_month.dart';
import 'package:driver_app/features/stations/domain/connector_lookup.dart';
import 'package:driver_app/features/payments/domain/charging_credit.dart';

void main() {
  test('ICT December/January and leap February are inclusive/exclusive', () {
    const december = HistoryMonth(2026, 12);
    expect(december.from, DateTime.parse('2026-11-30T17:00:00Z'));
    expect(december.to, DateTime.parse('2026-12-31T17:00:00Z'));
    expect(december.contains(december.from), isTrue);
    expect(december.contains(december.to), isFalse);
    expect(HistoryMonth.of(december.to), const HistoryMonth(2027, 1));
    expect(
      const HistoryMonth(
        2024,
        2,
      ).to.difference(const HistoryMonth(2024, 2).from).inDays,
      29,
    );
    expect(
      const HistoryMonth(
        2025,
        2,
      ).to.difference(const HistoryMonth(2025, 2).from).inDays,
      28,
    );
  });
  test(
    'optional statement details retain zero, signed rounding and adjustments',
    () {
      final details = decodeStatementDetails({
        'gross_vnd': 0,
        'rounding_vnd': -1,
        'credit_capped_vnd': 0,
        'adjustments': [
          {'id': '1', 'amount_vnd': -20, 'created_at': '2026-12-01T00:00:00Z'},
          {'id': '2', 'amount_vnd': 30, 'created_at': '2026-12-01T01:00:00Z'},
        ],
      });
      expect(details.grossVnd, 0);
      expect(details.roundingVnd, -1);
      expect(details.creditCappedVnd, 0);
      expect(details.adjustments.map((a) => a.amountVnd), [-20, 30]);
    },
  );
  test('malformed optional arrays degrade without replacing posted totals', () {
    for (final raw in [
      null,
      12,
      {},
      [null],
      [
        {'at': 'bad', 'wh': 0},
      ],
    ]) {
      final d = decodeStatementDetails({
        'segments': raw,
        'adjustments': raw,
        'meter_values': raw,
        'gross_vnd': 500,
      });
      expect(d.segments, isEmpty);
      expect(d.adjustments, isEmpty);
      expect(d.meters, isEmpty);
      expect(d.grossVnd, 500);
    }
  });
  test('meter readings remain measured, ordered and bounded', () {
    final points = [
      {'at': '2026-12-01T00:00:00Z', 'wh': 0},
      {'at': '2026-12-01T00:01:00Z', 'wh': 1},
    ];
    expect(decodeStatementDetails({'meter_values': points}).meters.length, 2);
    expect(
      decodeStatementDetails({'meter_values': points.reversed.toList()}).meters,
      isEmpty,
    );
    expect(
      decodeStatementDetails({
        'meter_values': List.filled(201, points.first),
      }).meters,
      isEmpty,
    );
    expect(
      decodeStatementDetails({
        'meter_values': [
          points.first,
          {'at': '2026-12-01T00:00:00Z', 'wh': 1},
        ],
      }).meters,
      isEmpty,
    );
  });
  test('QR supports 1/4/8 and rejects 0/9/multi digit', () {
    for (final n in [1, 4, 8]) {
      expect(parseConnectorReference('powerme:connector:PM-01/$n')?.number, n);
    }
    for (final n in ['0', '9', '01', '18']) {
      expect(parseConnectorReference('PM-01/$n'), isNull);
    }
  });
  test('positive adjustment/refund never become a top-up', () {
    LedgerEntry row(LedgerKind kind, int amount) => LedgerEntry(
      transactionId: '1',
      kind: kind,
      amountVnd: amount,
      createdAt: DateTime.utc(2026, 12),
    );
    final rows = [
      row(LedgerKind.adjustment, 100),
      row(LedgerKind.refund, 100),
      row(LedgerKind.topUp, 100),
      row(LedgerKind.sessionDebit, -10),
    ];
    expect(
      rows.forFilter(CreditLedgerFilter.topUps).single.kind,
      LedgerKind.topUp,
    );
    expect(
      rows.forFilter(CreditLedgerFilter.adjustments).single.amountVnd,
      100,
    );
    expect(rows.inMonth(const HistoryMonth(2026, 12)).length, 4);
    expect(rows.inMonth(const HistoryMonth(2026, 11)), isEmpty);
  });
}
