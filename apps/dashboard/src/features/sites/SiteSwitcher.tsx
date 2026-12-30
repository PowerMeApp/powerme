/**
 * T246 (T270, BR-P61–P64): an Operator account can run several stations. Every Operator screen works
 * on one of them at a time: the "current station" the CSMS reports in GET /operator/v1/me
 * (`site_id`). The picker in the top bar changes it; the choice is kept with the session and sent
 * as `X-Site-Id` on every request (core/api/api.ts). Switching drops every cached answer, since
 * most Operator queries carry no site parameter.
 */
import { Select, Text } from '@mantine/core';
import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, useOperatorSitesQuery } from '../../core/api/api';
import { siteSelected } from '../../core/auth/authSlice';
import { useAppDispatch } from '../../core/store/store';

/** Makes `siteId` the current station (null = the CSMS default) and reloads every query. */
export function useSwitchSite() {
  const dispatch = useAppDispatch();
  return useCallback(
    (siteId: string | null) => {
      dispatch(siteSelected(siteId));
      dispatch(api.util.resetApiState());
    },
    [dispatch],
  );
}

/**
 * Where to go after switching to `siteId`: a station page follows the new station; any other detail
 * page (a charge point, session, fault… of the old station) goes back to its list.
 */
export function pathAfterSwitch(pathname: string, siteId: string): string | null {
  if (/^\/operator\/stations\/[^/]+/.test(pathname)) return `/operator/stations/${siteId}`;
  const detail = /^(\/operator\/[^/]+)\/[^/]+/.exec(pathname);
  return detail ? detail[1]! : null;
}

/** Top-bar picker of the current station; plain text when the account has only one. */
export function SiteSwitcher({ current }: { current: string }) {
  const switchSite = useSwitchSite();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data } = useOperatorSitesQuery();
  const sites = data?.items ?? [];
  const site = sites.find((s) => s.id === current);
  if (sites.length < 2)
    return site ? (
      <Text size="sm" className="site-current" visibleFrom="sm">
        {site.site_code} · {site.site_name}
      </Text>
    ) : null;
  return (
    <Select
      aria-label="Trạm đang làm việc"
      size="sm"
      w={260}
      searchable
      allowDeselect={false}
      checkIconPosition="right"
      value={current}
      data={sites.map((s) => ({ value: s.id, label: `${s.site_code} · ${s.site_name}` }))}
      onChange={(id) => {
        if (!id || id === current) return;
        const next = pathAfterSwitch(pathname, id);
        if (next) void navigate(next);
        switchSite(id);
      }}
      comboboxProps={{ withinPortal: true }}
    />
  );
}
