/**
 * Station page (FE-07; detail page outside SRS Table 5, reached from screens 18, 20 and 25):
 * one Charging Station of the signed-in staff's Operator — its charge points with live status
 * (same data and rules as screen 18: GET /api/operator/v1/charge-points?site_id=, polled every
 * 5 s), each linking to its own page (screen 20), and the station's revenue (T108). T173: the
 * station's details come from the Operator's station list (GET /operator/v1/sites), so a station
 * without charge points opens too; one of another Operator is "not found". The only
 * search is in the revenue filters below (Nghĩa 20/11); the charge point list always shows all.
 */
import { Anchor, Loader } from '@mantine/core';
import { Link, useParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useOperatorChargePointsQuery,
  useOperatorSitesQuery,
} from '../../core/api/api';
import { StationView } from '../../features/sites/StationView';
import { Notice } from '../../ui/Notice';
import { LIST_POLL_MS } from './ChargePointListPage';

/** Contract maximum page size: a station has far fewer charge points. */
const STATION_PAGE_SIZE = 100;
const CRUMBS = [{ label: 'Trạm & trụ' }, { label: 'Trạm sạc', to: '/operator/stations' }];

export function StationPage() {
  const { id = '' } = useParams();
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    { page: 1, siteId: id, pageSize: STATION_PAGE_SIZE },
    { pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );
  // T173: the station comes from the Operator's station list, so one without charge points opens too.
  const sites = useOperatorSitesQuery();
  const site = sites.data?.items.find((s) => s.id === id);

  if (isLoading || sites.isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{errorMessage(error)}</Notice>;
  if (sites.error && !sites.data) return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  if (!site)
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy trạm sạc này trong các trạm của đơn vị vận hành.
        </Notice>
        <Anchor component={Link} to="/operator/stations">
          ← Danh sách trạm sạc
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
      emptyText="Trạm chưa có trụ sạc nào. Trụ hiện ở đây sau khi được kích hoạt."
    />
  );
}
