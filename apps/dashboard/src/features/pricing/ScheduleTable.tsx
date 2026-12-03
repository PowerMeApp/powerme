/**
 * Tariff schedules (screen 24, Operator and Admin, FE-06 / T210): `ScheduleTable` is one schedule
 * with its dates and each period's band and price; `TariffSchedules` is the one in force and the
 * upcoming ones, with the loading, error and "no tariff" states.
 */
import { Card, Loader, SimpleGrid, Table, Title } from '@mantine/core';
import type { TariffSchedule, TariffScheduleView } from '@powerme/shared';
import { Notice } from '../../ui/Notice';
import { StatusBadge } from '../../ui/StatusBadge';
import { BAND, pricingError, vnd } from './format';

const day = (ymd: string) => ymd.split('-').reverse().join('/');

export function ScheduleTable({ schedule, label }: { schedule: TariffSchedule; label: string }) {
  return (
    <Card component="section" padding={0} className="table-card" aria-label={label}>
      <Title order={2} className="section-title table-toolbar">
        {label} · từ {day(schedule.effective_from)}
        {schedule.effective_to ? ` đến ${day(schedule.effective_to)}` : ''}
      </Title>
      <Table.ScrollContainer minWidth={420} type="native">
        <Table className="data-table">
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Khung giờ</Table.Th>
              <Table.Th scope="col">Loại</Table.Th>
              <Table.Th scope="col">Giá</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {schedule.periods.map((p) => (
              <Table.Tr key={`${p.time_start}-${p.band}`} aria-label={`${label} ${p.time_start}`}>
                <Table.Td className="nowrap">
                  {p.time_start} – {p.time_end}
                </Table.Td>
                <Table.Td>
                  <StatusBadge tone={BAND[p.band][1]}>{BAND[p.band][0]}</StatusBadge>
                </Table.Td>
                <Table.Td className="nowrap">{vnd(p.price_per_kwh_vnd)}/kWh</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Card>
  );
}

export function TariffSchedules({
  data,
  error,
  loading,
  empty,
}: {
  data: TariffScheduleView | undefined;
  error: unknown;
  loading: boolean;
  /** Text when there is no schedule at all. */
  empty: string;
}) {
  if (loading && !data) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !data) return <Notice tone="error">{pricingError(error)}</Notice>;
  if (!data?.current && !data?.upcoming.length)
    return (
      <Notice tone="warn" role="note">
        {empty}
      </Notice>
    );
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
      {data.current && (
        <ScheduleTable
          schedule={data.current}
          label={data.source === 'operator' ? 'Đang dùng biểu giá chung' : 'Đang áp dụng'}
        />
      )}
      {data.upcoming.map((s) => (
        <ScheduleTable key={s.effective_from} schedule={s} label="Sắp áp dụng" />
      ))}
    </SimpleGrid>
  );
}
