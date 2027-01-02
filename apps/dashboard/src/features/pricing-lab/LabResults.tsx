/**
 * T257 result of one Pricing Lab simulation, every amount as the CSMS sent it: totals (actual /
 * draft / difference), the same columns by band and by site (an actual / draft pair in one cell, so
 * every column fits at 1440 px), a bar chart of gross margin by band,
 * and what the numbers rest on (sessions counted and skipped with the reason, assumptions, EVN
 * price and source, the API's notes). Null (no energy) shows "—"; a negative margin says "lỗ".
 * The dashboard adds only the 100 km cost and the competitor position. Only props.
 */
import { BarChart } from '@mantine/charts';
import { Anchor, Table } from '@mantine/core';
import type {
  CompetitorPrice,
  PricingLabBlock,
  PricingLabSimulation,
  PricingLabSkipReason,
} from '@powerme/shared';
import type { ReactNode } from 'react';
import { DataTable } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Section } from '../../ui/PageHeader';
import { StatCard } from '../../ui/StatCard';
import { StatusBadge } from '../../ui/StatusBadge';
import { compactVnd } from '../insights/insightsModel';
import { BAND, dayLabel, vnd } from '../pricing/format';
import { positionCell } from './CompetitorPosition';
import { cost100km, SKIP_REASON, VOLTAGE } from './model';

const kwh = (wh: number) =>
  `${(wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} kWh`;

/** An amount; negative ones are marked "lỗ" (not by colour only). */
export function Money({ value, perKwh = false }: { value: number | null; perKwh?: boolean }) {
  if (value === null) return <>—</>;
  const text = `${vnd(value)}${perKwh ? '/kWh' : ''}`;
  return value < 0 ? (
    <span className="lab-loss">
      {text}{' '}
      <StatusBadge tone="critical" size="xs">
        lỗ
      </StatusBadge>
    </span>
  ) : (
    <>{text}</>
  );
}

const SERIES = [
  { name: 'Thực tế', color: '#8a94a6' },
  { name: 'Nháp', color: '#00b39b' },
];

const signed = (n: number) => (n > 0 ? `+${vnd(n)}` : n < 0 ? `−${vnd(-n)}` : vnd(0));

function Totals({
  label,
  actual,
  draft,
  diff,
  diffLabel = 'Chênh lệch',
}: {
  label: string;
  actual: ReactNode;
  draft: ReactNode;
  diff: ReactNode;
  /** Name of the third row (a difference, or another figure such as the energy). */
  diffLabel?: string;
}) {
  return (
    <StatCard label={label}>
      <dl className="lab-compare">
        <div>
          <dt>Thực tế</dt>
          <dd>{actual}</dd>
        </div>
        <div>
          <dt>Nháp</dt>
          <dd>{draft}</dd>
        </div>
        <div>
          <dt>{diffLabel}</dt>
          <dd>{diff}</dd>
        </div>
      </dl>
    </StatCard>
  );
}

/** An actual / draft pair in one cell: two labelled lines. */
function Pair({ actual, draft }: { actual: ReactNode; draft: ReactNode }) {
  return (
    <dl className="lab-pair">
      <div>
        <dt>Thực tế</dt>
        <dd>{actual}</dd>
      </div>
      <div>
        <dt>Nháp</dt>
        <dd>{draft}</dd>
      </div>
    </dl>
  );
}

interface Row extends PricingLabBlock {
  key: string;
  name: ReactNode;
  /** Row name for screen readers and tests. */
  label: string;
  sessions?: number;
}

function ResultTable({
  label,
  head,
  rows,
  kwh100,
  refs,
  withSessions,
}: {
  label: string;
  head: string;
  rows: Row[];
  kwh100: number | null;
  refs: readonly CompetitorPrice[];
  withSessions?: boolean;
}) {
  return (
    <DataTable label={label} minWidth={880} maxHeight="none">
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">{head}</Table.Th>
          {withSessions && <Table.Th scope="col">Phiên</Table.Th>}
          <Table.Th scope="col">Điện năng</Table.Th>
          <Table.Th scope="col">Doanh thu</Table.Th>
          <Table.Th scope="col">Tiền điện EVN</Table.Th>
          <Table.Th scope="col">Lãi gộp/kWh</Table.Th>
          <Table.Th scope="col">Chi phí 100 km (nháp)</Table.Th>
          <Table.Th scope="col" className="lab-position-col">
            So với đối thủ (nháp)
          </Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => {
          const c = cost100km(kwh100, r.draft.avg_price_per_kwh_vnd);
          return (
            <Table.Tr
              key={r.key}
              aria-label={r.label}
              data-tone={r.draft.gross_margin_vnd < 0 ? 'critical' : undefined}
            >
              <Table.Th scope="row">{r.name}</Table.Th>
              {withSessions && <Table.Td>{r.sessions}</Table.Td>}
              <Table.Td className="nowrap">{kwh(r.energy_wh)}</Table.Td>
              <Table.Td className="nowrap">
                <Pair
                  actual={<Money value={r.actual.revenue_vnd} />}
                  draft={<Money value={r.draft.revenue_vnd} />}
                />
              </Table.Td>
              <Table.Td className="nowrap">
                <Money value={r.draft.energy_cost_vnd} />
              </Table.Td>
              <Table.Td className="nowrap">
                <Pair
                  actual={<Money value={r.actual.gross_margin_per_kwh_vnd} perKwh />}
                  draft={<Money value={r.draft.gross_margin_per_kwh_vnd} perKwh />}
                />
              </Table.Td>
              <Table.Td className="nowrap">{c === null ? '—' : vnd(c)}</Table.Td>
              <Table.Td>{positionCell(r.draft.avg_price_per_kwh_vnd, refs)}</Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </DataTable>
  );
}

export function LabResults({
  data,
  kwh100,
  refs,
  ownPriceSites,
}: {
  data: PricingLabSimulation;
  /** kWh per 100 km chosen in the 100 km block; null = not chosen. */
  kwh100: number | null;
  refs: readonly CompetitorPrice[];
  /** Sites with their own price (marked when the draft is the default price); empty = none. */
  ownPriceSites?: ReadonlySet<string>;
}) {
  const t = data.totals;
  const a = data.assumptions;
  const skipped = (Object.keys(data.skipped.by_reason) as PricingLabSkipReason[]).filter(
    (k) => data.skipped.by_reason[k] > 0,
  );
  const basis = (
    <Section label="Cơ sở tính">
      <ul className="lab-basis">
        <li>
          Đã tính {data.sessions_priced} phiên đã quyết toán từ {dayLabel(data.range.from)} đến{' '}
          {dayLabel(data.range.to)} (giờ Việt Nam). Số phiên và điện năng giữ nguyên như thực tế,
          không đoán khách tăng hay giảm khi giá đổi.
        </li>
        <li>
          Bỏ qua {data.skipped.total} phiên
          {skipped.length > 0 &&
            `: ${skipped.map((k) => `${SKIP_REASON[k]} (${data.skipped.by_reason[k]})`).join('; ')}`}
          .
        </li>
        <li>
          Giả định: {VOLTAGE[a.voltage]}, hiệu suất sạc {a.efficiency_percent}%, VAT {a.vat_percent}
          %.
        </li>
        <li>
          Giá EVN (chưa VAT) từ {dayLabel(a.evn.effective_from)}: thấp điểm{' '}
          {vnd(a.evn.prices_ex_vat_per_kwh_vnd.off_peak)}, bình thường{' '}
          {vnd(a.evn.prices_ex_vat_per_kwh_vnd.normal)}, cao điểm{' '}
          {vnd(a.evn.prices_ex_vat_per_kwh_vnd.peak)} mỗi kWh. {a.evn.basis}.{' '}
          <Anchor href={a.evn.source_url} target="_blank" rel="noreferrer">
            Nguồn
          </Anchor>{' '}
          (kiểm ngày {dayLabel(a.evn.checked_at.slice(0, 10))}).
        </li>
        {t.credit_capped_vnd > 0 && (
          <li>
            Doanh thu thực tế có {vnd(t.credit_capped_vnd)} bị kẹp theo số dư ví khi quyết toán.
          </li>
        )}
        {t.discounts_vnd > 0 && (
          <li>
            Các phiên này đã được trừ {vnd(t.discounts_vnd)} ưu đãi gói và khuyến mãi; doanh thu và
            lãi gộp ở trên chưa trừ khoản này.
          </li>
        )}
        {data.notes.map((n) => (
          <li key={n} className="muted">
            {n}
          </li>
        ))}
      </ul>
    </Section>
  );

  if (data.sessions_priced === 0)
    return (
      <>
        <Notice tone="info">
          Không có phiên sạc nào tính được trong khoảng {dayLabel(data.range.from)} –{' '}
          {dayLabel(data.range.to)} với các trạm đã chọn, nên chưa có số liệu để so sánh.
        </Notice>
        {basis}
      </>
    );

  const own = ownPriceSites ?? new Set<string>();
  const bandRows: Row[] = data.by_band.map((b) => ({
    ...b,
    key: b.band,
    name: BAND[b.band][0],
    label: BAND[b.band][0],
  }));
  const siteRows: Row[] = data.by_site.map((s) => ({
    ...s,
    key: s.site_id,
    label: s.site_name,
    name: (
      <>
        {s.site_name}
        {own.has(s.site_id) && (
          <>
            {' '}
            <StatusBadge tone="gold" size="xs" title="Giá chung mới không áp cho trạm này">
              Có giá riêng
            </StatusBadge>
          </>
        )}
      </>
    ),
  }));
  const chart = data.by_band.map((b) => ({
    band: BAND[b.band][0],
    'Thực tế': b.actual.gross_margin_vnd,
    Nháp: b.draft.gross_margin_vnd,
  }));

  return (
    <>
      <div className="tiles lab-totals">
        <Totals
          label="Doanh thu"
          actual={<Money value={t.actual.revenue_vnd} />}
          draft={<Money value={t.draft.revenue_vnd} />}
          diff={signed(t.diff_revenue_vnd)}
        />
        <Totals
          label="Tiền điện EVN"
          actual={<Money value={t.actual.energy_cost_vnd} />}
          draft={<Money value={t.draft.energy_cost_vnd} />}
          diff="Không đổi theo giá bán"
        />
        <Totals
          label="Lãi gộp"
          actual={<Money value={t.actual.gross_margin_vnd} />}
          draft={<Money value={t.draft.gross_margin_vnd} />}
          diff={signed(t.diff_margin_vnd)}
        />
        <Totals
          label="Lãi gộp/kWh"
          actual={<Money value={t.actual.gross_margin_per_kwh_vnd} perKwh />}
          draft={<Money value={t.draft.gross_margin_per_kwh_vnd} perKwh />}
          diffLabel="Điện năng"
          diff={kwh(t.energy_wh)}
        />
      </div>
      <Section label="Theo khung giờ">
        <ResultTable
          label="Kết quả theo khung giờ"
          head="Khung"
          rows={bandRows}
          kwh100={kwh100}
          refs={refs}
        />
        <figure className="lab-chart" aria-label="Lãi gộp theo khung giờ, thực tế và nháp">
          <BarChart
            h={260}
            data={chart}
            dataKey="band"
            series={SERIES}
            withBarValueLabel
            valueFormatter={(v) => vnd(v)}
            // Short labels on one line ("252 k", "−5 k"); the tooltip keeps the full amount.
            valueLabelProps={{ formatter: (v: unknown) => compactVnd(Number(v)) }}
            yAxisProps={{ tickFormatter: compactVnd, width: 64 }}
            maxBarWidth={40}
            tickLine="none"
            gridAxis="y"
            strokeDasharray="3 3"
            gridColor="var(--line-soft)"
            barProps={{ isAnimationActive: false }}
          />
          {/* Own legend: in the order of the bars (actual, then draft). */}
          <ul className="lab-legend" aria-label="Chú giải">
            {SERIES.map((s) => (
              <li key={s.name}>
                <span className="lab-legend-swatch" style={{ background: s.color }} aria-hidden />
                {s.name}
              </li>
            ))}
          </ul>
          <figcaption className="muted small">
            Lãi gộp theo khung, cột trái là thực tế, cột phải là nháp; số liệu như bảng ở trên.
          </figcaption>
        </figure>
      </Section>
      <Section label="Theo trạm">
        <ResultTable
          label="Kết quả theo trạm"
          head="Trạm"
          rows={siteRows}
          kwh100={kwh100}
          refs={refs}
          withSessions
        />
      </Section>
      {basis}
    </>
  );
}
