/**
 * T234 — kết quả giả lập: bảng so sánh, biểu đồ cột chồng theo khung, bảng phân rã từng bảng giá.
 * Chỉ hiển thị số CSMS trả về.
 */
import { BarChart } from '@mantine/charts';
import { Table } from '@mantine/core';
import type { SimulatePricingResponse, SimulatedTariffResult } from '@powerme/shared';
import { vnd } from '../billing/format';
import { DataTable } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { StatCard } from '../../ui/StatCard';
import { chartData, kwh, segmentLabel, vnTime } from './model';

/** Bảng màu phân loại (như HomeInsights), lặp lại khi có nhiều khung hơn số màu. */
const PALETTE = [
  '#00b39b',
  '#6b8cff',
  '#b98f25',
  '#d0659b',
  '#4fa3d1',
  '#8a7ad6',
  '#c2703d',
  '#5aa36b',
];
const CLOCK: Record<string, string> = {
  cp: 'đồng hồ trụ',
  cp_offset: 'đồng hồ trụ đã chỉnh độ lệch',
  csms: 'giờ hệ thống (cả phiên một khung giá)',
};
const dash = <span className="muted">—</span>;
const signed = (n: number) => (n > 0 ? `+${vnd(n)}` : vnd(n));

function Breakdown({ r }: { r: SimulatedTariffResult }) {
  return (
    <section className="sim-breakdown" aria-label={`Phân rã ${r.tariff.name}`}>
      <h3>{r.tariff.name}</h3>
      <DataTable minWidth={720}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col">Khung</Table.Th>
            <Table.Th scope="col">Từ</Table.Th>
            <Table.Th scope="col">Đến</Table.Th>
            <Table.Th scope="col">Điện năng</Table.Th>
            <Table.Th scope="col">Giá</Table.Th>
            <Table.Th scope="col">Thành tiền</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {r.segments.map((s) => (
            <Table.Tr key={`${s.from}-${s.label}`}>
              <Table.Td>{segmentLabel(r, s)}</Table.Td>
              <Table.Td className="nowrap">{vnTime(s.from)}</Table.Td>
              <Table.Td className="nowrap">{vnTime(s.to)}</Table.Td>
              <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
              <Table.Td className="nowrap">{vnd(s.price_per_kwh_vnd)}/kWh</Table.Td>
              <Table.Td className="nowrap sim-money">{vnd(s.amount_vnd)}</Table.Td>
            </Table.Tr>
          ))}
          {r.rounding_vnd !== 0 && (
            <Table.Tr>
              <Table.Td colSpan={5} className="muted">
                Làm tròn (tiền cả phiên làm tròn một lần)
              </Table.Td>
              <Table.Td className="nowrap sim-money">{signed(r.rounding_vnd)}</Table.Td>
            </Table.Tr>
          )}
          {r.time_fee_vnd > 0 && (
            <Table.Tr>
              <Table.Td colSpan={5}>Phí theo phút</Table.Td>
              <Table.Td className="nowrap sim-money">{vnd(r.time_fee_vnd)}</Table.Td>
            </Table.Tr>
          )}
          <Table.Tr>
            <Table.Td colSpan={5} className="cell-title">
              Tổng
            </Table.Td>
            <Table.Td className="cell-title nowrap sim-money">{vnd(r.total_vnd)}</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </DataTable>
    </section>
  );
}

/** Chiều rộng biểu đồ khi in: A4 dọc (210 mm) trừ lề 2 × 10 mm ≈ 718 px, chừa rộng cho chắc. */
export const PRINT_CHART_WIDTH = 640;

export function SimulationResults({
  result,
  printing = false,
}: {
  result: SimulatePricingResponse;
  /** Đang in: biểu đồ vẽ với chiều rộng cố định, không phụ thuộc bề rộng màn hình. */
  printing?: boolean;
}) {
  const { source, results } = result;
  const session = source.kind === 'session';
  const capped = results[0]?.credit_capped_vnd ?? 0;
  const discounts = results[0]?.discounts_vnd ?? 0;
  const { data, labels } = chartData(results);
  return (
    <div className="sim-results">
      <p className="muted sim-source">
        {session ? `Phiên #${source.session_id}` : 'Đơn hàng giả định (công suất đều)'} ·{' '}
        {vnTime(source.start)} → {vnTime(source.end)} · {kwh(source.energy_wh)}
        {source.kind === 'session' && <> · tính theo {CLOCK[source.pricing_clock]}</>}
      </p>
      {session && capped > 0 && (
        <Notice tone="warn">
          Phiên bị dừng vì hết credit: chỉ trừ được {vnd(results[0]!.actual_billed_vnd ?? 0)}, thiếu{' '}
          {vnd(capped)} so với giá đầy đủ. Vì vậy chênh lệch khác 0 kể cả với bảng giá của trạm.
        </Notice>
      )}
      {session && discounts > 0 && (
        <Notice tone="info">
          Phiên này đã được trừ {vnd(discounts)} ưu đãi; các mức giá giả lập chưa trừ ưu đãi.
        </Notice>
      )}
      <StatCard label="So sánh" title="Tổng mỗi bảng giá" className="sim-compare">
        <DataTable minWidth={760}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Bảng giá</Table.Th>
              <Table.Th scope="col">Tiền điện</Table.Th>
              <Table.Th scope="col">Phí theo phút</Table.Th>
              <Table.Th scope="col">Tổng</Table.Th>
              {session && <Table.Th scope="col">Đã trừ</Table.Th>}
              {session && <Table.Th scope="col">Chênh lệch</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {results.map((r) => (
              <Table.Tr key={r.tariff.id} aria-label={`Kết quả ${r.tariff.name}`}>
                <Table.Td className="cell-title">{r.tariff.name}</Table.Td>
                <Table.Td className="nowrap sim-money">{vnd(r.energy_total_vnd)}</Table.Td>
                <Table.Td className="nowrap sim-money">
                  {r.time_fee_vnd ? vnd(r.time_fee_vnd) : dash}
                </Table.Td>
                <Table.Td className="nowrap sim-money">{vnd(r.total_vnd)}</Table.Td>
                {session && (
                  <Table.Td className="nowrap sim-money">{vnd(r.actual_billed_vnd ?? 0)}</Table.Td>
                )}
                {session && (
                  <Table.Td className="nowrap sim-money">{signed(r.diff_vnd ?? 0)}</Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      </StatCard>
      <StatCard
        label="Theo khung giờ"
        title="Tiền theo khung của mỗi bảng giá"
        className="sim-chart"
      >
        <div
          className="sim-chart-box"
          style={printing ? { width: PRINT_CHART_WIDTH } : undefined}
          data-printing={printing || undefined}
        >
          <BarChart
            h={300}
            data={data}
            dataKey="tariff"
            type="stacked"
            series={labels.map((name, i) => ({ name, color: PALETTE[i % PALETTE.length]! }))}
            withLegend={labels.length <= 12}
            legendProps={{ verticalAlign: 'bottom', height: 48 }}
            valueFormatter={(v) => vnd(v)}
            maxBarWidth={48}
            tickLine="none"
            gridAxis="y"
            strokeDasharray="3 3"
            gridColor="var(--line-soft)"
            barProps={{ isAnimationActive: false }}
          />
        </div>
      </StatCard>
      <StatCard label="Phân rã" title="Từng khung của mỗi bảng giá">
        {results.map((r) => (
          <Breakdown key={r.tariff.id} r={r} />
        ))}
      </StatCard>
    </div>
  );
}
