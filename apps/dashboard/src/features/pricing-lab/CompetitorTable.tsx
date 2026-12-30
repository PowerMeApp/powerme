/**
 * T257 UI-47 competitor prices, read-only (migration 0062 rows): operator, country, kind, original
 * and converted price, VAT (yes / no / not stated), source (new tab), check date, confidence, note.
 * "Cũ" when last checked more than 90 days ago; prices abroad are for reference only.
 * Tier, charger type and time band show their fixed English words in Vietnamese (the note is shown
 * as stored); an operator's idle-fee rows are ordered by minute (61–120 before 121+).
 */
import { Anchor, Table } from '@mantine/core';
import type { CompetitorPrice } from '@powerme/shared';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { dayLabel, vnd } from '../pricing/format';
import { competitorLabel } from './model';

export const UNIT: Record<CompetitorPrice['unit'], string> = {
  per_kwh: 'kWh',
  per_minute: 'phút',
  per_session: 'lần sạc',
};
export const ITEM: Record<CompetitorPrice['item'], string> = {
  energy: 'Giá điện',
  idle: 'Phí chiếm chỗ',
};
const CONFIDENCE: Record<CompetitorPrice['confidence'], [string, string]> = {
  high: ['Cao', 'ok'],
  medium: ['Trung bình', 'gold'],
  low: ['Thấp', 'muted'],
};
const vat = (v: boolean | null) => (v === null ? 'Không rõ' : v ? 'Đã gồm' : 'Chưa gồm');
/** "2026-12-23" → 23/12/2026; a month only ("2025-06") stays 06/2025. */
const dateText = (d: string) => (d.length === 10 ? dayLabel(d) : d.split('-').reverse().join('/'));

/** First minute of an idle-fee band ("minute 61-120" → 61, "minute 121+" → 121); null otherwise. */
const firstMinute = (band: string) => {
  const m = /^minute (\d+)/i.exec(band.trim());
  return m ? Number(m[1]) : null;
};
/**
 * The rows in the API's order, except that each operator's idle-fee rows with a minute band are
 * put in minute order in the places those rows already hold.
 */
export function orderIdleByMinute(items: readonly CompetitorPrice[]): CompetitorPrice[] {
  const out = [...items];
  const groups = new Map<string, number[]>();
  out.forEach((c, i) => {
    if (c.item !== 'idle' || firstMinute(c.time_band) === null) return;
    const key = `${c.operator}|${c.country}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const slots of groups.values()) {
    const rows = slots
      .map((i) => items[i]!)
      .sort((a, b) => firstMinute(a.time_band)! - firstMinute(b.time_band)!);
    slots.forEach((slot, k) => (out[slot] = rows[k]!));
  }
  return out;
}

export function CompetitorTable({ items }: { items: readonly CompetitorPrice[] }) {
  if (!items.length) return <EmptyState>Không có giá nào khớp bộ lọc.</EmptyState>;
  return (
    // Fixed widths (class below) fit the 1 120 px content of a 1440 px screen; the note takes what
    // is left (about 165 px). Narrower screens scroll inside the table's box.
    <div className="competitor-table">
      <DataTable label="Giá đối thủ" minWidth={1100} maxHeight="none">
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col" style={{ width: 112 }}>
              Đơn vị
            </Table.Th>
            <Table.Th scope="col" style={{ width: 60 }}>
              Nước
            </Table.Th>
            <Table.Th scope="col" style={{ width: 196 }}>
              Loại
            </Table.Th>
            <Table.Th scope="col" style={{ width: 116 }}>
              Giá gốc
            </Table.Th>
            <Table.Th scope="col" style={{ width: 100 }}>
              Quy đổi
            </Table.Th>
            <Table.Th scope="col" style={{ width: 60 }}>
              VAT
            </Table.Th>
            <Table.Th scope="col" style={{ width: 120 }}>
              Nguồn
            </Table.Th>
            <Table.Th scope="col" style={{ width: 96 }}>
              Ngày kiểm
            </Table.Th>
            <Table.Th scope="col" style={{ width: 92 }}>
              Độ tin cậy
            </Table.Th>
            <Table.Th scope="col">Ghi chú</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {orderIdleByMinute(items).map((c) => (
            <Table.Tr
              key={c.id}
              aria-label={`${c.operator} ${competitorLabel(c.tier)} ${competitorLabel(c.time_band)}`}
              data-tone={c.stale ? 'muted' : undefined}
            >
              <Table.Th scope="row">{c.operator}</Table.Th>
              <Table.Td>
                {c.country}
                {c.country !== 'VN' && <div className="muted small">Chỉ để tham khảo</div>}
              </Table.Td>
              <Table.Td>
                {ITEM[c.item]} · {competitorLabel(c.tier)}
                <div className="muted small">
                  {competitorLabel(c.charger_type)} · {competitorLabel(c.time_band)}
                </div>
              </Table.Td>
              <Table.Td className="nowrap">
                {c.price.toLocaleString('vi-VN')} {c.currency}/{UNIT[c.unit]}
              </Table.Td>
              <Table.Td className="nowrap">
                {vnd(c.price_vnd)}/{UNIT[c.unit]}
              </Table.Td>
              <Table.Td>{vat(c.vat_included)}</Table.Td>
              <Table.Td>
                <Anchor href={c.source_url} target="_blank" rel="noreferrer" size="sm">
                  {new URL(c.source_url).hostname}
                </Anchor>
                <div className="muted small">Nguồn ghi {dateText(c.source_date)}</div>
              </Table.Td>
              <Table.Td>
                {dateText(c.check_date)}
                {c.stale && (
                  <>
                    {' '}
                    <StatusBadge tone="major" size="xs" title="Kiểm lần cuối quá 90 ngày">
                      Cũ
                    </StatusBadge>
                  </>
                )}
              </Table.Td>
              <Table.Td>
                <StatusBadge tone={CONFIDENCE[c.confidence][1]}>
                  {CONFIDENCE[c.confidence][0]}
                </StatusBadge>
              </Table.Td>
              <Table.Td className="small">{c.note ?? '—'}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
    </div>
  );
}
