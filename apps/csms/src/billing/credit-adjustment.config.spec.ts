import {
  DEFAULT_APPROVAL_THRESHOLD_VND,
  loadCreditAdjustmentConfig,
} from './credit-adjustment.config.js';

const KEY = 'CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND';

describe('loadCreditAdjustmentConfig (T233)', () => {
  it('T233-CFG-01 thiếu / rỗng → 500.000', () => {
    expect(DEFAULT_APPROVAL_THRESHOLD_VND).toBe(500_000);
    expect(loadCreditAdjustmentConfig({})).toEqual({ approvalThresholdVnd: 500_000 });
    expect(loadCreditAdjustmentConfig({ [KEY]: '' })).toEqual({ approvalThresholdVnd: 500_000 });
  });

  it('T233-CFG-02 số nguyên hợp lệ', () => {
    expect(loadCreditAdjustmentConfig({ [KEY]: '1' })).toEqual({ approvalThresholdVnd: 1 });
    expect(loadCreditAdjustmentConfig({ [KEY]: '2000000' })).toEqual({
      approvalThresholdVnd: 2_000_000,
    });
  });

  it.each(['0', '-1', '1.5', 'abc', ' 100', '1e6', '1000000000001'])(
    'T233-CFG-03 giá trị sai %p → ném lúc khởi động',
    (v) => {
      expect(() => loadCreditAdjustmentConfig({ [KEY]: v })).toThrow(
        /^invalid_credit_adjustment_config: CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND/,
      );
    },
  );
});
