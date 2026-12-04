/**
 * T226 — panels of the charge point page moved out of the page into tabs: "Lệnh" (20 latest
 * remote commands) and "Hiệu suất" (uptime / use over 7 or 30 days). "Sự cố" uses the screen 21
 * table for both roles (Admin read only, T226).
 */
import { gunLabel } from '../chargePoints/connectorPolicy';
import { Button, Group, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type { RemoteCommandRow } from '@powerme/shared';
import {
  useAdminChargePointMetricsQuery,
  useOperatorMetricsQuery,
  type DetailScope,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { StatusBadge } from '../../ui/StatusBadge';

/** Remote command names in Vietnamese; the OCPP action name stays in the tooltip. */
const COMMAND_ACTION: Record<string, string> = {
  RemoteStartTransaction: 'Bắt đầu sạc từ xa',
  RemoteStopTransaction: 'Dừng sạc từ xa',
  Reset: 'Khởi động lại',
  ChangeAvailability: 'Đổi trạng thái súng',
  ChangeConfiguration: 'Đổi cấu hình trụ',
  GetConfiguration: 'Đọc cấu hình trụ',
  TriggerMessage: 'Yêu cầu trụ gửi bản tin',
  SetChargingProfile: 'Đặt giới hạn công suất',
  ReserveNow: 'Giữ chỗ súng',
  CancelReservation: 'Huỷ giữ chỗ',
  UnlockConnector: 'Mở khoá súng',
};

const COMMAND_STATUS: Record<RemoteCommandRow['status'], [string, string]> = {
  pending: ['Chờ gửi', 'muted'],
  sent: ['Đã gửi', ''],
  accepted: ['Trụ chấp nhận', ''],
  rejected: ['Trụ từ chối', 'major'],
  timeout: ['Hết thời gian chờ', 'major'],
  failed: ['Lỗi', 'critical'],
};

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }) : '—';

export function CommandsTable({ commands }: { commands: RemoteCommandRow[] }) {
  if (commands.length === 0) return <EmptyState>Chưa có lệnh nào.</EmptyState>;
  return (
    <DataTable label="Lệnh gần đây" minWidth={720}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Lệnh</Table.Th>
          <Table.Th scope="col">Súng</Table.Th>
          <Table.Th scope="col">Kết quả</Table.Th>
          <Table.Th scope="col">Yêu cầu</Table.Th>
          <Table.Th scope="col">Trụ trả lời</Table.Th>
          <Table.Th scope="col">Lỗi</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {commands.map((cmd) => {
          const [label, tone] = COMMAND_STATUS[cmd.status];
          return (
            <Table.Tr key={cmd.id} data-tone={tone || undefined}>
              <Table.Td className="cell-title">
                <span title={cmd.action}>{COMMAND_ACTION[cmd.action] ?? cmd.action}</span>
              </Table.Td>
              <Table.Td>
                {cmd.connector_no ? `Súng ${gunLabel(cmd.connector_no)}` : 'Cả trụ'}
              </Table.Td>
              <Table.Td>
                <StatusBadge tone={tone}>{label}</StatusBadge>
              </Table.Td>
              <Table.Td className="nowrap">{time(cmd.requested_at)}</Table.Td>
              <Table.Td className="nowrap">{time(cmd.responded_at)}</Table.Td>
              <Table.Td>{cmd.error ?? '—'}</Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </DataTable>
  );
}

const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('vi-VN')} %`);

export function MetricsPanel({ scope, id }: { scope: DetailScope; id: string }) {
  const [days, setDays] = useState(7);
  const operator = useOperatorMetricsQuery(id, { skip: scope !== 'operator' });
  const admin = useAdminChargePointMetricsQuery(id, { skip: scope !== 'admin' });
  const metrics = scope === 'admin' ? admin : operator;
  return (
    <>
      <Group>
        {[7, 30].map((n) => (
          <Button
            key={n}
            aria-pressed={days === n}
            variant={days === n ? 'filled' : 'light'}
            onClick={() => setDays(n)}
          >
            {n} ngày
          </Button>
        ))}
      </Group>
      {metrics.isLoading ? (
        <Loader size="sm" />
      ) : metrics.isError ? (
        <Notice tone="error">Chưa tải được hiệu suất trụ.</Notice>
      ) : (
        <Table.ScrollContainer minWidth={540}>
          <Table aria-label="Hiệu suất trụ">
            <Table.Thead>
              <Table.Tr>
                {['Phạm vi', 'Uptime', 'Thời gian sử dụng', 'Số sự cố', 'Khởi động thất bại'].map(
                  (h) => (
                    <Table.Th key={h}>{h}</Table.Th>
                  ),
                )}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {metrics.data?.items
                .filter((r) => r.days === days)
                .map((r) => (
                  <Table.Tr key={r.connector_no ?? 'all'}>
                    <Table.Td>
                      {r.connector_no === null ? 'Toàn trụ' : `Súng ${gunLabel(r.connector_no)}`}
                    </Table.Td>
                    <Table.Td>{pct(r.uptime_pct)}</Table.Td>
                    <Table.Td>{pct(r.utilisation_pct)}</Table.Td>
                    <Table.Td>{r.fault_count}</Table.Td>
                    <Table.Td>{pct(r.failed_start_pct)}</Table.Td>
                  </Table.Tr>
                ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </>
  );
}
