import { gunLabel } from '../features/chargePoints/connectorPolicy';
import { Badge, Table } from '@mantine/core';
import type { RfidCreditProtection } from '@powerme/shared';
import { DataTable } from '../ui/DataTable';

const reasons: Record<string, string> = {
  credit_cutoff: 'Chạm ngưỡng credit',
  insufficient_credit: 'Không đủ credit khi bắt đầu',
  unfunded_obligation: 'Nghĩa vụ chưa có ngân sách',
  tariff_unavailable: 'Chưa có biểu giá hợp lệ',
  meter_evidence_unavailable: 'Cần kiểm tra số đo',
};
const states: Record<string, string> = {
  pending: 'Chờ dừng',
  inflight: 'Đang gửi yêu cầu dừng',
  awaiting_stop: 'Trụ chấp nhận, chờ xác nhận dừng',
  retry: 'Chờ thử lại',
  exhausted: 'Đã hết lượt tự động dừng',
  completed: 'Đã nhận xác nhận dừng',
};
const errors: Record<string, string> = {
  conflicting_connector_sessions: 'Cần đối chiếu các phiên trên súng',
  awaiting_live_evidence: 'Chờ bằng chứng phiên còn chạy',
  remote_stop_rejected: 'Trụ từ chối dừng',
  outcome_unknown: 'Chưa rõ kết quả lệnh',
  stop_retry_exhausted: 'Cần kiểm tra và xử lý tại trụ',
};

export function RfidProtection({ data }: { data?: RfidCreditProtection }) {
  if (!data || data.total === 0) return null;
  return (
    <section aria-label="Bảo vệ credit RFID">
      <h2 className="section-title">Bảo vệ credit RFID</h2>
      <p className="muted small">
        {data.total} phiên còn nghĩa vụ · {data.exhausted_stops} phiên hết lượt tự động dừng
      </p>
      <DataTable label="Nghĩa vụ và lệnh dừng RFID" minWidth={700}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col">Phiên</Table.Th>
            <Table.Th scope="col">Trụ / súng</Table.Th>
            <Table.Th scope="col">Tín dụng đang giữ</Table.Th>
            <Table.Th scope="col">Trạng thái xử lý</Table.Th>
            <Table.Th scope="col">Số lần gửi</Table.Th>
            <Table.Th scope="col">Mã lệnh cuối</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.items.map((row) => (
            <Table.Tr key={row.session_id}>
              <Table.Td className="cell-title nowrap">#{row.session_id}</Table.Td>
              <Table.Td>
                <div className="cell-title">{row.charge_point_code ?? 'Chưa có mã trụ'}</div>
                <div className="muted small">Súng {gunLabel(row.connector_no)}</div>
              </Table.Td>
              <Table.Td className="nowrap">
                {row.hold_state === 'released'
                  ? 'Đã nhả'
                  : row.held_vnd === null
                    ? 'Chưa xác định'
                    : BigInt(row.held_vnd).toLocaleString('vi-VN') + ' ₫'}
              </Table.Td>
              <Table.Td>
                {row.stop_state && (
                  <Badge
                    variant="light"
                    color={row.stop_state === 'exhausted' ? 'red' : 'gray'}
                    size="sm"
                    styles={{
                      root: { height: 'auto', minHeight: 20, whiteSpace: 'normal' },
                      label: { overflow: 'visible' },
                    }}
                  >
                    {states[row.stop_state] ?? 'Cần kiểm tra'}
                  </Badge>
                )}
                {row.stop_reason && <p>{reasons[row.stop_reason] ?? 'Cần kiểm tra credit'}</p>}
                {row.last_error && (
                  <p className="muted small">
                    {errors[row.last_error] ?? 'Cần kiểm tra kết quả dừng'}
                  </p>
                )}
                {row.settlement_reason === 'account_closed' && (
                  <p>Tài khoản đã đóng, còn nghĩa vụ</p>
                )}
              </Table.Td>
              <Table.Td>
                {row.attempts === null ? '—' : `${row.attempts} / ${row.attempt_limit}`}
              </Table.Td>
              <Table.Td>{row.current_command_id ?? '—'}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
      {data.total > data.items.length && (
        <p className="muted small">
          Hiển thị {data.items.length} / {data.total} phiên, ưu tiên phiên hết lượt tự động dừng.
        </p>
      )}
    </section>
  );
}
