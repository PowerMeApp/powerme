import { Button, Card, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { ReactNode } from 'react';
import type { ReservationCollection, ReservationScope } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';
import { when } from '../../core/format/time';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { useReservationQuery, type BookingSubject } from './api';
import { BOOKING_STATUS, DELIVERY_LABEL, money, useBookingPrincipal } from './ReservationsPage';
import { BookingCancellation, BookingNoteEditor } from './BookingActions';
import { BookingCollections } from './BookingCollections';

export function ReservationDetailPage({ scope }: { scope: ReservationScope }) {
  const { number = '' } = useParams();
  const principal = useBookingPrincipal();
  return (
    <BookingDetail key={`${scope}:${principal}:${number}`} subject={{ scope, number, principal }} />
  );
}
function BookingDetail({ subject }: { subject: BookingSubject }) {
  const [poll, setPoll] = useState(0);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    const focus = () => setFocused(true);
    const blur = () => setFocused(false);
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
    };
  }, []);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const {
    currentData: data,
    error,
    isFetching,
    refetch,
  } = useReservationQuery(subject, {
    pollingInterval: visible && focused ? poll : 0,
    refetchOnMountOrArgChange: true,
  });
  useEffect(() => {
    setPoll(data?.status === 'active' ? 10000 : 0);
  }, [data?.status]);
  const reload = async () => refetch().unwrap();
  const safeReload = async () => {
    try {
      await reload();
    } catch {
      /* The query displays its error. */
    }
  };
  if (!data || [403, 404].includes(Number((error as ApiError | undefined)?.status)))
    return (
      <Stack>
        <PageHeader title={`Đặt chỗ #${subject.number}`} />
        {isFetching ? (
          <Loader size="sm" aria-label="Đang tải chi tiết đặt chỗ" />
        ) : (
          <>
            <Notice tone="error" role="alert">
              {(error as ApiError | undefined)?.status === 404
                ? 'Không tìm thấy đặt chỗ trong phạm vi truy cập.'
                : errorMessage(error)}
            </Notice>
            <Button onClick={() => void safeReload()}>Tải lại</Button>
          </>
        )}
      </Stack>
    );
  const r = data;
  const fields: [string, ReactNode][] = [
    [
      'Tài xế',
      subject.scope === 'admin' ? (
        <Link to={'/admin/customers/' + r.driver_id}>ID {r.driver_id}</Link>
      ) : (
        `ID ${r.driver_id}`
      ),
    ],
    [
      'Trạm',
      subject.scope === 'admin' ? (
        <Link to={'/admin/sites/' + r.site.id}>{r.site.name}</Link>
      ) : (
        r.site.name
      ),
    ],
    ['Địa chỉ', r.site.address ?? '—'],
    [
      'Trụ / súng',
      <>
        <Link to={'/' + subject.scope + '/charge-points/' + r.charge_point.id}>
          {r.charge_point.display_code ?? 'Trụ sạc'}
        </Link>{' '}
        · Súng {r.connector.number} ({r.connector.type})
      </>,
    ],
    [
      'Xe',
      r.vehicle
        ? `${r.vehicle.brand ?? ''} ${r.vehicle.model_name ?? ''} · ID ${r.vehicle.id}`
        : '—',
    ],
    ['Tạo lúc', when(r.created_at)],
    ['Hết hạn', when(r.expires_at)],
    ['Đang giữ', money(r.held_vnd)],
    ['Phí đã ghi nhận', money(r.fee_vnd)],
    ['Gửi tới trụ', DELIVERY_LABEL[r.delivery_state] ?? 'Chưa rõ'],
    ['Lý do hết hiệu lực', r.expiry_reason ?? '—'],
    ['Phiên bản chính sách', r.policy_version ?? '—'],
  ];
  const collections: [ReservationCollection, string][] = [
    ['events', 'Lịch sử trạng thái'],
    ['actions', 'Lịch sử ghi chú'],
    ['transactions', 'Giao dịch'],
    ['sessions', 'Phiên sạc'],
    ['connectors', 'Súng tại trụ'],
  ];
  return (
    <Stack gap="lg">
      <PageHeader
        crumbs={[
          { label: 'Đặt chỗ', to: `/${subject.scope}/reservations` },
          { label: `#${r.reservation_no}` },
        ]}
        title={`Đặt chỗ #${r.reservation_no}`}
        badges={
          <StatusBadge tone={r.status === 'active' ? 'ok' : 'muted'}>
            {BOOKING_STATUS[r.status] ?? r.status}
          </StatusBadge>
        }
        subtitle={`${r.site.name} · ${r.charge_point.display_code ?? '—'} · Súng ${r.connector.number}`}
        actions={
          <Button variant="default" disabled={isFetching} onClick={() => void safeReload()}>
            Tải lại
          </Button>
        }
      />
      {error && (
        <Notice tone="error" role="alert">
          Không tải được trạng thái mới nhất. {errorMessage(error)}
        </Notice>
      )}
      {!r.history_complete && <Notice tone="info">Lịch sử của lượt đặt này chưa đầy đủ.</Notice>}
      <DetailTabs
        label="Thông tin đặt chỗ"
        tabs={[
          {
            value: 'overview',
            label: 'Tổng quan',
            content: (
              <Stack gap="lg">
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                  {fields.map(([label, value]) => (
                    <Card key={label}>
                      <Text size="sm" c="dimmed">
                        {label}
                      </Text>
                      <Text>{value}</Text>
                    </Card>
                  ))}
                </SimpleGrid>
                {!error && <BookingCancellation subject={subject} data={r} reload={safeReload} />}
              </Stack>
            ),
          },
          {
            value: 'note',
            label: 'Ghi chú vận hành',
            content: error ? (
              <Notice tone="error">Tải lại dữ liệu trước khi sửa ghi chú.</Notice>
            ) : (
              <BookingNoteEditor subject={subject} data={r} reload={safeReload} />
            ),
          },
          ...collections.map(([collection, label]) => ({
            value: collection,
            label,
            content: (
              <BookingCollections
                key={`${subject.principal}:${subject.number}:${collection}`}
                subject={subject}
                collection={collection}
              />
            ),
          })),
        ]}
      />
    </Stack>
  );
}
