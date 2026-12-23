/**
 * Tabs of the session page (T223): Tổng quan, Chi phí theo khung giờ, Thanh toán, Biểu đồ điện năng,
 * Lịch sử trạng thái, Đối soát. Each one reads the session detail already loaded by the page; the
 * status history is its own request, made when its tab opens.
 */
import { gunLabel } from '../chargePoints/connectorPolicy';
import { AreaChart, LineChart } from '@mantine/charts';
import { Anchor, Loader, Stack, Table, Text } from '@mantine/core';
import { Link } from 'react-router';
import type { SessionDetailView } from '@powerme/shared';
import {
  errorMessage,
  useSessionEnergySeriesQuery,
  useSessionStatusHistoryQuery,
  type ApiError,
  type SessionScope,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { HistoryTable } from '../../ui/HistoryTable';
import { Notice } from '../../ui/Notice';
import { Section } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { Corrections, CreditCorrectionPanel } from '../admin-sessions/CreditCorrection';
import {
  actorText,
  chargeModeText,
  kwh,
  ORIGIN,
  PAYMENT,
  RECORD,
  SESSION_EVENT,
  SESSION_POLL_MS,
  SESSION_STATUS,
  STOP_REASON,
  vnd,
} from './format';
import { BAND } from '../pricing/format';
import { sessionsPath } from './SessionList';

type S = SessionDetailView;

function InfoList({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="info-list">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "1 giờ 5 phút" between two instants (to now while running). */
export function duration(from: string, to: string | null): string {
  const min = Math.max(
    0,
    Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 60_000),
  );
  const h = Math.floor(min / 60);
  return h ? `${h} giờ ${min % 60} phút` : `${min} phút`;
}

const money = (n: number | null | undefined) => (n === null || n === undefined ? '—' : vnd(n));

export function OverviewTab({ s, scope }: { s: S; scope: SessionScope }) {
  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, 'muted'];
  const op = scope === 'operator';
  const site = s.site_id ? (
    <Anchor
      component={Link}
      to={op ? `/operator/stations/${s.site_id}` : `/admin/sites/${s.site_id}`}
    >
      {s.site_name ?? `Trạm #${s.site_id}`}
    </Anchor>
  ) : (
    (s.site_name ?? '—')
  );
  const cpLabel = s.display_code ? `${s.display_code} (${s.serial_number})` : s.serial_number;
  const cp = op ? (
    <Anchor component={Link} to={`/operator/charge-points/${s.charge_point_id}`}>
      {cpLabel}
    </Anchor>
  ) : (
    cpLabel
  );
  const connector = (
    <>
      {op ? (
        <Anchor component={Link} to={`/operator/charge-points/${s.charge_point_id}`}>
          Súng {gunLabel(s.connector_no)}
        </Anchor>
      ) : (
        `Súng ${gunLabel(s.connector_no)}`
      )}
      {s.connector_id && (
        <div className="small">
          <Anchor
            component={Link}
            to={`${sessionsPath(scope)}?connector_id=${s.connector_id}&charge_point_id=${s.charge_point_id}`}
          >
            Các phiên khác ở súng này
          </Anchor>
        </div>
      )}
    </>
  );
  const driverName = s.driver
    ? [s.driver.full_name, s.driver.email].filter(Boolean).join(' · ') || `#${s.driver.id}`
    : 'Chưa gắn tài xế';
  // T228: the Admin opens the customer page from here (the Operator never gets the driver).
  const driver =
    s.driver && scope === 'admin' ? (
      <Anchor key="driver" component={Link} to={`/admin/customers/${s.driver.id}`}>
        {driverName}
      </Anchor>
    ) : (
      driverName
    );
  const meter =
    s.meter_start_wh !== undefined
      ? ` (công tơ ${kwh(s.meter_start_wh)} → ${kwh(s.meter_stop_wh ?? null)})`
      : '';
  return (
    <InfoList
      rows={[
        [
          'Trạng thái',
          <StatusBadge key="st" tone={tone}>
            {label}
          </StatusBadge>,
        ],
        ['Chế độ sạc', chargeModeText(s.billing_mode, s.limit_value)],
        ['Bắt đầu', when(s.started_at)],
        ['Kết thúc', s.ended_at ? when(s.ended_at) : 'Chưa kết thúc'],
        ['Thời lượng', duration(s.started_at, s.ended_at)],
        [
          'Giờ trên trụ',
          s.cp_started_at ? `${when(s.cp_started_at)} – ${when(s.cp_stopped_at)}` : '—',
        ],
        ['Điện năng', `${kwh(s.energy_wh)}${meter}`],
        ['Lý do dừng', s.stop_reason ? (STOP_REASON[s.stop_reason] ?? s.stop_reason) : '—'],
        ['Nguồn', ORIGIN[s.origin] ?? s.origin],
        ['Thẻ / idTag', s.id_tag ?? '—'],
        ['Tài xế', driver],
        [
          'Dòng xe',
          s.vehicle
            ? [s.vehicle.model_name, s.vehicle.plate_number].filter(Boolean).join(' · ') || '—'
            : '—',
        ],
        ['Trạm', site],
        ['Trụ', cp],
        ['Súng', connector],
      ]}
    />
  );
}

export function CostTab({ s }: { s: S }) {
  const segments = s.segments ?? [];
  const rounding = s.rounding_vnd ?? 0;
  // T221: Σ segments + rounding − credit_capped = amount debited (credit ran short at settlement).
  const capped = s.credit_capped_vnd ?? 0;
  const sum = segments.reduce((n, g) => n + g.amount_vnd, 0);
  return (
    <Stack gap="sm">
      {s.pricing_note && <Notice tone="warn">{s.pricing_note}</Notice>}
      {segments.length === 0 ? (
        <EmptyState>
          Chưa có chi phí theo khung giờ (phiên chưa quyết toán hoặc không tính tiền).
        </EmptyState>
      ) : (
        <DataTable label="Chi phí theo khung giờ" minWidth={760} maxHeight="none">
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Khung giờ</Table.Th>
              <Table.Th scope="col">Từ</Table.Th>
              <Table.Th scope="col">Đến</Table.Th>
              <Table.Th scope="col">Điện năng</Table.Th>
              <Table.Th scope="col">Đơn giá</Table.Th>
              <Table.Th scope="col">Thành tiền</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {segments.map((g, i) => (
              <Table.Tr key={`${g.from}-${i}`}>
                <Table.Td>{BAND[g.label]?.[0] ?? g.label}</Table.Td>
                <Table.Td className="nowrap">{when(g.from)}</Table.Td>
                <Table.Td className="nowrap">{when(g.to)}</Table.Td>
                <Table.Td className="nowrap">{kwh(g.energy_wh)}</Table.Td>
                <Table.Td className="nowrap">{vnd(g.price_per_kwh_vnd)}/kWh</Table.Td>
                <Table.Td className="nowrap">{vnd(g.amount_vnd)}</Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr aria-label="Làm tròn">
              <Table.Td colSpan={5}>Làm tròn</Table.Td>
              <Table.Td className="nowrap">{vnd(rounding)}</Table.Td>
            </Table.Tr>
            {capped > 0 && (
              <Table.Tr aria-label="Thiếu credit">
                <Table.Td colSpan={5}>Thiếu credit (chỉ trừ số credit còn lại)</Table.Td>
                <Table.Td className="nowrap">−{vnd(capped)}</Table.Td>
              </Table.Tr>
            )}
            <Table.Tr aria-label="Tổng">
              <Table.Td colSpan={5}>
                <b>Tổng</b>
              </Table.Td>
              <Table.Td className="nowrap">
                <b>{vnd(sum + rounding - capped)}</b>
              </Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </DataTable>
      )}
    </Stack>
  );
}

export function PaymentTab({ s, scope }: { s: S; scope: SessionScope }) {
  const corrections = s.adjustments ?? s.corrections ?? [];
  const corrected = s.corrected_vnd ?? corrections.reduce((n, c) => n + c.amount_vnd, 0);
  const debit = s.debit_vnd ?? null;
  return (
    <Stack gap="md">
      <InfoList
        rows={[
          ['Hình thức thanh toán', PAYMENT[s.payment_mode] ?? s.payment_mode],
          ['Đã trừ', money(debit)],
          ['Đã hoàn lại (sửa số tiền)', vnd(corrected)],
          ['Thực thu', debit === null ? '—' : vnd(debit - corrected)],
          [
            'Điểm đã tích',
            s.points_earned === null || s.points_earned === undefined
              ? '—'
              : String(s.points_earned),
          ],
          ...(s.correctable_vnd !== undefined
            ? ([['Còn sửa được', vnd(s.correctable_vnd)]] as [string, string][])
            : []),
        ]}
      />
      {scope === 'admin' && s.correctable_vnd !== undefined && (
        <CreditCorrectionPanel
          s={{
            id: s.id,
            correctable_vnd: s.correctable_vnd,
            correction_blocked_reason: s.correction_blocked_reason ?? null,
            driver: s.driver ?? null,
          }}
        />
      )}
      <Section label="Các lần sửa">
        <Corrections items={corrections} />
      </Section>
    </Stack>
  );
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });

const num = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

const RUNNING = ['active', 'paused', 'orphaned'];

/** Energy and power of the whole session, computed by the CSMS; reloads while it is running. */
export function EnergyTab({ s, scope }: { s: S; scope: SessionScope }) {
  const { data, error, isLoading } = useSessionEnergySeriesQuery(
    { scope, id: s.id },
    RUNNING.includes(s.status)
      ? { pollingInterval: SESSION_POLL_MS, skipPollingIfUnfocused: true }
      : {},
  );
  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  // 404: a CSMS without this route yet (the page itself already loaded the session). Not the same as
  // a session without samples.
  if (error && !data)
    return (error as ApiError).status === 404 ? (
      <EmptyState>
        Máy chủ chưa hỗ trợ biểu đồ điện năng. Hãy cập nhật và khởi động lại CSMS.
      </EmptyState>
    ) : (
      <Notice tone="error">{errorMessage(error)}</Notice>
    );
  const energy = (data?.energy ?? []).map((p) => ({ time: clock(p.at), kwh: p.kwh }));
  const power = (data?.power ?? []).map((p) => ({ time: clock(p.at), kw: p.kw }));
  if (!data || (energy.length === 0 && power.length === 0))
    return <EmptyState>Chưa có số đo điện năng của phiên này.</EmptyState>;
  const thinned = data.energy_total > energy.length || data.power_total > power.length;
  return (
    <Stack gap="md">
      {thinned && (
        <Text size="sm" c="dimmed">
          Phiên dài: mỗi biểu đồ vẽ tối đa {Math.max(energy.length, power.length)} điểm cách đều.
        </Text>
      )}
      {data.replayed_total > 0 && (
        <Notice tone="warn">
          {data.replayed_total} số đo được trụ gửi lại sau khi nối lại (gửi bù).
        </Notice>
      )}
      {energy.length > 0 && (
        <Section label="Điện năng đã sạc (kWh)">
          <Text size="sm" c="dimmed">
            {data.energy_total.toLocaleString('vi-VN')} số đo · cuối cùng {num(energy.at(-1)!.kwh)}{' '}
            kWh
          </Text>
          <AreaChart
            h={260}
            data={energy}
            dataKey="time"
            series={[{ name: 'kwh', label: 'Điện năng (kWh)', color: 'teal.6' }]}
            curveType="monotone"
            withDots={false}
            valueFormatter={num}
            xAxisProps={{ minTickGap: 24 }}
          />
        </Section>
      )}
      {power.length > 0 && (
        <Section label="Công suất (kW)">
          <LineChart
            h={220}
            data={power}
            dataKey="time"
            series={[{ name: 'kw', label: 'Công suất (kW)', color: 'blue.5' }]}
            curveType="monotone"
            withDots={false}
            valueFormatter={num}
            xAxisProps={{ minTickGap: 24 }}
          />
        </Section>
      )}
    </Stack>
  );
}

export function HistoryTab({ id, scope }: { id: string; scope: SessionScope }) {
  const { data, error, isLoading } = useSessionStatusHistoryQuery({ scope, id });
  const missing = (error as ApiError | undefined)?.status === 404;
  return (
    <Stack gap="md">
      <PartialNote shown={data?.items.length} total={data?.total} what="lần đổi trạng thái" />
      <HistoryTable
        label="Lịch sử trạng thái phiên"
        loading={isLoading}
        error={
          error && !data
            ? missing
              ? 'Máy chủ chưa trả lịch sử trạng thái của phiên này.'
              : errorMessage(error)
            : undefined
        }
        labels={SESSION_STATUS}
        rows={data?.items.map((h) => ({
          id: h.id,
          at: h.occurred_at,
          from: h.from_status,
          to: h.to_status,
          actor: actorText(h.actor, h.actor_email),
          reason: [SESSION_EVENT[h.event] ?? h.event, h.note].filter(Boolean).join(' — '),
        }))}
      />
    </Stack>
  );
}

/** T222 returns at most the newest 100 rows of a list; say so when there are more. */
function PartialNote({ shown, total, what }: { shown?: number; total?: number; what: string }) {
  if (shown === undefined || total === undefined || total <= shown) return null;
  return (
    <Text size="sm" c="dimmed">
      Đang hiện {shown.toLocaleString('vi-VN')} {what} mới nhất trên tổng{' '}
      {total.toLocaleString('vi-VN')}.
    </Text>
  );
}

const PAUSE: Record<string, string> = { ev: 'Xe tạm dừng', evse: 'Trụ tạm dừng' };

/** Unreviewed reconciliation records (count on the tab). */
export const openRecords = (s: S) =>
  (s.reconciliation_records ?? []).filter((r) => !r.reviewed).length;

export function ReconciliationTab({ s }: { s: S }) {
  // T222 sends pauses and records on the Admin route only.
  const telemetry = s.pauses !== undefined || s.reconciliation_records !== undefined;
  const pauses = s.pauses ?? [];
  const records = s.reconciliation_records ?? [];
  return (
    <Stack gap="md">
      {s.has_conflict && (
        <Notice tone="warn">Phiên có xung đột số đo: cần đối chiếu trước khi tính tiền.</Notice>
      )}
      {s.delivered_offline && (
        <Notice tone="warn">
          Dữ liệu phiên được trụ gửi bù sau khi mất kết nối (offline); thời điểm theo đồng hồ trụ.
        </Notice>
      )}
      {!s.has_conflict && !s.delivered_offline && (
        <Text size="sm" c="dimmed">
          Không có cờ offline hay xung đột số đo.
        </Text>
      )}
      {telemetry && (
        <>
          <Section label="Tạm dừng">
            <PartialNote shown={s.pauses?.length} total={s.pauses_total} what="lần tạm dừng" />
            {pauses.length === 0 ? (
              <EmptyState>Phiên không có lần tạm dừng nào.</EmptyState>
            ) : (
              <DataTable label="Các lần tạm dừng" minWidth={600} maxHeight="none">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">Tạm dừng lúc</Table.Th>
                    <Table.Th scope="col">Sạc lại lúc</Table.Th>
                    <Table.Th scope="col">Thời gian</Table.Th>
                    <Table.Th scope="col">Nguyên nhân</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {pauses.map((p) => (
                    <Table.Tr key={p.paused_at}>
                      <Table.Td className="nowrap">{when(p.paused_at)}</Table.Td>
                      <Table.Td className="nowrap">
                        {p.resumed_at ? when(p.resumed_at) : 'Chưa sạc lại'}
                      </Table.Td>
                      <Table.Td className="nowrap">{duration(p.paused_at, p.resumed_at)}</Table.Td>
                      <Table.Td>{PAUSE[p.pause_cause] ?? p.pause_cause}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </DataTable>
            )}
          </Section>
          <Section label="Bản ghi đối soát">
            <PartialNote
              shown={s.reconciliation_records?.length}
              total={s.reconciliation_records_total}
              what="bản ghi"
            />
            {records.length === 0 ? (
              <EmptyState>Chưa có bản ghi đối soát.</EmptyState>
            ) : (
              <DataTable label="Bản ghi đối soát" minWidth={860} maxHeight="none">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th scope="col">Thời điểm</Table.Th>
                    <Table.Th scope="col">Loại</Table.Th>
                    <Table.Th scope="col">Khoảng mất số đo</Table.Th>
                    <Table.Th scope="col">Chênh lệch</Table.Th>
                    <Table.Th scope="col">Đã xem</Table.Th>
                    <Table.Th scope="col">Kết luận</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {records.map((r) => (
                    <Table.Tr key={r.id} data-tone={r.reviewed ? undefined : 'major'}>
                      <Table.Td className="nowrap">{when(r.created_at)}</Table.Td>
                      <Table.Td title={r.kind}>{RECORD[r.kind] ?? r.kind}</Table.Td>
                      <Table.Td className="nowrap">
                        {r.gap_start ? `${when(r.gap_start)} – ${when(r.gap_end)}` : '—'}
                      </Table.Td>
                      <Table.Td className="nowrap">
                        {r.energy_difference_wh === null || r.energy_difference_wh === undefined
                          ? '—'
                          : `${r.energy_difference_wh.toLocaleString('vi-VN')} Wh`}
                      </Table.Td>
                      <Table.Td>
                        <StatusBadge tone={r.reviewed ? 'ok' : 'major'} size="sm">
                          {r.reviewed ? 'Đã xem' : 'Chưa xem'}
                        </StatusBadge>
                      </Table.Td>
                      <Table.Td>{r.resolution ?? '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </DataTable>
            )}
          </Section>
        </>
      )}
    </Stack>
  );
}
