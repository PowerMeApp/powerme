/**
 * Body of a station page, shared by the operator (FE-07) and admin (T173) station pages: the
 * header with how many charge points are connected, the "Thông tin" tile, the "Giá & khuyến mãi"
 * tile (T210c: the price in force and the running promotions), the station's charge
 * points with live status and guns (each row links to the charge point's page when the caller
 * has one), and the station's revenue for a period (RevenueReportView, this station only). The
 * admin rows also show open faults. The pages fetch the data and pass it in.
 */
import { SimpleGrid, Table } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { NetworkChargePoint, OperatorChargePoint } from '@powerme/shared';
import type { RevenueScope } from '../../core/api/api';
import { CountBadge } from '../../components/CountBadge';
import { ConnectorList, isOffline, OnlineCell } from '../chargePoints/ConnectorList';
import { LIFECYCLE, useNow } from '../chargePoints/format';
import { StationPricingCard } from '../pricing/StationPricingCard';
import { RevenueReportView } from '../revenue/RevenueReportView';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { PageHeader, Section } from '../../ui/PageHeader';
import { Pager, useClientPage } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import type { Crumb } from '../../components/Breadcrumbs';
import { SiteInfoCard, type SiteInfo } from './SiteInfoCard';

const SEVERITY = { critical: 'Nghiêm trọng', major: 'Nặng', minor: 'Nhẹ', none: 'Không rõ' };

export function StationView({
  scope,
  siteId,
  site,
  chargePoints,
  crumbs,
  actions,
  infoRows = [],
  chargePointHref,
  emptyText,
}: {
  scope: RevenueScope;
  siteId: string;
  site: SiteInfo & { site_name: string };
  chargePoints: readonly (OperatorChargePoint & Partial<Pick<NetworkChargePoint, 'open_faults'>>)[];
  /** Breadcrumbs above the station's own name. */
  crumbs: Crumb[];
  actions?: ReactNode;
  /** More rows of the "Thông tin" tile after the common ones. */
  infoRows?: [string, ReactNode][];
  /** The charge point's own page, when the caller has one (operator screen 20). */
  chargePointHref?: (id: string) => string;
  emptyText: string;
}) {
  const now = useNow();
  const online = chargePoints.filter((cp) => !isOffline(cp)).length;
  const { pageRows, paged, pagerProps } = useClientPage(chargePoints);
  const withFaults = chargePoints.some((cp) => cp.open_faults);

  return (
    <>
      <PageHeader
        crumbs={[...crumbs, { label: site.site_name }]}
        title={site.site_name}
        subtitle={`Trạm sạc ${site.site_code} · ${online}/${chargePoints.length} trụ sạc đang kết nối`}
        actions={actions}
      />
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <SiteInfoCard
          site={site}
          extra={[['Trụ sạc', `${online} đang kết nối · ${chargePoints.length} tổng`], ...infoRows]}
        />
        <StationPricingCard role={scope} siteId={siteId} />
      </SimpleGrid>
      <Section label="Trụ sạc của trạm">
        {chargePoints.length === 0 ? (
          <EmptyState>{emptyText}</EmptyState>
        ) : (
          <DataTable
            minWidth={680}
            footer={paged ? <Pager label="Phân trang trụ sạc" {...pagerProps} /> : undefined}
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
              {pageRows.map((cp) => {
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
                      {chargePointHref ? (
                        <Link className="cell-title" to={chargePointHref(cp.id)}>
                          {name}
                        </Link>
                      ) : (
                        <span className="cell-title">{name}</span>
                      )}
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
      </Section>
      <Section label="Doanh thu của trạm" className="station-revenue">
        <RevenueReportView scope={scope} siteId={siteId} />
      </Section>
    </>
  );
}
