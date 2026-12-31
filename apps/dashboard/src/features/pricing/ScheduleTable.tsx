/**
 * The bands of one tariff plan (T210c detail page, Operator board, station page): time range, band
 * and price per kWh. With `highlightNow` the band in force right now (Vietnam time and weekday,
 * whatever the viewing machine's time zone) is marked "Đang áp dụng". T257: when some band applies
 * only on some weekdays (EVN-style Sunday prices), a "Thứ" column says which; a plan whose bands all
 * apply every day shows as before. Rows keep the API's order (start time, then weekdays).
 */
import { Table } from '@mantine/core';
import type { TariffPeriod } from '@powerme/shared';
import { DataTable } from '../../ui/DataTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { BAND, daysLabel, everyDay, vnClock, vnd } from './format';

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Index of the band in force at `at` (Vietnam weekday and time of day), or -1. */
export function bandAt(periods: readonly TariffPeriod[], at: Date) {
  const { weekday, minutes: now } = vnClock(at);
  return periods.findIndex(
    (p) =>
      minutes(p.time_start) <= now &&
      now < minutes(p.time_end) &&
      (everyDay(p.days) || p.days!.includes(weekday)),
  );
}

/** Row key and label suffix: only bands that do not apply every day carry their weekdays. */
export const daysSuffix = (p: TariffPeriod) => (everyDay(p.days) ? '' : ` ${daysLabel(p.days)}`);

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
  const current = highlightNow ? bandAt(periods, new Date()) : -1;
  const weekly = periods.some((p) => !everyDay(p.days));
  return (
    <DataTable label={label} minWidth={420} maxHeight="none">
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Khung giờ</Table.Th>
          {weekly && <Table.Th scope="col">Thứ</Table.Th>}
          <Table.Th scope="col">Loại</Table.Th>
          <Table.Th scope="col">Giá</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {periods.map((p, i) => (
          <Table.Tr
            key={`${p.time_start}-${p.band}${daysSuffix(p)}`}
            aria-label={`${label} ${p.time_start}${daysSuffix(p)}`}
          >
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
            {weekly && <Table.Td className="nowrap">{daysLabel(p.days)}</Table.Td>}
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
