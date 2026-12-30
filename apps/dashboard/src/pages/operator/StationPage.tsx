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
import { Anchor, Badge, Loader, Table } from '@mantine/core';
import { useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useOperatorChargePointsQuery,
  useOperatorMeQuery,
  useOperatorSitesQuery,
} from '../../core/api/api';
import { usePage } from '../../features/payments/PaymentTabs';
import { useSwitchSite } from '../../features/sites/SiteSwitcher';
import { StationView } from '../../features/sites/StationView';
import { PageHeader } from '../../ui/PageHeader';
import { Notice } from '../../ui/Notice';
import { LIST_POLL_MS } from './ChargePointListPage';

const CRUMBS = [{ label: 'Trạm & trụ' }];

/**
 * T246: "Trạm sạc" of the menu. One station → its page (as before); several → the list of the
 * stations assigned to the account, the current one marked, each name opening its page.
 */
export function AssignedStationRedirect() {
  const { data } = useOperatorMeQuery();
  const sites = useOperatorSitesQuery(undefined, { skip: !data?.site_id });
  const { search } = useLocation();
  if (!data?.site_id) return <Navigate to="/operator" replace />;
  if (sites.isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  const items = sites.data?.items ?? [];
  if (items.length < 2)
    return <Navigate to={{ pathname: `/operator/stations/${data.site_id}`, search }} replace />;
  return (
    <>
      <Breadcrumbs items={[...CRUMBS, { label: 'Trạm sạc' }]} />
      <PageHeader
        title="Trạm được giao"
        subtitle={`${items.length} trạm. Chọn tên trạm để mở; trạm đang làm việc đổi theo trạm bạn mở.`}
      />
      <Table className="data-table" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Trạm</Table.Th>
            <Table.Th>Địa chỉ</Table.Th>
            <Table.Th>Trạng thái</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((s) => (
            <Table.Tr key={s.id}>
              <Table.Td>
                <Link className="cell-title" to={`/operator/stations/${s.id}`}>
                  {s.site_code} · {s.site_name}
                </Link>
                {s.id === data.site_id && (
                  <Badge ml="xs" size="sm" variant="light">
                    Đang làm việc
                  </Badge>
                )}
              </Table.Td>
              <Table.Td>{s.address ?? <span className="muted">—</span>}</Table.Td>
              <Table.Td>{s.status === 'suspended' ? 'Tạm ngưng' : 'Hoạt động'}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </>
  );
}

export function StationPage() {
  const { id = '' } = useParams();
  const { data: me } = useOperatorMeQuery();
  // T173: the station comes from the Operator's station list, so one without charge points opens too.
  const sites = useOperatorSitesQuery();
  const site = sites.data?.items.find((s) => s.id === id);
  const ownSite = me?.site_id === id;
  // T246: opening another assigned station makes it the current one (links from lists, revenue…).
  const switchSite = useSwitchSite();
  const other = Boolean(site && me?.site_id && !ownSite);
  useEffect(() => {
    if (other) switchSite(id);
  }, [other, id, switchSite]);
  const [page, setPage] = usePage({ id });
  const { data, error, isLoading } = useOperatorChargePointsQuery(
    { page, siteId: id },
    { skip: !ownSite, pollingInterval: LIST_POLL_MS, skipPollingIfUnfocused: true },
  );

  if (other) return <Loader size="sm" aria-label="Đang chuyển trạm…" />;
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
      chargePoints={data}
      onPage={setPage}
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
