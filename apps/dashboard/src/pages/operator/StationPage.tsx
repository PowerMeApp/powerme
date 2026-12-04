/**
 * Station page (FE-07; detail page outside SRS Table 5, reached from screens 18, 20 and 25):
 * one Charging Station of the signed-in staff's Operator — its charge points with live status
 * (same data and rules as screen 18: GET /api/operator/v1/charge-points?site_id=, polled every
 * 5 s), each linking to its own page (screen 20), and the station's revenue (T108). T173: the
 * station's details come from the Operator's station list (GET /operator/v1/sites), so a station
 * without charge points opens too; one of another Operator is "not found". The only
 * search is in the revenue filters below (Nghĩa 20/11); the charge point list always shows all.
 * T224: the shared tabs; the Operator suspends / resumes its own station and sees its account.
 */
import { Anchor, Loader } from '@mantine/core';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useOperatorChargePointsQuery,
  useOperatorMeQuery,
  useOperatorSitesQuery,
} from '../../core/api/api';
import { StationView } from '../../features/sites/StationView';
import { Notice } from '../../ui/Notice';
import { LIST_POLL_MS } from './ChargePointListPage';

/** Contract maximum page size: a station has far fewer charge points. */
const STATION_PAGE_SIZE = 100;
const CRUMBS = [{ label: 'Trạm & trụ' }];

export function AssignedStationRedirect() {
  const { data } = useOperatorMeQuery();
  const { search } = useLocation();
  if (!data?.site_id) return <Navigate to="/operator" replace />;
  return <Navigate to={{ pathname: `/operator/stations/${data.site_id}`, search }} replace />;
}

export function StationPage() {
  const { id = '' } = useParams();
  const { data: me } = useOperatorMeQuery();
  const ownSite = me?.site_id === id;
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    { page: 1, siteId: id, pageSize: STATION_PAGE_SIZE },
    { skip: !ownSite, pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );
  // T173: the station comes from the Operator's station list, so one without charge points opens too.
  const sites = useOperatorSitesQuery(undefined, { skip: !ownSite });
  const site = sites.data?.items.find((s) => s.id === id);

  if (isLoading || sites.isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{errorMessage(error)}</Notice>;
  if (sites.error && !sites.data) return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  if (!site || !ownSite)
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy trạm sạc này trong phạm vi tài khoản của bạn.
        </Notice>
        <Anchor component={Link} to="/operator/stations">
          Về trạm được giao
        </Anchor>
      </>
    );

  return (
    <StationView
      scope="operator"
      siteId={id}
      site={site}
      chargePoints={data?.items ?? []}
      crumbs={CRUMBS}
      chargePointHref={(cpId) => `/operator/charge-points/${cpId}`}
      pricingHref="/operator/pricing"
      infoRows={[
        [
          'Tài khoản Operator',
          me ? `${me.email} · ${me.full_name}` : <span className="muted">—</span>,
        ],
      ]}
      emptyText="Trạm chưa có trụ sạc nào. Trụ hiện ở đây sau khi được kích hoạt."
    />
  );
}
