import {
  CREDIT_ADJUSTMENT_EVENTS,
  CREDIT_ADJUSTMENT_STATUSES,
  CreditAdjustmentStateMachine,
  requiresApproval,
} from './credit-adjustment-state-machine.js';
import { InvalidTransition } from './invalid-transition.js';

describe('CreditAdjustmentStateMachine (T233)', () => {
  const stm = new CreditAdjustmentStateMachine();

  it('T233-SM-01 #1 / #2: tạo dưới ngưỡng → applied, trên ngưỡng → pending_approval', () => {
    expect(stm.initial(false)).toEqual({ to: 'applied', no: '#1' });
    expect(stm.initial(true)).toEqual({ to: 'pending_approval', no: '#2' });
  });

  it('T233-SM-02 #3 / #4: pending_approval → applied (APPROVE) / rejected (REJECT)', () => {
    expect(stm.apply('pending_approval', 'APPROVE')).toEqual({ to: 'applied', no: '#3' });
    expect(stm.apply('pending_approval', 'REJECT')).toEqual({ to: 'rejected', no: '#4' });
  });

  it('T233-SM-03 6 cặp: 2 được nhận, 4 ném InvalidTransition (applied / rejected là cuối)', () => {
    let ok = 0;
    let refused = 0;
    for (const from of CREDIT_ADJUSTMENT_STATUSES)
      for (const event of CREDIT_ADJUSTMENT_EVENTS) {
        try {
          stm.apply(from, event);
          ok++;
        } catch (e) {
          expect(e).toBeInstanceOf(InvalidTransition);
          expect((e as InvalidTransition).from).toBe(from);
          refused++;
        }
      }
    expect([ok, refused]).toEqual([2, 4]);
  });

  it('T233-SM-04 ngưỡng so sánh nghiêm ngặt theo trị tuyệt đối', () => {
    expect(requiresApproval(500_000, 500_000)).toBe(false);
    expect(requiresApproval(-500_000, 500_000)).toBe(false);
    expect(requiresApproval(500_001, 500_000)).toBe(true);
    expect(requiresApproval(-500_001, 500_000)).toBe(true);
  });
});
