/**
 * Unit test hàm thuần của đóng tài khoản (T162, D6 d): chia số dư newest-first, mã tham chiếu,
 * thứ tự blockers. Không cần DB.
 */
import {
  blockerJson,
  ClosureBlocker,
  closureRef,
  sortBlockers,
  splitClosureRefund,
} from './account-closure.js';

describe('splitClosureRefund (D6 d)', () => {
  const t = (topUpId: number, amountPaidVnd: number) => ({ topUpId, amountPaidVnd });

  it('mới nhất trước, mỗi phần ≤ amountPaidVnd, đủ số dư thì không có phần dư', () => {
    expect(splitClosureRefund(150_000, [t(3, 100_000), t(2, 100_000), t(1, 50_000)])).toEqual({
      shares: [
        { topUpId: 3, amountVnd: 100_000 },
        { topUpId: 2, amountVnd: 50_000 },
      ],
      refundableVnd: 150_000,
      nonRefundableVnd: 0,
    });
  });

  it('số dư vượt tổng tiền thật đã trả → phần dư không hoàn được', () => {
    // vd. top-up 100.000 dùng điểm giảm 20.000: credit 100.000, chỉ trả 80.000.
    expect(splitClosureRefund(100_000, [t(7, 80_000)])).toEqual({
      shares: [{ topUpId: 7, amountVnd: 80_000 }],
      refundableVnd: 80_000,
      nonRefundableVnd: 20_000,
    });
  });

  it('không có top-up credited → toàn bộ là phần dư; số dư 0 / âm → không chia', () => {
    expect(splitClosureRefund(5_000, [])).toEqual({
      shares: [],
      refundableVnd: 0,
      nonRefundableVnd: 5_000,
    });
    expect(splitClosureRefund(0, [t(1, 10_000)])).toEqual({
      shares: [],
      refundableVnd: 0,
      nonRefundableVnd: 0,
    });
    expect(splitClosureRefund(-3_000, [t(1, 10_000)])).toEqual({
      shares: [],
      refundableVnd: 0,
      nonRefundableVnd: 0,
    });
  });

  it('bỏ qua top-up amountPaid 0, dừng khi đã chia hết', () => {
    expect(splitClosureRefund(10_000, [t(4, 0), t(3, 10_000), t(2, 99_000)]).shares).toEqual([
      { topUpId: 3, amountVnd: 10_000 },
    ]);
  });

  it('số không phải safe integer → lỗi', () => {
    expect(() => splitClosureRefund(1.5, [])).toThrow('invalid_balance');
    expect(() => splitClosureRefund(10, [t(1, -1)])).toThrow('invalid_amount_paid');
  });
});

describe('closureRef', () => {
  it('DC-{driverId}-{giờ VN yyyyMMddHHmmss}, ổn định theo closed_at', () => {
    const at = new Date('2026-11-29T07:30:05.123Z'); // 14:30:05 giờ VN
    expect(closureRef(123, at)).toBe('DC-123-20261129143005');
    expect(closureRef(123, new Date(at))).toBe(closureRef(123, at));
  });

  it('qua nửa đêm giờ VN đổi ngày', () => {
    expect(closureRef(9, new Date('2026-12-31T17:00:00Z'))).toBe('DC-9-20270101000000');
  });
});

describe('sortBlockers', () => {
  it('theo thứ tự mã của D6 c, rồi id số (không theo chuỗi), intent sau phiên', () => {
    const list: ClosureBlocker[] = [
      { code: 'rfid_hold', sessionId: '5' },
      { code: 'refund_open', refundId: '10', kind: 'top_up' },
      { code: 'session_unsettled', intentId: '1' },
      { code: 'session_unsettled', sessionId: '12' },
      { code: 'session_unsettled', sessionId: '9' },
      { code: 'top_up_pending', topUpId: '3' },
      { code: 'negative_balance', balanceVnd: -100 },
    ];
    expect(sortBlockers(list)).toEqual([
      { code: 'negative_balance', balanceVnd: -100 },
      { code: 'top_up_pending', topUpId: '3' },
      { code: 'session_unsettled', sessionId: '9' },
      { code: 'session_unsettled', sessionId: '12' },
      { code: 'session_unsettled', intentId: '1' },
      { code: 'refund_open', refundId: '10', kind: 'top_up' },
      { code: 'rfid_hold', sessionId: '5' },
    ]);
  });

  it('connector_not_released (T253) ngay sau session_unsettled, theo id phiên; JSON có session_id', () => {
    const list: ClosureBlocker[] = [
      { code: 'refund_open', refundId: '10', kind: 'top_up' },
      { code: 'connector_not_released', sessionId: '12' },
      { code: 'session_unsettled', sessionId: '30' },
      { code: 'connector_not_released', sessionId: '9' },
    ];
    expect(sortBlockers(list)).toEqual([
      { code: 'session_unsettled', sessionId: '30' },
      { code: 'connector_not_released', sessionId: '9' },
      { code: 'connector_not_released', sessionId: '12' },
      { code: 'refund_open', refundId: '10', kind: 'top_up' },
    ]);
    expect(blockerJson({ code: 'connector_not_released', sessionId: '9' })).toEqual({
      code: 'connector_not_released',
      session_id: '9',
    });
  });

  it('reservation_active (T228b) xếp cuối, theo số đặt chỗ; JSON có reservation_no dạng số', () => {
    const list: ClosureBlocker[] = [
      { code: 'reservation_active', reservationNo: 12 },
      { code: 'rfid_hold', sessionId: '5' },
      { code: 'reservation_active', reservationNo: 9 },
    ];
    expect(sortBlockers(list)).toEqual([
      { code: 'rfid_hold', sessionId: '5' },
      { code: 'reservation_active', reservationNo: 9 },
      { code: 'reservation_active', reservationNo: 12 },
    ]);
    expect(blockerJson({ code: 'reservation_active', reservationNo: 9 })).toEqual({
      code: 'reservation_active',
      reservation_no: 9,
    });
  });
});
