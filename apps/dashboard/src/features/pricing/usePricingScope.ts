/**
 * T210c: who is looking at "Bảng giá & khuyến mãi". The Admin works on the platform's Operator
 * (`useSoleOperator`) through admin/v1/operators/{id}/…: the company default and every site. An
 * Operator account works through operator/v1/…: its own site (from `/me`), and reads the default.
 */
import { useOperatorMeQuery } from '../../core/api/api';
import { useSoleOperator } from '../operators/useSoleOperator';

export type PricingRole = 'admin' | 'operator';

export interface PricingScope {
  role: PricingRole;
  /** Path prefix of the pages: /admin or /operator. */
  base: '/admin' | '/operator';
  /** Admin: the Operator in the API path. Operator account: undefined (its own route). */
  operatorId?: string;
  /** Operator account: its site. */
  ownSite?: { id: string; label: string };
  loading: boolean;
  /** Nothing to work on: no active Operator (Admin) or no site assigned (Operator). */
  missing: string | null;
}

export function usePricingScope(role: PricingRole): PricingScope {
  const sole = useSoleOperator({ skip: role !== 'admin' });
  const me = useOperatorMeQuery(undefined, { skip: role === 'admin' });
  if (role === 'admin')
    return {
      role,
      base: '/admin',
      ...(sole.operator ? { operatorId: sole.operator.id } : {}),
      loading: sole.isLoading,
      missing:
        sole.missing || (!sole.isLoading && !sole.operator)
          ? 'Chưa có đơn vị vận hành đang hoạt động để đặt giá.'
          : null,
    };
  const site = me.data?.site_id
    ? {
        id: me.data.site_id,
        label: `${me.data.site_code ?? ''} · ${me.data.site_name ?? ''}`,
      }
    : undefined;
  return {
    role,
    base: '/operator',
    ...(site ? { ownSite: site } : {}),
    loading: me.isLoading,
    missing:
      !me.isLoading && !site ? 'Tài khoản chưa được giao trạm nên chưa xem được bảng giá.' : null,
  };
}
