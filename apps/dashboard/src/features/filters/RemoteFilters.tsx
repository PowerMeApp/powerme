/**
 * "Trạm" and "Trụ" filters of the list screens. They search on the server, so every site and charge
 * point can be found however many there are. A value that comes from the URL gets its name from the
 * item's own route.
 */
import { useState } from 'react';
import type { NetworkChargePoint, OperatorChargePoint } from '@powerme/shared';
import {
  errorMessage,
  useAdminChargePointQuery,
  useAdminNetworkQuery,
  useGetAdminSiteQuery,
  useListAdminSitesQuery,
  useOperatorChargePointQuery,
  useOperatorChargePointsQuery,
  useOperatorSitesQuery,
  useSearchOperatorsQuery,
  type DetailScope,
} from '../../core/api/api';
import { matchesSearch, useDebounced } from '../../core/search/search';
import { RemoteSelect, type RemoteOption } from '../../ui/RemoteSelect';

const PAGE = 20;

/** Typed text, its debounced query, whether the list was opened, and the last pick. */
function useRemoteSearch(value: string) {
  const [text, setText] = useState('');
  const [opened, setOpened] = useState(false);
  const [picked, setPicked] = useState<RemoteOption | null>(null);
  const q = useDebounced(text.trim());
  return {
    q,
    text: text.trim(),
    setText,
    opened,
    open: () => setOpened(true),
    picked: picked?.value === value ? picked : null,
    setPicked,
  };
}

const siteLabel = (s: { site_code?: string; site_name: string }) =>
  [s.site_code, s.site_name].filter(Boolean).join(' · ');

/** Admin: any site, or the sites of `operatorId`. */
export function SiteFilter({
  value,
  onChange,
  operatorId,
  label = 'Trạm',
}: {
  value: string;
  onChange: (siteId: string) => void;
  operatorId?: string;
  label?: string;
}) {
  const s = useRemoteSearch(value);
  const list = useListAdminSitesQuery(
    {
      ...(s.q ? { q: s.q } : {}),
      ...(operatorId ? { operator_id: operatorId } : {}),
      page: 1,
      page_size: PAGE,
    },
    { skip: !s.opened },
  );
  const own = useGetAdminSiteQuery(value, { skip: !value || !!s.picked });
  const selected: RemoteOption | null = !value
    ? null
    : (s.picked ?? {
        value,
        label: own.currentData ? siteLabel(own.currentData) : `Trạm #${value}`,
      });
  const pending = s.text !== s.q || list.isFetching;
  return (
    <RemoteSelect
      label={label}
      selected={selected}
      onChange={(o) => {
        s.setPicked(o);
        onChange(o?.value ?? '');
      }}
      options={
        pending
          ? undefined
          : list.currentData?.items.map((x) => ({
              value: x.site_id,
              label: siteLabel(x),
              ...(x.address ? { detail: x.address } : {}),
            }))
      }
      total={list.currentData?.total ?? 0}
      query={s.text}
      onQuery={s.setText}
      onOpen={s.open}
      loading={pending}
      error={list.error ? errorMessage(list.error) : undefined}
      maxLength={48}
    />
  );
}

/**
 * T246: Operator — one of the account's assigned stations (the list is small and already loaded,
 * so it is searched here: code, name or address, accents ignored). Empty = every assigned station.
 * Hidden when the account has a single station.
 */
export function OperatorSiteFilter({
  value,
  onChange,
  label = 'Trạm',
}: {
  value: string;
  onChange: (siteId: string) => void;
  label?: string;
}) {
  const [text, setText] = useState('');
  const sites = useOperatorSitesQuery();
  const all = sites.data?.items ?? [];
  if (all.length < 2 && !value) return null;
  const option = (x: (typeof all)[number]): RemoteOption => ({
    value: x.id,
    label: siteLabel(x),
    ...(x.address ? { detail: x.address } : {}),
  });
  const found = all.filter((x) => matchesSearch(text, [x.site_code, x.site_name, x.address]));
  const current = all.find((x) => x.id === value);
  return (
    <RemoteSelect
      label={label}
      placeholder="Tất cả trạm"
      selected={value ? (current ? option(current) : { value, label: `Trạm #${value}` }) : null}
      onChange={(o) => onChange(o?.value ?? '')}
      options={sites.isLoading ? undefined : found.map(option)}
      total={found.length}
      query={text}
      onQuery={setText}
      onOpen={() => {}}
      loading={sites.isLoading}
      error={sites.error ? errorMessage(sites.error) : undefined}
      maxLength={48}
    />
  );
}

/** Admin: any Operator of the platform (searched by legal name or tax code). */
export function OperatorFilter({
  value,
  onChange,
  label = 'Đơn vị vận hành',
}: {
  value: string;
  onChange: (operatorId: string) => void;
  label?: string;
}) {
  const s = useRemoteSearch(value);
  const list = useSearchOperatorsQuery(
    { ...(s.q ? { q: s.q } : {}), page: 1, page_size: PAGE },
    { skip: !s.opened },
  );
  // No single-Operator route: a value from the URL shows its id until it is picked again.
  const selected: RemoteOption | null = !value
    ? null
    : (s.picked ?? { value, label: `Đơn vị #${value}` });
  const pending = s.text !== s.q || list.isFetching;
  return (
    <RemoteSelect
      label={label}
      selected={selected}
      onChange={(o) => {
        s.setPicked(o);
        onChange(o?.value ?? '');
      }}
      options={
        pending
          ? undefined
          : list.currentData?.items.map((o) => ({
              value: o.id,
              label: o.legal_name,
              detail: `MST ${o.tax_code}`,
            }))
      }
      total={list.currentData?.total ?? 0}
      query={s.text}
      onQuery={s.setText}
      onOpen={s.open}
      loading={pending}
      error={list.error ? errorMessage(list.error) : undefined}
      maxLength={100}
    />
  );
}

const cpLabel = (c: { serial_number: string; display_code?: string | null }) =>
  c.display_code ?? c.serial_number;

/** Operator: charge points of the own site. Admin: any charge point, or those of `siteId`. */
export function ChargePointFilter({
  scope,
  siteId,
  value,
  onChange,
  label = 'Trụ',
}: {
  scope: DetailScope;
  siteId?: string;
  value: string;
  onChange: (chargePointId: string) => void;
  label?: string;
}) {
  const admin = scope === 'admin';
  const s = useRemoteSearch(value);
  const operatorList = useOperatorChargePointsQuery(
    {
      page: 1,
      pageSize: PAGE,
      ...(s.q ? { chargePointQ: s.q } : {}),
      ...(siteId ? { siteId } : {}),
    },
    { skip: admin || !s.opened },
  );
  const adminList = useAdminNetworkQuery(
    {
      page: 1,
      pageSize: PAGE,
      ...(s.q ? { charge_point_q: s.q } : {}),
      ...(siteId ? { site_id: siteId } : {}),
    },
    { skip: !admin || !s.opened },
  );
  const list = admin ? adminList : operatorList;
  const items: readonly (NetworkChargePoint | OperatorChargePoint)[] | undefined =
    list.currentData?.items;
  const own = useChargePointById(scope, s.picked ? '' : value);
  const selected: RemoteOption | null = !value
    ? null
    : (s.picked ?? { value, label: own ? cpLabel(own) : `Trụ #${value}` });
  const pending = s.text !== s.q || list.isFetching;
  return (
    <RemoteSelect
      label={label}
      selected={selected}
      onChange={(o) => {
        s.setPicked(o);
        onChange(o?.value ?? '');
      }}
      options={
        pending
          ? undefined
          : items?.map((c) => ({
              value: c.id,
              label: cpLabel(c),
              ...(c.display_code ? { detail: c.serial_number } : {}),
            }))
      }
      total={list.currentData?.total ?? 0}
      query={s.text}
      onQuery={s.setText}
      onOpen={s.open}
      loading={pending}
      error={list.error ? errorMessage(list.error) : undefined}
    />
  );
}

/** One charge point (with its guns) in the caller's scope; undefined while unknown. '' = none. */
export function useChargePointById(scope: DetailScope, id: string) {
  const admin = scope === 'admin';
  const op = useOperatorChargePointQuery(id, { skip: admin || !id });
  const ad = useAdminChargePointQuery(id, { skip: !admin || !id });
  return id ? (admin ? ad : op).currentData : undefined;
}
