/**
 * The bands of one tariff plan (T210c detail page, Operator board, station page): time range, band
 * and price per kWh. With `highlightNow` the band in force right now (browser clock, Vietnam time)
 * is marked "Đang áp dụng".
 */
import { Table } from '@mantine/core';
import type { TariffPeriod } from '@powerme/shared';
import { DataTable } from '../../ui/DataTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { BAND, vnd } from './format';

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Index of the band that covers `at` (minutes since midnight), or -1. */
export function bandAt(periods: readonly TariffPeriod[], at: number) {
  return periods.findIndex((p) => minutes(p.time_start) <= at && at < minutes(p.time_end));
}

export function ScheduleTable({
  periods,
  label,
  highlightNow = false,
}: {
  periods: readonly TariffPeriod[];
  /** Accessible name of the table. */
  label: string;
  highlightNow?: boolean;
}) {
  const now = new Date();
  const current = highlightNow ? bandAt(periods, now.getHours() * 60 + now.getMinutes()) : -1;
  return (
    <DataTable label={label} minWidth={420} maxHeight="none">
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Khung giờ</Table.Th>
          <Table.Th scope="col">Loại</Table.Th>
          <Table.Th scope="col">Giá</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {periods.map((p, i) => (
          <Table.Tr key={`${p.time_start}-${p.band}`} aria-label={`${label} ${p.time_start}`}>
            <Table.Td className="nowrap">
              {p.time_start} – {p.time_end}
              {i === current && (
                <>
                  {' '}
                  <StatusBadge tone="ok" size="sm">
                    Đang áp dụng
                  </StatusBadge>
                </>
              )}
            </Table.Td>
            <Table.Td>
              <StatusBadge tone={BAND[p.band][1]}>{BAND[p.band][0]}</StatusBadge>
            </Table.Td>
            <Table.Td className="nowrap">{vnd(p.price_per_kwh_vnd)}/kWh</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </DataTable>
  );
}
