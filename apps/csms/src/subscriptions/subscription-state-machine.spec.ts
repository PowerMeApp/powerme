import { InvalidTransition } from '../billing/invalid-transition.js';
import {
  applySubscriptionEvent,
  SUBSCRIPTION_EVENTS,
  SUBSCRIPTION_STATUSES,
} from './subscription-state-machine.js';

describe('STM-12 gói thành viên', () => {
  const ALLOWED: Record<string, string> = {
    'active RENEW': 'active',
    'active CANCEL': 'cancel_scheduled',
    'active EXPIRE': 'expired',
    'active SWITCH': 'expired',
    'cancel_scheduled EXPIRE': 'expired',
    'cancel_scheduled SWITCH': 'expired',
  };
  const PAIRS = SUBSCRIPTION_STATUSES.flatMap((s) =>
    SUBSCRIPTION_EVENTS.map((e) => [s, e] as const),
  );

  it.each(PAIRS)('%s --%s-->', (from, event) => {
    const to = ALLOWED[`${from} ${event}`];
    if (to) expect(applySubscriptionEvent(from, event)).toBe(to);
    else expect(() => applySubscriptionEvent(from, event)).toThrow(InvalidTransition);
  });
});
