import { Button, Loader, Stack, Table, TextInput } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ReservationQuery, ReservationScope, ReservationRow } from '@powerme/shared';
import { useAppSelector } from '../../core/store/store';
import { errorMessage, useOperatorSitesQuery } from '../../core/api/api';
import { AdminEntityFilter } from '../filters/AdminEntityFilter';
import { OperatorSiteFilter } from '../filters/RemoteFilters';
import { useDebounced } from '../../core/search/search';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SelectFilter, ClearFiltersButton } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager } from '../../ui/Pager';
import { SortTh, useSort } from '../../ui/sort';
import { BOOKING_PAGE_SIZE, useReservationsQuery } from './api';
import { BookingSites } from './BookingLocations';

export const BOOKING_STATUS: Record<string, string> = {
  active: 'Đang giữ chỗ',
  fulfilled: 'Đã xác nhận tới trạm',
  cancelled_free: 'Đã hủy miễn phí',
  cancelled_late: 'Đã hủy muộn',
  expired_no_show: 'Hết hạn không tới',
  voided: 'Đã vô hiệu hóa',
};
export const DELIVERY_LABEL: Record<string, string> = {
  pending_dispatch: 'Chờ gửi tới trụ',
  unknown: 'Chưa xác định kết quả gửi',
  accepted: 'Trụ đã nhận',
  rejected: 'Trụ từ chối',
  offline: 'Trụ ngoại tuyến',
};
export const money = (v: number | string | null | undefined) =>
  v == null ? '—' : `${BigInt(v).toLocaleString('vi-VN')} ₫`;
export function useBookingPrincipal() {
  return useAppSelector(
    (s) =>
      `${s.auth.user?.user_id ?? ''}:${s.auth.user?.operator_id ?? ''}:${s.auth.user?.site_id ?? ''}`,
  );
}
export function BookingPager({
  data,
  onPage,
}: {
  data: { total: number; page: number; page_size: number; items: unknown[] };
  onPage: (page: number) => void;
}) {
  return (
    <Pager
      first={data.items.length ? (data.page - 1) * data.page_size + 1 : 0}
      last={(data.page - 1) * data.page_size + data.items.length}
      total={data.total}
      page={data.page}
      pages={Math.max(
        1,
        Math.min(
          10000,
          Math.floor(100000 / data.page_size) + 1,
          Math.ceil(data.total / data.page_size),
        ),
      )}
      onPage={onPage}
    />
  );
}
export function ReservationsPage({ scope }: { scope: ReservationScope }) {
  const principal = useBookingPrincipal();
  if (scope === 'admin')
    return (
      <BookingSites key={principal}>
        {(siteId, siteName, back) => (
          <BookingList
            key={siteId + ':' + principal}
            scope={scope}
            principal={principal}
            siteId={siteId}
            siteName={siteName}
            back={back}
          />
        )}
      </BookingSites>
    );
  return <BookingList key={`${scope}:${principal}`} scope={scope} principal={principal} />;
}
/** Columns the API can sort by. */
const SORT_COLUMNS = ['status', 'created_at', 'expires_at'];

function BookingList({
  scope,
  principal,
  siteId,
  siteName,
  back,
}: {
  scope: ReservationScope;
  principal: string;
  siteId?: string;
  siteName?: string;
  back?: string;
}) {
  // T246: an Operator's rows span its assigned stations; name each from that list.
  const ownSites = useOperatorSitesQuery(undefined, { skip: scope !== 'operator' });
  const siteNameOf = (id: string) => ownSites.data?.items.find((s) => s.id === id)?.site_name;
  function chargePointLabel(row: ReservationRow) {
    return row.charge_point_id ? (
      <Link to={'/' + scope + '/charge-points/' + row.charge_point_id}>
        {row.display_code ?? 'Trụ sạc'}
      </Link>
    ) : (
      (row.display_code ?? '—')
    );
  }
  const [query, setQuery] = useState<ReservationQuery>({ page: 1, page_size: BOOKING_PAGE_SIZE });
  const sort = useSort(SORT_COLUMNS, () => setQuery((q) => ({ ...q, page: 1 })));
  const [driverText, setDriverText] = useState('');
  const driverQ = useDebounced(driverText.trim());
  const driverSearch = [...driverQ].length >= 2 ? driverQ : '';
  const [pageSearch, setPageSearch] = useState('');
  const effectivePage = scope === 'operator' && pageSearch !== driverSearch ? 1 : query.page;
  const invalidId = [query.driver_id, query.site_id].some(
    (v) => v && !/^[1-9][0-9]{0,14}$/.test(v),
  );
  const invalidRange = !!(query.date_from && query.date_to && query.date_from > query.date_to);
  const {
    currentData: data,
    isFetching,
    error,
    refetch,
  } = useReservationsQuery(
    {
      scope,
      principal,
      query: {
        ...query,
        ...sort.value,
        page: effectivePage,
        ...(siteId ? { site_id: siteId } : {}),
        ...(scope === 'operator' && driverSearch ? { driver_q: driverSearch } : {}),
      },
    },
    { skip: invalidId || invalidRange },
  );
  const change = (key: keyof ReservationQuery, value: string) =>
    setQuery((q) => ({ ...q, [key]: value, page: 1 }));
  return (
    <Stack gap="lg">
      <PageHeader
        title={siteName ? 'Đặt chỗ · ' + siteName : 'Đặt chỗ'}
        crumbs={
          back
            ? [{ label: 'Đặt chỗ theo trạm', to: back }, { label: siteName ?? 'Trạm' }]
            : undefined
        }
        subtitle={
          scope === 'operator'
            ? 'Đặt chỗ tại các trạm được phân công · ngày theo giờ Việt Nam'
            : 'Quản lý đặt chỗ toàn nền tảng · ngày theo giờ Việt Nam'
        }
        actions={
          <Button
            variant="default"
            onClick={() => void refetch()}
            disabled={invalidId || invalidRange || isFetching}
          >
            Tải lại
          </Button>
        }
      />
      <FilterBar>
        <SelectFilter
          label="Trạng thái"
          value={query.status ?? ''}
          options={[['', 'Tất cả'], ...Object.entries(BOOKING_STATUS)] as [string, string][]}
          onChange={(v) => change('status', v)}
        />
        {scope === 'operator' && (
          <OperatorSiteFilter value={query.site_id ?? ''} onChange={(v) => change('site_id', v)} />
        )}
        {scope === 'admin' ? (
          <AdminEntityFilter
            kind="driver"
            value={query.driver_id ?? ''}
            onChange={(v) => change('driver_id', v)}
          />
        ) : (
          <TextInput
            type="search"
            label="Tên tài xế"
            placeholder="Gõ ít nhất 2 chữ trong tên tài xế"
            maxLength={100}
            value={driverText}
            onChange={(e) => {
              setDriverText(e.currentTarget.value);
              setQuery((q) => ({ ...q, page: 1 }));
            }}
          />
        )}
        <TextInput
          type="date"
          label="Từ ngày"
          value={query.date_from ?? ''}
          onChange={(e) => change('date_from', e.currentTarget.value)}
        />
        <TextInput
          type="date"
          label="Đến ngày"
          value={query.date_to ?? ''}
          onChange={(e) => change('date_to', e.currentTarget.value)}
        />
        <ClearFiltersButton
          active={
            !!(
              driverText ||
              query.status ||
              query.site_id ||
              query.driver_id ||
              query.date_from ||
              query.date_to
            )
          }
          onClear={() => {
            setDriverText('');
            setQuery({ page: 1, page_size: BOOKING_PAGE_SIZE });
          }}
        />
      </FilterBar>
      {(invalidId || invalidRange) && (
        <Notice tone="error" role="alert">
          {invalidId
            ? 'ID phải là số nguyên dương, tối đa 15 chữ số.'
            : 'Ngày đến phải bằng hoặc sau ngày bắt đầu.'}
        </Notice>
      )}
      {error && (
        <Notice tone="error" role="alert">
          {errorMessage(error)}
        </Notice>
      )}
      {isFetching && <Loader size="sm" aria-label="Đang tải đặt chỗ" />}
      {!invalidId && !invalidRange && !error && data && (
        <>
          {data.items.length === 0 ? (
            <EmptyState>Không có đặt chỗ khớp bộ lọc.</EmptyState>
          ) : (
            <DataTable
              label="Danh sách đặt chỗ"
              minWidth={1100}
              footer={
                <BookingPager
                  data={data}
                  onPage={(page) => {
                    setPageSearch(driverSearch);
                    setQuery((q) => ({ ...q, page }));
                  }}
                />
              }
            >
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">Số đặt chỗ</Table.Th>
                  <SortTh by={sort} column="status">
                    Trạng thái
                  </SortTh>
                  <Table.Th scope="col">Tài xế</Table.Th>
                  <Table.Th scope="col">Trạm / trụ / súng</Table.Th>
                  <SortTh by={sort} column="created_at" first="desc">
                    Tạo lúc
                  </SortTh>
                  <SortTh by={sort} column="expires_at" first="desc">
                    Hết hạn
                  </SortTh>
                  <Table.Th scope="col">Đang giữ</Table.Th>
                  <Table.Th scope="col">Phí đã ghi nhận</Table.Th>
                  <Table.Th scope="col">Gửi tới trụ</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <Link to={`/${scope}/reservations/${r.reservation_no}`}>
                        #{r.reservation_no}
                      </Link>
                    </Table.Td>
                    <Table.Td>{BOOKING_STATUS[r.status] ?? r.status}</Table.Td>
                    <Table.Td>
                      {scope === 'admin' ? (
                        <Link to={`/admin/customers/${r.driver_id}`}>
                          {r.driver_name ?? 'Tài xế'} · #{r.driver_id}
                        </Link>
                      ) : (
                        <>
                          {r.driver_name ?? 'Tài xế'} · #{r.driver_id}
                        </>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {siteName ?? siteNameOf(r.site_id) ?? 'Trạm được phân công'} ·{' '}
                      {chargePointLabel(r)} · Súng {r.connector_no}
                    </Table.Td>
                    <Table.Td>{when(r.created_at)}</Table.Td>
                    <Table.Td>{when(r.expires_at)}</Table.Td>
                    <Table.Td>{money(r.held_vnd)}</Table.Td>
                    <Table.Td>{money(r.fee_vnd)}</Table.Td>
                    <Table.Td>{DELIVERY_LABEL[r.delivery_state] ?? 'Chưa rõ'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </DataTable>
          )}
          {data.items.length === 0 && (
            <BookingPager
              data={data}
              onPage={(page) => {
                setPageSearch(driverSearch);
                setQuery((q) => ({ ...q, page }));
              }}
            />
          )}
        </>
      )}
    </Stack>
  );
}
