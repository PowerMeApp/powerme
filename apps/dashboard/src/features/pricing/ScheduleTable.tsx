/**
 * One tariff schedule as a table (screen 24, and the "Bảng giá" tab of a station page, T224): the
 * time bands of the day with their price, under "label · từ dd/mm/yyyy [đến dd/mm/yyyy]".
 */
import { Card, Table, Title } from '@mantine/core';
import type { TariffSchedule } from '@powerme/shared';
import { StatusBadge } from '../../ui/StatusBadge';
import { BAND, vnd } from './format';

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
