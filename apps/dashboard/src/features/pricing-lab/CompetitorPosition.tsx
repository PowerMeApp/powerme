/**
 * T257 where a price sits among competitor prices (Vietnam, energy per kWh, usable, not stale, not
 * a prepaid package): % from the median and how many reference prices it is above. Only props.
 */
import { Anchor } from '@mantine/core';
import type { CompetitorPrice } from '@powerme/shared';
import { Link } from 'react-router';
import { Notice } from '../../ui/Notice';
import { vnd } from '../pricing/format';
import { aboveText, competitorLabel, competitorPosition, positionText } from './model';

/** One table cell: "Cao hơn 4,9% so với trung vị · cao hơn 3 trong 4 giá tham chiếu". */
export function positionCell(price: number | null, refs: readonly CompetitorPrice[]) {
  if (!refs.length) return 'Chưa đủ dữ liệu';
  const p = competitorPosition(price, refs);
  if (!p) return '—';
  return `${positionText(p)} · ${aboveText(p)}`;
}

export function CompetitorPosition({
  price,
  refs,
  link = '/admin/competitor-prices',
}: {
  /** Average draft price per kWh, VAT included (from the API); null = no energy. */
  price: number | null;
  refs: readonly CompetitorPrice[];
  /** Null: no link (an Operator account has no competitor-price screen). */
  link?: string | null;
}) {
  const p = competitorPosition(price, refs);
  return (
    <div className="lab-position">
      {!refs.length ? (
        <p>Chưa đủ dữ liệu giá đối thủ để so sánh.</p>
      ) : !p ? (
        <p>—</p>
      ) : (
        <>
          <p>
            <b>{positionText(p)}</b> ({vnd(Math.round(p.median))}/kWh). Giá nháp trung bình{' '}
            {aboveText(p)}.
          </p>
          <p className="muted small">
            So với {p.total} giá:{' '}
            {refs
              .map(
                (r) =>
                  `${r.operator} ${r.price_vnd.toLocaleString('vi-VN')} (${competitorLabel(r.time_band)})`,
              )
              .join('; ')}
            .
          </p>
          {p.vatUnknown && (
            <Notice tone="warn" role="note">
              Có giá tham chiếu không ghi rõ đã gồm VAT hay chưa, so sánh có thể lệch.
            </Notice>
          )}
        </>
      )}
      {link && (
        <Anchor component={Link} to={link} size="sm">
          Xem bảng giá đối thủ
        </Anchor>
      )}
    </div>
  );
}
