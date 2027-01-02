import { parseCreditTransactionFilter, parseDayRange } from './ledger-filter.js';

describe('ledger-filter (T233b)', () => {
  it('parseDayRange: không truyền → không lọc; một đầu / hai đầu', () => {
    expect(parseDayRange(null, null)).toEqual({ ok: true, value: {} });
    expect(parseDayRange('2026-11-10', null)).toEqual({ ok: true, value: { from: '2026-11-10' } });
    expect(parseDayRange('2026-11-10', '2026-11-10')).toEqual({
      ok: true,
      value: { from: '2026-11-10', to: '2026-11-10' },
    });
  });

  it.each([['2026-02-30'], ['2026-1-01'], ['0999-01-01'], ['hôm nay'], ['']])(
    'parseDayRange: ngày sai %p → invalid_input',
    (d) => {
      expect(parseDayRange(d, null)).toEqual({ ok: false, code: 'invalid_input' });
      expect(parseDayRange(null, d)).toEqual({ ok: false, code: 'invalid_input' });
    },
  );

  it('parseDayRange: from > to, quá 366 ngày → invalid_period; đúng 366 ngày được', () => {
    expect(parseDayRange('2026-11-11', '2026-11-10')).toEqual({
      ok: false,
      code: 'invalid_period',
    });
    expect(parseDayRange('2025-01-01', '2026-01-02')).toEqual({
      ok: false,
      code: 'invalid_period',
    });
    expect(parseDayRange('2024-01-01', '2024-12-31').ok).toBe(true);
  });

  it('parseCreditTransactionFilter: loại thuộc danh sách, kèm ngày', () => {
    expect(
      parseCreditTransactionFilter(
        new URLSearchParams({ transaction_type: 'refund', from: '2026-11-01' }),
      ),
    ).toEqual({ ok: true, value: { transactionType: 'refund', from: '2026-11-01' } });
    expect(
      parseCreditTransactionFilter(new URLSearchParams({ transaction_type: 'subscription_fee' })),
    ).toEqual({ ok: true, value: { transactionType: 'subscription_fee' } });
    expect(parseCreditTransactionFilter(new URLSearchParams({ page: '2' }))).toEqual({
      ok: true,
      value: {},
    });
    expect(
      parseCreditTransactionFilter(new URLSearchParams({ transaction_type: 'manual' })),
    ).toEqual({ ok: false, code: 'invalid_input' });
  });
});
