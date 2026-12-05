/**
 * T224 — tab bodies of the station page shared by Admin and Operator (StationView):
 *   Phiên sạc          the T223 session table pinned to the station (Operator: the CSMS scopes it
 *                      to the account's own site)
 *   Sự cố              every fault of the station's charge points (filters: day range, status)
 *   Bảng giá           the tariff in force (the station's own or the default) and upcoming ones,
 *                      read only, with a link to the Pricing screen
 *   Lịch sử trạng thái HistoryTable over GET …/sites/{id}/status-events
 */
import { Anchor, Loader, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import type { FaultListStatus, TariffScheduleView } from '@powerme/shared';
import {
  errorMessage,
  SITE_FAULT_PAGE_SIZE,
  useAdminSiteTariffsQuery,
  useOperatorTariffsQuery,
  useSiteFaultsQuery,
  useSiteStatusEventsQuery,
  type RevenueScope,
} from '../../core/api/api';
import { NO_RANGE, when, type DayRange } from '../../core/format/time';
import { FAULT_SEVERITY, faultPath, kindLabel } from '../alerts/faultFormat';
import { pricingError } from '../pricing/format';
import { SessionList } from '../sessions/SessionList';
import { ScheduleTable } from '../pricing/ScheduleTable';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { HistoryTable } from '../../ui/HistoryTable';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { SEVERITY_TONE } from '../../ui/tones';
import { SITE_STATUS } from './SiteStatus';

export function SiteSessionsTab({ scope, siteId }: { scope: RevenueScope; siteId: string }) {
  return <SessionList scope={scope} fixed={{ site_id: siteId }} />;
}

const FAULT_STATUS: readonly (readonly [FaultListStatus, string])[] = [
  ['all', 'Tất cả'],
  ['open', 'Chưa xử lý xong'],
  ['raised', 'Mới'],
  ['acknowledged', 'Đã xác nhận'],
  ['resetting', 'Đang khởi động lại'],
  ['resolved', 'Đã xử lý'],
];
const STATUS_LABEL = Object.fromEntries(FAULT_STATUS) as Record<string, string>;

export function SiteFaultsTab({
  scope,
  siteId,
  chargePointHref,
}: {
  scope: RevenueScope;
  siteId: string;
  chargePointHref: (id: string) => string;
}) {
  const [range, setRange] = useState<DayRange>(NO_RANGE);
  const [status, setStatus] = useState<FaultListStatus>('all');
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useSiteFaultsQuery({
    scope,
    siteId,
    page,
    ...(status !== 'all' ? { status } : {}),
    ...(range[0] ? { from: range[0] } : {}),
    ...(range[1] ? { to: range[1] } : {}),
  });
  const filtered = status !== 'all' || !!range[0] || !!range[1];
  const pages = pageCount(data?.total ?? 0, SITE_FAULT_PAGE_SIZE);
  const first = (page - 1) * SITE_FAULT_PAGE_SIZE;
  return (
    <>
      <FilterBar>
        <DateRangeFilter
          value={range}
          onChange={(v) => {
            setRange(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={FAULT_STATUS}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setRange(NO_RANGE);
            setStatus('all');
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có sự cố nào khớp bộ lọc.' : 'Trạm chưa có sự cố nào.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Sự cố của trạm"
          minWidth={820}
          footer={
            pages > 1 ? (
              <Pager
                first={first + 1}
                last={first + data.items.length}
                total={data.total}
                page={page}
                pages={pages}
                onPage={setPage}
              />
            ) : undefined
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">#</Table.Th>
              <Table.Th scope="col">Thời điểm</Table.Th>
              <Table.Th scope="col">Trụ sạc</Table.Th>
              <Table.Th scope="col">Sự cố</Table.Th>
              <Table.Th scope="col">Mức độ</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Đã xử lý lúc</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((f) => (
              <Table.Tr key={f.id} aria-label={`Sự cố ${f.event_no}`}>
                <Table.Td className="num">
                  <Link className="cell-title" to={faultPath(scope, f.id)}>
                    #{f.event_no}
                  </Link>
                </Table.Td>
                <Table.Td className="nowrap">{when(f.raised_at)}</Table.Td>
                <Table.Td>
                  <Link className="cell-title" to={chargePointHref(f.charge_point_id)}>
                    {f.display_code ?? f.charge_point_serial}
                  </Link>
                </Table.Td>
                <Table.Td>{kindLabel(f)}</Table.Td>
                <Table.Td>
                  <StatusBadge tone={SEVERITY_TONE[f.severity]} size="sm">
                    {FAULT_SEVERITY[f.severity]}
                  </StatusBadge>
                </Table.Td>
                <Table.Td>
                  <StatusBadge tone={f.status === 'resolved' ? 'muted' : 'major'} size="sm">
                    {STATUS_LABEL[f.status] ?? f.status}
                  </StatusBadge>
                </Table.Td>
                <Table.Td className="nowrap">{when(f.resolved_at)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

function TariffBody({
  data,
  error,
  loading,
  pricingHref,
}: {
  data: TariffScheduleView | undefined;
  error: unknown;
  loading: boolean;
  pricingHref?: string | undefined;
}) {
  const link = pricingHref && (
    <Anchor component={Link} to={pricingHref}>
      Mở màn Giá & khuyến mãi để sửa biểu giá
    </Anchor>
  );
  if (loading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{pricingError(error)}</Notice>;
  return (
    <Stack gap="md">
      {!data?.current && !data?.upcoming.length ? (
        <Notice tone="warn" role="note">
          Trạm chưa có biểu giá. Tài xế chưa bắt đầu sạc được cho tới khi có biểu giá.
        </Notice>
      ) : (
        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
          {data.current && (
            <ScheduleTable
              periods={data.current.periods}
              label={data.source === 'operator' ? 'Đang dùng biểu giá chung' : 'Đang áp dụng'}
            />
          )}
          {data.upcoming.map((s) => (
            <ScheduleTable key={s.effective_from} periods={s.periods} label="Sắp áp dụng" />
          ))}
        </SimpleGrid>
      )}
      {link && <Text size="sm">{link}</Text>}
    </Stack>
  );
}

/** Read only: the tariff in force for the station and the upcoming ones (no editing here). */
export function SiteTariffTab({
  scope,
  siteId,
  operatorId,
  pricingHref,
}: {
  scope: RevenueScope;
  siteId: string;
  /** Admin: the station's Operator (the tariff route is per Operator). */
  operatorId?: string | undefined;
  pricingHref?: string | undefined;
}) {
  const operator = useOperatorTariffsQuery(siteId, { skip: scope !== 'operator' });
  const admin = useAdminSiteTariffsQuery(
    { operatorId: operatorId ?? '', siteId },
    { skip: scope !== 'admin' || !operatorId },
  );
  const q = scope === 'admin' ? admin : operator;
  return (
    <TariffBody
      data={q.currentData}
      error={q.error}
      loading={q.isFetching && !q.currentData}
      pricingHref={pricingHref}
    />
  );
}

export function SiteHistoryTab({ scope, siteId }: { scope: RevenueScope; siteId: string }) {
  const { data, error, isLoading } = useSiteStatusEventsQuery({ scope, siteId });
  return (
    <HistoryTable
      label="Lịch sử trạng thái trạm"
      labels={SITE_STATUS}
      loading={isLoading}
      error={error && !data ? errorMessage(error) : undefined}
      rows={data?.items.map((e) => ({
        id: e.id,
        at: e.at,
        from: e.from_status,
        to: e.to_status,
        actor: `${e.actor_name} (${e.actor_email})`,
        reason: e.reason,
      }))}
    />
  );
}
