/**
 * PowerMe runs the network for one operating company (01/12/2026): Admin screens no longer pick an
 * Operator. The CSMS still keeps `operator_id` on sites and staff, so new sites and staff go to the
 * platform's Operator: the only active one, or, if test data added more, the oldest active one.
 */
import type { PlatformOperator } from '@powerme/shared';
import { useAdminOperatorsQuery } from '../../core/api/api';

export function soleOperator(items: readonly PlatformOperator[] | undefined) {
  const active = (items ?? []).filter((o) => o.status === 'active');
  return active.sort((a, b) => Number(a.id) - Number(b.id))[0] ?? null;
}

/** `skip`: an Operator account on a shared page (T210c) never calls the Admin route. */
export function useSoleOperator({ skip = false }: { skip?: boolean } = {}) {
  const q = useAdminOperatorsQuery(undefined, { skip });
  return {
    operator: soleOperator(q.data?.items),
    isLoading: q.isLoading,
    /** Loaded, and there is no active Operator to attach to. */
    missing: !!q.data && !soleOperator(q.data.items),
  };
}
