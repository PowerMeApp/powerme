/** T233 — a credit adjustment as the CSMS returns it (applied, below the threshold). */
import type { CreditAdjustment } from '@powerme/shared';

const AT = '2026-12-04T03:00:00.000Z';

export const adjustment = (over: Partial<CreditAdjustment> = {}): CreditAdjustment => ({
  id: '7',
  driver: { id: '42', full_name: 'Nguyễn Thị Lan', email: 'lan@powerme.test' },
  amount_vnd: -50_000,
  reason_code: 'correction',
  note: 'Trừ lại khoản cộng nhầm hôm qua',
  status: 'applied',
  created_by: { id: '1', email: 'admin@powerme.test' },
  created_at: AT,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  credit_transaction_id: '900',
  balance_after_vnd: 150_000,
  ...over,
});
