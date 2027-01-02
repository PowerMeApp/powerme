/**
 * T210c: who is looking at "Bảng giá & khuyến mãi". The Admin works on the platform's Operator
 * (`useSoleOperator`) through admin/v1/operators/{id}/…: the company default and every site. An
 * Operator account works through operator/v1/…: one of its assigned stations at a time (T246: the
 * `site` URL parameter, else the first one), and reads the default.
 */
import { useSearchParams } from 'react-router';
import { useOperatorSitesQuery } from '../../core/api/api';
import { useSoleOperator } from '../operators/useSoleOperator';

export type PricingRole = 'admin' | 'operator';

export interface PricingScope {
  role: PricingRole;
  /** Path prefix of the pages: /admin or /operator. */
  base: '/admin' | '/operator';
  /** Admin: the Operator in the API path. Operator account: undefined (its own route). */
  operatorId?: string;
  /** Operator account: the station shown (the `site` URL parameter, else the first assigned). */
  ownSite?: { id: string; label: string };
  /** Operator account: every assigned station, to pick from. */
  ownSites?: { id: string; label: string }[];
  loading: boolean;
  /** Nothing to work on: no active Operator (Admin) or no site assigned (Operator). */
  missing: string | null;
}

export function usePricingScope(role: PricingRole): PricingScope {
  const sole = useSoleOperator({ skip: role !== 'admin' });
  const sites = useOperatorSitesQuery(undefined, { skip: role === 'admin' });
  const [params] = useSearchParams();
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
  const own = (sites.data?.items ?? []).map((s) => ({
    id: s.id,
    label: `${s.site_code} · ${s.site_name}`,
  }));
  const site = own.find((s) => s.id === params.get('site')) ?? own[0];
  return {
    role,
    base: '/operator',
    ...(site ? { ownSite: site } : {}),
    ownSites: own,
    loading: sites.isLoading,
    missing:
      !sites.isLoading && !site
        ? 'Tài khoản chưa được giao trạm nên chưa xem được bảng giá.'
        : null,
  };
}
