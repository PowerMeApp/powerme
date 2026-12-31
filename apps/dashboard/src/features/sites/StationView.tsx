import { StationPricingCard } from '../pricing/StationPricingCard';
/**
 * Body of a station page, shared by the operator (FE-07) and admin (T173) station pages: the
 * header with how many charge points are connected, then T224 tabs (DetailTabs, `?tab=`):
 *   Thông tin          details, status with "Tạm ngừng" / "Hoạt động lại", the Operator account
 *   Trụ sạc            charge points with live status and guns, each linking to its page (admin
 *                      rows also show open faults)
 *   Phiên sạc · Sự cố · Bảng giá · Doanh thu (RevenueReportView, this station only)
 *   Lịch sử trạng thái
 *   (Admin adds "Lịch sử gán" through `extraTabs`)
 * Permissions differ only by `scope` (which API prefix). The pages fetch the site and charge points.
 */
import { SimpleGrid, Table } from '@mantine/core';
import type { SiteStatus } from '@powerme/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { NetworkChargePoint, OperatorChargePoint } from '@powerme/shared';
import type { RevenueScope } from '../../core/api/api';
import { CountBadge } from '../../components/CountBadge';
import { ConnectorList, isOffline, OnlineCell } from '../chargePoints/ConnectorList';
import { LIFECYCLE, useNow } from '../chargePoints/format';

import { RevenueReportView } from '../revenue/RevenueReportView';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { DetailTabs, type DetailTab } from '../../ui/DetailTabs';
import { PageHeader } from '../../ui/PageHeader';
import { Pager } from '../../ui/Pager';
import { serverPage } from '../payments/format';
import { StatusBadge } from '../../ui/StatusBadge';
import type { Crumb } from '../../components/Breadcrumbs';
import { SiteInfoCard, type SiteInfo } from './SiteInfoCard';
import { SiteStatusBadge, SiteStatusControl } from './SiteStatus';
import { SiteFaultsTab, SiteHistoryTab, SiteSessionsTab, SiteTariffTab } from './SiteTabs';

const SEVERITY = { critical: 'Nghiêm trọng', major: 'Nặng', minor: 'Nhẹ', none: 'Không rõ' };

export function StationView({
  scope,
  siteId,
  site,
  chargePoints: list,
  onPage,
  crumbs,
  actions,
  infoRows = [],
  operatorId,
  chargePointHref,
  pricingHref,
  emptyText,
  statusControl = true,
  extraTabs = [],
}: {
  scope: RevenueScope;
  siteId: string;
  site: SiteInfo & { site_name: string; status: SiteStatus };
  /** Admin: the station's Operator (its tariff is read per Operator). */
  operatorId?: string | undefined;
  /** One page of the station's charge points; `total` and `online` cover all of them. */
  chargePoints:
    | {
        items: (OperatorChargePoint & Partial<Pick<NetworkChargePoint, 'open_faults'>>)[];
        total: number;
        online: number;
        page: number;
        page_size: number;
      }
    | undefined;
  onPage: (page: number) => void;
  /** Breadcrumbs above the station's own name. */
  crumbs: Crumb[];
  actions?: ReactNode;
  /** More rows of the "Thông tin" tile after the common ones. */
  infoRows?: [string, ReactNode][];
  /** The charge point's own page (operator screen 20, admin charge point page). */
  chargePointHref: (id: string) => string;
  /** The Pricing screen, linked from the "Bảng giá" tab. */
  pricingHref?: string | undefined;
  emptyText: string;
  /** "Tạm ngừng" / "Hoạt động lại" beside the status; false when the header has it (Admin). */
  statusControl?: boolean;
  /** Tabs after the shared ones (Admin: "Lịch sử gán"). */
  extraTabs?: DetailTab[];
}) {
  const now = useNow();
  const chargePoints = list?.items ?? [];
  const total = list?.total ?? 0;
  const online = list?.online ?? 0;
  const pager = list ? serverPage(list) : undefined;
  const withFaults = chargePoints.some((cp) => cp.open_faults);

  const chargePointTable = (
    <>
      {total === 0 ? (
        <EmptyState>{emptyText}</EmptyState>
      ) : (
        <DataTable
          minWidth={680}
          footer={
            pager && pager.pages > 1 ? (
              <Pager label="Phân trang trụ sạc" {...pager} onPage={onPage} />
            ) : undefined
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Trụ sạc</Table.Th>
              <Table.Th scope="col">Vòng đời</Table.Th>
              <Table.Th scope="col">Kết nối</Table.Th>
              <Table.Th scope="col">Súng</Table.Th>
              {withFaults && <Table.Th scope="col">Sự cố đang mở</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {chargePoints.map((cp) => {
              const name = cp.display_code ?? cp.serial_number;
              const faults = cp.open_faults;
              return (
                <Table.Tr
                  key={cp.id}
                  aria-label={`Trụ sạc ${name}`}
                  data-tone={
                    faults && faults.total > 0 && faults.top_severity
                      ? faults.top_severity
                      : isOffline(cp)
                        ? 'muted'
                        : undefined
                  }
                >
                  <Table.Td>
                    <Link className="cell-title" to={chargePointHref(cp.id)}>
                      {name}
                    </Link>
                    <div className="muted small">
                      {cp.serial_number}
                      {cp.model ? ` · ${cp.model}` : ''}
                    </div>
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge>{LIFECYCLE[cp.lifecycle]}</StatusBadge>
                  </Table.Td>
                  <Table.Td className="nowrap">
                    <OnlineCell cp={cp} now={now} />
                  </Table.Td>
                  <Table.Td>
                    <ConnectorList cp={cp} />
                  </Table.Td>
                  {withFaults && (
                    <Table.Td className="nowrap">
                      {faults && faults.total > 0 && faults.top_severity ? (
                        <>
                          <StatusBadge
                            tone={faults.top_severity}
                            variant={faults.top_severity === 'critical' ? 'filled' : 'light'}
                          >
                            {SEVERITY[faults.top_severity]}
                          </StatusBadge>{' '}
                          <CountBadge count={faults.total} label="sự cố đang mở" />
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
  return (
    <>
      <PageHeader
        crumbs={[...crumbs, { label: site.site_name }]}
        title={site.site_name}
        subtitle={
          <>
            Trạm sạc {site.site_code} · {online}/{total} trụ sạc đang kết nối ·{' '}
            <SiteStatusBadge status={site.status} />
          </>
        }
        actions={actions}
      />
      <DetailTabs
        label="Trang trạm sạc"
        tabs={[
          {
            value: 'info',
            label: 'Thông tin',
            content: (
              <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                <SiteInfoCard
                  site={site}
                  extra={[
                    [
                      'Trạng thái',
                      statusControl ? (
                        <SiteStatusControl
                          key="status"
                          scope={scope}
                          siteId={siteId}
                          siteName={site.site_name}
                          status={site.status}
                        />
                      ) : (
                        <SiteStatusBadge key="status" status={site.status} />
                      ),
                    ],
                    ['Trụ sạc', `${online} đang kết nối · ${total} tổng`],
                    ...infoRows,
                  ]}
                />
                <StationPricingCard role={scope} siteId={siteId} />
              </SimpleGrid>
            ),
          },
          {
            value: 'charge-points',
            label: 'Trụ sạc',
            count: total,
            content: chargePointTable,
          },
          {
            value: 'sessions',
            label: 'Phiên sạc',
            content: <SiteSessionsTab scope={scope} siteId={siteId} />,
          },
          {
            value: 'faults',
            label: 'Sự cố',
            content: (
              <SiteFaultsTab scope={scope} siteId={siteId} chargePointHref={chargePointHref} />
            ),
          },
          {
            value: 'pricing',
            label: 'Bảng giá',
            content: (
              <SiteTariffTab
                scope={scope}
                siteId={siteId}
                operatorId={operatorId}
                pricingHref={pricingHref}
              />
            ),
          },
          {
            value: 'revenue',
            label: 'Doanh thu',
            content: <RevenueReportView scope={scope} siteId={siteId} />,
          },
          {
            value: 'history',
            label: 'Lịch sử trạng thái',
            content: <SiteHistoryTab scope={scope} siteId={siteId} />,
          },
          ...extraTabs,
        ]}
      />
    </>
  );
}
