/**
 * Admin station page (T173, under "Trạm & trụ" › "Trạm sạc"): the same page as the operator's
 * station page (StationView: details, charge points with live status, the station's revenue),
 * plus open faults per charge point, counts by model and "Thêm trụ". Charge points come from
 * GET /api/admin/v1/network/charge-points?site_id= (polled like screen 31), revenue from
 * GET /api/admin/v1/revenue?site_id=.
 * T210: the site's Operator account, with "Gắn tài khoản Operator" / "Đổi tài khoản" (admin only:
 * the row goes through `infoRows`, so the operator's station page is unchanged).
 * T224: the site comes from GET /api/admin/v1/sites/{id} (the list is paged on the server); the
 * page has the shared tabs, charge point rows link to /admin/charge-points/{id}.
 */
import { Anchor, Button, Loader } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { ProvisionSiteResult } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { errorMessage, useAdminNetworkQuery, useGetAdminSiteQuery } from '../../core/api/api';
import { modelsSummary } from '../../features/sites/format';
import { SiteAccountInfo } from '../../features/sites/OperatorAccount';
import { AddChargePointsDialog, ProvisionResultDialog } from '../../features/sites/SiteDialogs';
import { StationView } from '../../features/sites/StationView';
import { Notice } from '../../ui/Notice';
import { NETWORK_POLL_MS } from './NetworkMonitorPage';

/** Contract maximum page size: a station has far fewer charge points. */
const STATION_PAGE_SIZE = 100;
const CRUMBS = [{ label: 'Trạm & trụ' }, { label: 'Trạm sạc', to: '/admin/sites' }];

export function AdminSitePage() {
  const { id = '' } = useParams();
  const sites = useGetAdminSiteQuery(id, { skip: !/^[1-9][0-9]{0,15}$/.test(id) });
  const site = sites.data?.site_id === id ? sites.data : undefined;
  const network = useAdminNetworkQuery(
    { page: 1, site_id: id, pageSize: STATION_PAGE_SIZE },
    { skip: !site, pollingInterval: NETWORK_POLL_MS, skipPollingIfUnfocused: true },
  );
  const [adding, setAdding] = useState(false);
  const [result, setResult] = useState<ProvisionSiteResult | null>(null);

  if (sites.isLoading || (site && network.isLoading))
    return <Loader size="sm" aria-label="Đang tải…" />;
  if (sites.error && !sites.data && (sites.error as { status?: unknown }).status !== 404)
    return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  if (!site)
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy trạm sạc này.
        </Notice>
        <Anchor component={Link} to="/admin/sites">
          ← Danh sách trạm sạc
        </Anchor>
      </>
    );

  return (
    <>
      <StationView
        scope="admin"
        siteId={id}
        site={site}
        operatorId={site.operator_id}
        chargePoints={network.data?.items ?? []}
        crumbs={CRUMBS}
        chargePointHref={(cpId) => `/admin/charge-points/${cpId}`}
        // T226: màn Giá của Admin chưa có route; thêm pricingHref khi có.
        actions={
          <Button
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => setAdding(true)}
          >
            Thêm trụ
          </Button>
        }
        infoRows={[
          [
            'Theo vòng đời',
            `${site.in_service} hoạt động · ${site.awaiting_connection} chờ kết nối`,
          ],
          ['Model', site.models.length ? modelsSummary(site.models) : '—'],
          ['Tài khoản Operator', <SiteAccountInfo key="account" site={site} />],
        ]}
        emptyText="Trạm chưa có trụ đang vận hành. Trụ mới đăng ký hiện ở đây sau khi được kích hoạt."
      />
      {adding && (
        <AddChargePointsDialog
          site={site}
          onDone={(r) => {
            setAdding(false);
            setResult(r);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {result && <ProvisionResultDialog result={result} onClose={() => setResult(null)} />}
    </>
  );
}
