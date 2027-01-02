import { Button, Loader, Stack, Table, TextInput } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import type {
  ReservationCollection,
  ReservationCollectionQuery,
  ReservationCollections,
} from '@powerme/shared';
import { when } from '../../core/format/time';
import { errorMessage } from '../../core/api/api';
import { FilterBar, SelectFilter, ClearFiltersButton } from '../../ui/FilterBar';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { type BookingSubject, useReservationCollectionQuery } from './api';
import { BookingPager, BOOKING_STATUS, money } from './ReservationsPage';
import { SESSION_STATUS, ORIGIN } from '../sessions/format';
import { CONNECTOR_STATUS } from '../chargePoints/format';
import { CREDIT_TX } from '../customers/format';

const EVENTS: Record<string, string> = {
  created: 'Tạo đặt chỗ',
  status_changed: 'Đổi trạng thái',
  note_updated: 'Cập nhật ghi chú',
  cancellation_requested: 'Yêu cầu hủy',
};
const CONNECTOR_TYPES: Record<string, string> = {
  ccs2: 'CCS2',
  chademo: 'CHAdeMO',
  gbt: 'GB/T',
  type2: 'Type 2',
};
const typeLabel = (collection: ReservationCollection, type: string) =>
  (collection === 'events'
    ? EVENTS[type]
    : collection === 'actions'
      ? 'Ghi chú'
      : collection === 'transactions'
        ? CREDIT_TX[type]
        : collection === 'sessions'
          ? ORIGIN[type]
          : CONNECTOR_TYPES[type]) ?? 'Chưa rõ';
const stateLabel = (collection: ReservationCollection, state: string) =>
  (collection === 'events'
    ? BOOKING_STATUS[state]
    : collection === 'sessions'
      ? SESSION_STATUS[state]?.[0]
      : CONNECTOR_STATUS[state]) ?? 'Chưa rõ';

const definitions: Record<
  ReservationCollection,
  { label: string; types: string[]; statuses?: string[]; columns: string[] }
> = {
  events: {
    label: 'Lịch sử đặt chỗ',
    types: ['created', 'status_changed', 'note_updated', 'cancellation_requested'],
    statuses: Object.keys(BOOKING_STATUS),
    columns: ['ID', 'Thời điểm', 'Sự kiện', 'Trạng thái trước', 'Trạng thái sau', 'Lý do'],
  },
  actions: {
    label: 'Lịch sử ghi chú',
    types: ['note'],
    columns: ['ID', 'Ghi nhận lúc', 'ID người thực hiện', 'Ghi chú'],
  },
  transactions: {
    label: 'Giao dịch liên quan',
    types: [
      'top_up',
      'session_debit',
      'refund',
      'adjustment',
      'reservation_fee',
      'idle_fee',
      'subscription_fee',
    ],
    columns: ['ID', 'Tạo lúc', 'Loại', 'Số tiền'],
  },
  sessions: {
    label: 'Phiên sạc liên quan',
    types: ['app_qr', 'rfid', 'hmi_password', 'free_vend'],
    statuses: [
      'pending',
      'active',
      'paused',
      'stopping',
      'closed',
      'review',
      'reconciled',
      'orphaned',
      'failed',
    ],
    columns: [
      'ID phiên',
      'Mã giao dịch',
      'Trạng thái',
      'Nguồn',
      'Bắt đầu (CSMS nhận)',
      'Kết thúc (CSMS nhận)',
    ],
  },
  connectors: {
    label: 'Súng tại trụ',
    types: ['ccs2', 'chademo', 'gbt', 'type2'],
    statuses: [
      'Available',
      'Preparing',
      'Charging',
      'SuspendedEVSE',
      'SuspendedEV',
      'Finishing',
      'Reserved',
      'Unavailable',
      'Faulted',
    ],
    columns: ['ID', 'Súng', 'Loại', 'Trạng thái OCPP'],
  },
};
export function BookingCollections({
  subject,
  collection,
}: {
  subject: BookingSubject;
  collection: ReservationCollection;
}) {
  const d = definitions[collection];
  const [query, setQuery] = useState<ReservationCollectionQuery>({ page: 1 });
  const invalidRange = !!(query.date_from && query.date_to && query.date_from > query.date_to);
  const {
    currentData: data,
    error,
    isFetching,
    refetch,
  } = useReservationCollectionQuery({ ...subject, collection, query }, { skip: invalidRange });
  const change = (key: keyof ReservationCollectionQuery, value: string) =>
    setQuery((q) => ({ ...q, [key]: value, page: 1 }));
  function cells(row: ReservationCollections[ReservationCollection]) {
    switch (collection) {
      case 'events': {
        const r = row as ReservationCollections['events'];
        return [
          r.id,
          when(r.occurred_at),
          typeLabel(collection, r.event),
          r.from_status ? BOOKING_STATUS[r.from_status] : '—',
          r.to_status ? BOOKING_STATUS[r.to_status] : '—',
          r.cancellation?.reason ?? r.expiry_reason ?? '—',
        ];
      }
      case 'actions': {
        const r = row as ReservationCollections['actions'];
        return [r.id, when(r.recorded_at), r.actor_id, r.note ?? '—'];
      }
      case 'transactions': {
        const r = row as ReservationCollections['transactions'];
        return [r.id, when(r.created_at), typeLabel(collection, r.type), money(r.amount_vnd)];
      }
      case 'sessions': {
        const r = row as ReservationCollections['sessions'];
        return [
          <Link to={`/${subject.scope}/sessions/${r.id}`}>{r.id}</Link>,
          r.transaction_no,
          stateLabel(collection, r.status),
          typeLabel(collection, r.origin),
          when(r.started_at),
          r.ended_at ? when(r.ended_at) : '—',
        ];
      }
      case 'connectors': {
        const r = row as ReservationCollections['connectors'];
        return [r.id, r.number, typeLabel(collection, r.type), stateLabel(collection, r.status)];
      }
    }
  }
  return (
    <Stack gap="md">
      <FilterBar>
        <SelectFilter
          label="Loại"
          value={query.type ?? ''}
          options={[['', 'Tất cả'], ...d.types.map((t) => [t, typeLabel(collection, t)] as const)]}
          onChange={(v) => change('type', v)}
        />
        {d.statuses && (
          <SelectFilter
            label="Trạng thái"
            value={query.status ?? ''}
            options={[
              ['', 'Tất cả'],
              ...d.statuses.map((t) => [t, stateLabel(collection, t)] as const),
            ]}
            onChange={(v) => change('status', v)}
          />
        )}
        <TextInput
          type="date"
          label="Từ ngày (ICT)"
          value={query.date_from ?? ''}
          onChange={(e) => change('date_from', e.currentTarget.value)}
        />
        <TextInput
          type="date"
          label="Đến ngày (ICT)"
          value={query.date_to ?? ''}
          onChange={(e) => change('date_to', e.currentTarget.value)}
        />
        <ClearFiltersButton
          active={!!(query.type || query.status || query.date_from || query.date_to)}
          onClear={() => setQuery({ page: 1 })}
        />
        <Button
          variant="default"
          disabled={invalidRange || isFetching}
          onClick={() => void refetch()}
        >
          Tải lại
        </Button>
      </FilterBar>
      {invalidRange && <Notice tone="error">Ngày đến phải bằng hoặc sau ngày bắt đầu.</Notice>}
      {isFetching && <Loader size="sm" aria-label={`Đang tải ${d.label}`} />}
      {error && (
        <Notice tone="error" role="alert">
          {errorMessage(error)}
        </Notice>
      )}
      {!invalidRange && !error && data && (
        <>
          {data.items.length ? (
            <DataTable
              label={d.label}
              footer={
                <BookingPager data={data} onPage={(page) => setQuery((q) => ({ ...q, page }))} />
              }
            >
              <Table.Thead>
                <Table.Tr>
                  {d.columns.map((t) => (
                    <Table.Th key={t}>{t}</Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((row) => (
                  <Table.Tr key={row.id}>
                    {cells(row).map((cell, i) => (
                      <Table.Td key={i}>{cell}</Table.Td>
                    ))}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </DataTable>
          ) : (
            <>
              <EmptyState>Chưa có dữ liệu khớp bộ lọc.</EmptyState>
              <BookingPager data={data} onPage={(page) => setQuery((q) => ({ ...q, page }))} />
            </>
          )}
        </>
      )}
    </Stack>
  );
}
