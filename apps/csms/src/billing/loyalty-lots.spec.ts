import { LoyaltyLedgerCorrupt, RedemptionRejected } from './billing-errors.js';
import {
  computeQuote,
  EXPIRING_SOON_DAYS,
  lotsExpiringBy,
  loyaltyTotals,
  LoyaltyRow,
  planExpiry,
  planRedeem,
  planRestore,
  planReversal,
  pointsExpiringBy,
  pointsToReverse,
  replayLots,
} from './loyalty-lots.js';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const AS_OF = day(100);

/** entry_no đánh 1..n theo thứ tự; lotId do test đặt (ở DB là min(id) của các earn cùng hạn). */
function rows(...specs: Omit<LoyaltyRow, 'entryNo'>[]): LoyaltyRow[] {
  return specs.map((s, i) => ({ ...s, entryNo: i + 1 }));
}
const earn = (points: number, lotId: number, expiresAt: Date) =>
  ({ type: 'earn', points, lotId, expiresAt, topUpId: null }) as const;
const redeem = (points: number, lotId: number, expiresAt: Date, topUpId: number) =>
  ({ type: 'redeem', points: -points, lotId, expiresAt, topUpId }) as const;
const restore = (points: number, lotId: number, expiresAt: Date, topUpId: number) =>
  ({ type: 'restore', points, lotId, expiresAt, topUpId }) as const;
const expire = (points: number, lotId: number | null, expiresAt: Date | null) =>
  ({ type: 'expire', points: -points, lotId, expiresAt, topUpId: null }) as const;
const adjust = (points: number, topUpId: number) =>
  ({ type: 'adjust', points, lotId: null, expiresAt: null, topUpId }) as const;

function corrupt(fn: () => unknown): LoyaltyLedgerCorrupt {
  try {
    fn();
  } catch (err) {
    if (err instanceof LoyaltyLedgerCorrupt) return err;
    throw err;
  }
  throw new Error('kỳ vọng LoyaltyLedgerCorrupt');
}

function rejected(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof RedemptionRejected) return err.reason;
    throw err;
  }
  throw new Error('kỳ vọng RedemptionRejected');
}

describe('replayLots', () => {
  it('sổ rỗng → không có lô, 0 điểm', () => {
    expect(replayLots([], AS_OF)).toEqual({
      lots: [],
      total: 0,
      livePoints: 0,
      expiredUnwritten: 0,
    });
  });

  it('lô đã hết hạn không tính vào điểm sống; mốc biên expiresAt = asOf là chết', () => {
    const s = replayLots(
      rows(earn(100, 1, day(50)), earn(200, 2, AS_OF), earn(300, 3, day(101))),
      AS_OF,
    );
    expect(s.livePoints).toBe(300);
    expect(s.expiredUnwritten).toBe(300);
    expect(s.total).toBe(600);
  });

  it('gộp các earn trùng hạn thành một lô; lô sắp theo hạn (FIFO)', () => {
    const s = replayLots(
      rows(earn(50, 1, day(300)), earn(10, 2, day(200)), earn(40, 1, day(300))),
      AS_OF,
    );
    expect(s.lots.map((l) => [l.lotId, l.earned, l.remaining])).toEqual([
      [2, 10, 10],
      [1, 90, 90],
    ]);
  });

  it('earn 0 điểm vẫn hợp lệ (WP3 ghi earn 0 cho phiên 0 đồng)', () => {
    expect(replayLots(rows(earn(0, 1, day(200))), AS_OF).total).toBe(0);
  });

  it('redeem / restore / expire / adjust 0 đổi phần còn lại đúng lô', () => {
    const s = replayLots(
      rows(
        earn(500, 1, day(150)),
        earn(500, 2, day(250)),
        redeem(500, 1, day(150), 9),
        redeem(100, 2, day(250), 9),
        adjust(0, 9),
        restore(30, 2, day(250), 9),
        expire(20, 2, day(250)),
      ),
      AS_OF,
    );
    expect(s.lots.map((l) => l.remaining)).toEqual([0, 410]);
    expect(s.total).toBe(410);
  });

  it('expire không có hạn (đóng tài khoản, D6 g) trừ FIFO mọi lô', () => {
    const s = replayLots(
      rows(earn(100, 1, day(50)), earn(200, 2, day(150)), expire(300, null, null)),
      AS_OF,
    );
    expect(s.lots.map((l) => l.remaining)).toEqual([0, 0]);
    expect(s.total).toBe(0);
  });

  describe('dòng sai dạng → LoyaltyLedgerCorrupt', () => {
    it.each([
      ['adjust dương', [earn(100, 1, day(200)), adjust(5, 9)], 'unsupported_adjust', 2],
      ['adjust âm thiếu hạn', [earn(100, 1, day(200)), adjust(-5, 9)], 'missing_expires_at', 2],
      [
        'earn thiếu hạn',
        [{ ...earn(100, 1, day(200)), expiresAt: null, lotId: null }],
        'missing_expires_at',
        1,
      ],
      [
        'redeem thiếu hạn',
        [earn(100, 1, day(200)), { ...redeem(10, 1, day(200), 9), expiresAt: null, lotId: null }],
        'missing_expires_at',
        2,
      ],
      [
        'redeem lô không có',
        [earn(100, 1, day(200)), { ...redeem(10, 1, day(201), 9), lotId: null }],
        'unknown_lot',
        2,
      ],
      [
        'redeem trước earn của lô',
        [redeem(10, 1, day(200), 9), earn(100, 1, day(200))],
        'unknown_lot',
        1,
      ],
      ['redeem quá lô', [earn(100, 1, day(200)), redeem(101, 1, day(200), 9)], 'lot_overdrawn', 2],
      [
        'restore quá phần đã earn',
        [earn(100, 1, day(200)), restore(1, 1, day(200), 9)],
        'lot_overdrawn',
        2,
      ],
      ['expire quá lô', [earn(100, 1, day(50)), expire(101, 1, day(50))], 'lot_overdrawn', 2],
      [
        'expire NULL quá tổng',
        [earn(100, 1, day(50)), expire(101, null, null)],
        'lot_overdrawn',
        2,
      ],
      ['earn âm', [earn(-1, 1, day(200))], 'invalid_points', 1],
      [
        'redeem dương',
        [earn(100, 1, day(200)), { ...redeem(10, 1, day(200), 9), points: 10 }],
        'invalid_points',
        2,
      ],
      [
        'restore âm',
        [earn(100, 1, day(200)), { ...restore(10, 1, day(200), 9), points: -10 }],
        'invalid_points',
        2,
      ],
      ['expire 0', [earn(100, 1, day(50)), expire(0, 1, day(50))], 'invalid_points', 2],
    ] as const)('%s', (_name, specs, reason, entryNo) => {
      const err = corrupt(() => replayLots(rows(...(specs as unknown as LoyaltyRow[])), AS_OF));
      expect(err.reason).toBe(reason);
      expect(err.entryNo).toBe(entryNo);
    });
  });
});

describe('planRedeem (FIFO, chỉ lô còn sống)', () => {
  const lotsOf = (...specs: Omit<LoyaltyRow, 'entryNo'>[]) =>
    replayLots(rows(...specs), AS_OF).lots;

  it('tiêu lô cũ nhất trước, qua nhiều lô', () => {
    const lots = lotsOf(earn(300, 1, day(300)), earn(200, 2, day(150)), earn(400, 3, day(200)));
    expect(planRedeem(lots, AS_OF, 550)).toEqual({
      parts: [
        { lotId: 2, points: 200 },
        { lotId: 3, points: 350 },
      ],
      shortfall: 0,
    });
  });

  it('bỏ qua lô đã hết hạn (dù chưa có dòng expire); thiếu thì shortfall', () => {
    const lots = lotsOf(earn(400, 1, day(50)), earn(300, 2, day(200)));
    expect(planRedeem(lots, AS_OF, 600)).toEqual({
      parts: [{ lotId: 2, points: 300 }],
      shortfall: 300,
    });
  });

  it('lô đã redeem một phần chỉ còn phần còn lại', () => {
    const lots = lotsOf(
      earn(400, 1, day(150)),
      redeem(350, 1, day(150), 7),
      earn(300, 2, day(200)),
    );
    expect(planRedeem(lots, AS_OF, 100).parts).toEqual([
      { lotId: 1, points: 50 },
      { lotId: 2, points: 50 },
    ]);
  });

  it('không còn điểm sống → không có phần nào, thiếu toàn bộ', () => {
    expect(planRedeem(lotsOf(earn(400, 1, day(50))), AS_OF, 500)).toEqual({
      parts: [],
      shortfall: 500,
    });
  });
});

describe('planRestore (về đúng lô, −Σ redeem − đã restore)', () => {
  it('trả theo từng lô của top-up, không đụng top-up khác', () => {
    const r = rows(
      earn(300, 1, day(150)),
      earn(300, 2, day(200)),
      redeem(300, 1, day(150), 7),
      redeem(100, 2, day(200), 7),
      adjust(0, 7),
      redeem(50, 2, day(200), 8),
    );
    expect(planRestore(r, 7)).toEqual([
      { lotId: 1, points: 300 },
      { lotId: 2, points: 100 },
    ]);
  });

  it('trừ phần đã restore; đã trả hết thì rỗng', () => {
    const r = rows(
      earn(300, 1, day(150)),
      earn(300, 2, day(200)),
      redeem(300, 1, day(150), 7),
      redeem(100, 2, day(200), 7),
      restore(300, 1, day(150), 7),
    );
    expect(planRestore(r, 7)).toEqual([{ lotId: 2, points: 100 }]);
    const done = [...r, { ...restore(100, 2, day(200), 7), entryNo: 6 }];
    expect(planRestore(done, 7)).toEqual([]);
  });

  it('top-up chỉ có adjust 0 (điểm đã hết hạn hết) → không trả gì', () => {
    expect(planRestore(rows(earn(300, 1, day(50)), adjust(0, 7)), 7)).toEqual([]);
  });
});

describe('planExpiry', () => {
  it('chỉ trừ phần còn sống của lô đã hết hạn (lô đã redeem một phần)', () => {
    const s = replayLots(
      rows(
        earn(500, 1, day(50)),
        redeem(320, 1, day(50), 7),
        earn(200, 2, day(80)),
        earn(900, 3, day(200)),
      ),
      AS_OF,
    );
    expect(planExpiry(s.lots, AS_OF)).toEqual([
      { lotId: 1, points: 180 },
      { lotId: 2, points: 200 },
    ]);
  });

  it('chạy lại sau khi đã ghi expire → rỗng', () => {
    const s = replayLots(rows(earn(500, 1, day(50)), expire(500, 1, day(50))), AS_OF);
    expect(planExpiry(s.lots, AS_OF)).toEqual([]);
  });

  it('restore vào lô đã hết hạn → lại có phần để expire', () => {
    const s = replayLots(
      rows(earn(500, 1, day(50)), redeem(500, 1, day(50), 7), restore(500, 1, day(50), 7)),
      AS_OF,
    );
    expect(planExpiry(s.lots, AS_OF)).toEqual([{ lotId: 1, points: 500 }]);
  });
});

describe('pointsExpiringBy', () => {
  it('điểm còn sống của các lô hết hạn trong (asOf, until]', () => {
    const s = replayLots(
      rows(
        earn(100, 1, day(50)),
        earn(200, 2, day(110)),
        earn(300, 3, day(130)),
        earn(400, 4, day(131)),
      ),
      AS_OF,
    );
    expect(pointsExpiringBy(s.lots, AS_OF, day(130))).toBe(500);
  });
});

describe('lotsExpiringBy / cửa sổ "sắp hết hạn" (T149, SRS màn hình 15)', () => {
  const DAY_MS = 86_400_000;
  const until = new Date(AS_OF.getTime() + EXPIRING_SOON_DAYS * DAY_MS);

  it('cửa sổ là 30 ngày', () => {
    expect(EXPIRING_SOON_DAYS).toBe(30);
  });

  it('lô hết hạn đúng asOf + 30 ngày được tính; +1 ms, lô đã chết, lô đã tiêu hết thì không', () => {
    const s = replayLots(
      rows(
        earn(100, 1, AS_OF), // chết đúng biên asOf
        earn(200, 2, day(90)), // chết từ trước, chưa có dòng expire
        earn(300, 3, until), // đúng biên → tính
        earn(400, 4, new Date(until.getTime() + 1)), // ngoài cửa sổ
        earn(500, 5, day(105)),
        redeem(500, 5, day(105), 9), // lô trong cửa sổ nhưng đã tiêu hết
        earn(600, 6, day(101)),
        redeem(50, 6, day(101), 9),
      ),
      AS_OF,
    );
    expect(lotsExpiringBy(s.lots, AS_OF, until).map((l) => [l.lotId, l.remaining])).toEqual([
      [6, 550],
      [3, 300],
    ]);
    expect(pointsExpiringBy(s.lots, AS_OF, until)).toBe(850);
  });
});

describe('loyaltyTotals (T149)', () => {
  it('sổ rỗng → 0 / 0', () => {
    expect(loyaltyTotals([])).toEqual({ earned: 0, redeemed: 0 });
  });

  it('earned = Σ earn; redeemed = −Σ redeem − Σ restore (ròng); expire / adjust không tính', () => {
    const r = rows(
      earn(1000, 1, day(150)),
      earn(500, 2, day(90)),
      redeem(600, 1, day(150), 7),
      adjust(0, 7),
      restore(200, 1, day(150), 7),
      expire(500, 2, day(90)),
    );
    expect(loyaltyTotals(r)).toEqual({ earned: 1500, redeemed: 400 });
  });

  it('restore hết phần đã redeem → redeemed = 0', () => {
    const r = rows(
      earn(800, 1, day(150)),
      redeem(600, 1, day(150), 7),
      restore(600, 1, day(150), 7),
    );
    expect(loyaltyTotals(r)).toEqual({ earned: 800, redeemed: 0 });
  });
});

describe('computeQuote (BR-P35)', () => {
  it('ngưỡng 500 điểm còn sống', () => {
    expect(rejected(() => computeQuote(499, 1_000_000))).toBe('below_minimum');
    expect(computeQuote(500, 1_000_000)).toEqual({
      points: 500,
      discountVnd: 5_000,
      amountPaidVnd: 995_000,
    });
  });

  it('dùng tối đa = min(điểm sống, trần 50 %); 1 điểm = 10 VND', () => {
    expect(computeQuote(3_000, 50_000)).toEqual({
      points: 2_500,
      discountVnd: 25_000,
      amountPaidVnd: 25_000,
    });
    expect(computeQuote(1_234, 1_000_000).points).toBe(1_234);
  });

  it('số tiền lẻ: trần làm tròn xuống, giảm không quá 50 %', () => {
    const q = computeQuote(10_000, 50_019);
    expect(q.points).toBe(2_500);
    expect(q.discountVnd * 2).toBeLessThanOrEqual(50_019);
  });

  it('không bắt bội số 100', () => {
    expect(computeQuote(10_000, 1_000_000, 537)).toEqual({
      points: 537,
      discountVnd: 5_370,
      amountPaidVnd: 994_630,
    });
  });

  it('requestedPoints: < 500, > điểm sống, > trần', () => {
    expect(rejected(() => computeQuote(10_000, 1_000_000, 499))).toBe('below_minimum');
    expect(rejected(() => computeQuote(800, 1_000_000, 801))).toBe('insufficient_points');
    expect(rejected(() => computeQuote(3_000, 50_000, 2_501))).toBe('exceeds_cap');
    expect(computeQuote(3_000, 50_000, 2_500).points).toBe(2_500);
  });

  it('trần quá nhỏ để đạt 500 điểm → exceeds_cap', () => {
    expect(rejected(() => computeQuote(10_000, 9_999))).toBe('exceeds_cap');
  });

  it('đầu vào sai', () => {
    for (const a of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(rejected(() => computeQuote(1_000, a))).toBe('invalid_amount');
    }
    for (const p of [0, -500, 500.5]) {
      expect(rejected(() => computeQuote(1_000, 1_000_000, p))).toBe('invalid_points');
    }
  });
});

/** Dòng adjust âm đảo điểm của phiên bị Admin sửa số tiền (T151): mang hạn của đúng một lô. */
const reverse = (points: number, lotId: number, expiresAt: Date) =>
  ({ type: 'adjust', points: -points, lotId, expiresAt, topUpId: null }) as const;

describe('T151-12a — replayLots với adjust âm (đảo điểm phiên bị sửa)', () => {
  it('trừ đúng lô mang hạn của dòng, lô khác không đổi; total và livePoints giảm', () => {
    const state = replayLots(
      rows(earn(100, 1, day(200)), earn(50, 2, day(300)), reverse(30, 2, day(300))),
      AS_OF,
    );
    expect(state.lots.map((l) => [l.lotId, l.earned, l.remaining])).toEqual([
      [1, 100, 100],
      [2, 50, 20],
    ]);
    expect([state.total, state.livePoints]).toEqual([120, 120]);
  });

  it('adjust 0 cũ (D3 ⊕) vẫn hợp lệ cạnh adjust âm', () => {
    const state = replayLots(
      rows(earn(100, 1, day(200)), adjust(0, 7), reverse(40, 1, day(200))),
      AS_OF,
    );
    expect([state.total, state.livePoints]).toEqual([60, 60]);
  });

  it('trừ quá phần còn lại của lô → lot_overdrawn', () => {
    const err = corrupt(() =>
      replayLots(
        rows(earn(10, 1, day(200)), redeem(8, 1, day(200), 3), reverse(5, 1, day(200))),
        AS_OF,
      ),
    );
    expect([err.reason, err.entryNo]).toEqual(['lot_overdrawn', 3]);
  });

  it('hạn không khớp lô earn nào → unknown_lot', () => {
    const err = corrupt(() =>
      replayLots(rows(earn(10, 1, day(200)), { ...reverse(5, 1, day(201)), lotId: null }), AS_OF),
    );
    expect(err.reason).toBe('unknown_lot');
  });

  it('restore sau khi đảo vẫn trong trần earned; hết hạn chỉ còn phần chưa đảo', () => {
    const r = rows(
      earn(100, 1, day(200)),
      redeem(60, 1, day(200), 5),
      reverse(40, 1, day(200)),
      restore(60, 1, day(200), 5),
    );
    expect(replayLots(r, AS_OF).lots[0]!.remaining).toBe(60);
    expect(planExpiry(replayLots(r, day(250)).lots, day(250))).toEqual([{ lotId: 1, points: 60 }]);
  });

  it('expire lúc đóng tài khoản (hạn NULL) sau khi đảo: trừ FIFO phần còn lại', () => {
    const state = replayLots(
      rows(earn(100, 1, day(200)), reverse(30, 1, day(200)), expire(70, null, null)),
      AS_OF,
    );
    expect([state.total, state.livePoints]).toEqual([0, 0]);
  });

  it('loyaltyTotals: earned trừ phần đã đảo, adjust 0 không đổi gì', () => {
    expect(
      loyaltyTotals(rows(earn(100, 1, day(200)), adjust(0, 7), reverse(30, 1, day(200)))),
    ).toEqual({ earned: 70, redeemed: 0 });
  });
});

describe('T151-09a — pointsToReverse (BR-P37, cộng dồn)', () => {
  it.each([
    // [earned, debit, correctedAfter, priorHandled, kỳ vọng, ghi chú]
    [3, 10_000, 5_000, 0, 1, 'lần 1: floor(1,5)'],
    [3, 10_000, 10_000, 1, 2, 'lần 2 cộng dồn: floor(3) − 1 → tổng 3 = earn'],
    [100, 80_000, 80_000, 0, 100, 'sửa hết debit = trừ đủ earn'],
    [100, 80_000, 20_000, 0, 25, 'một phần tư'],
    [100, 80_000, 40_000, 25, 25, 'lần sau trừ phần chênh'],
    [100, 80_000, 40_000, 50, 0, 'đã xử lý vượt (bỏ qua thật) → 0, không âm'],
    [0, 80_000, 80_000, 0, 0, 'phiên không earn'],
    [7, 1, 1, 0, 7, 'debit 1 đồng'],
  ])('earn %i, debit %i, đã sửa %i, trước %i → %i (%s)', (e, d, c, p, want) => {
    expect(pointsToReverse(e, d, c, p)).toBe(want);
  });

  it('tích vượt 2^53 vẫn đúng (BigInt), không vượt earned', () => {
    expect(pointsToReverse(9_000_000_000, 9_000_000_000, 9_000_000_000, 0)).toBe(9_000_000_000);
  });

  it('đầu vào âm / không nguyên → RangeError', () => {
    expect(() => pointsToReverse(-1, 10, 5, 0)).toThrow(RangeError);
    expect(() => pointsToReverse(1, 10, 5.5, 0)).toThrow(RangeError);
  });
});

describe('TC-F06-14 planReversal (T151)', () => {
  const lots = replayLots(
    rows(earn(40, 1, day(150)), earn(50, 2, day(300)), earn(30, 3, day(50))),
    AS_OF,
  ).lots;

  it('lô của phiên trước, thiếu thì FIFO các lô sống khác', () => {
    expect(planReversal(lots, AS_OF, 2, 70)).toEqual({
      parts: [
        { lotId: 2, points: 50 },
        { lotId: 1, points: 20 },
      ],
      shortfall: 0,
    });
  });

  it('bỏ lô đã hết hạn (lô 3); thiếu → shortfall', () => {
    expect(planReversal(lots, AS_OF, 3, 100)).toEqual({
      parts: [
        { lotId: 1, points: 40 },
        { lotId: 2, points: 50 },
      ],
      shortfall: 10,
    });
  });

  it('không biết lô của phiên → FIFO thuần', () => {
    expect(planReversal(lots, AS_OF, null, 10)).toEqual({
      parts: [{ lotId: 1, points: 10 }],
      shortfall: 0,
    });
  });
});
