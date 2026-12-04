import { gunLabel } from '../chargePoints/connectorPolicy';
/**
 * Screen 21, "Báo cáo chờ xác minh" view (WF-04): connectors with driver reports that are not a fault
 * yet. BR-P42 needs a second driver within 2 h, or the connector already Faulted / Unavailable /
 * offline; until then a report is only stored, so without this view the Operator would see nothing.
 * Operators may reject the latest report in each group. Polling 3 s (D5).
 */
import { Button, Loader, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  errorMessage,
  useWaitingFaultReportsQuery,
  useRejectFaultReportMutation,
  WAITING_REPORT_PAGE_SIZE,
} from '../../core/api/api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { POLL_MS } from './FaultTable';

export const WAITING_HINT = 'Cần thêm 1 tài xế khác báo trong 2 giờ, hoặc súng đang lỗi';

const time = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

export function WaitingReports() {
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<{ id: string; description: string } | null>(null);
  const [reject, rejection] = useRejectFaultReportMutation();
  const { data, error, isLoading } = useWaitingFaultReportsQuery(
    { page },
    { pollingInterval: POLL_MS, skipPollingIfUnfocused: true },
  );
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total, WAITING_REPORT_PAGE_SIZE);
  if (data && page > pages) setPage(pages);
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? WAITING_REPORT_PAGE_SIZE) + 1;
  const last = first + items.length - 1;

  return (
    <>
      <p className="muted small">{WAITING_HINT} thì báo cáo mới thành sự cố.</p>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : items.length === 0 ? (
        <EmptyState>Không có báo cáo nào đang chờ.</EmptyState>
      ) : (
        <DataTable
          label="Báo cáo chờ xác minh"
          minWidth={820}
          footer={
            <Pager
              label="Phân trang báo cáo chờ"
              first={first}
              last={last}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Trụ sạc</Table.Th>
              <Table.Th scope="col">Súng</Table.Th>
              <Table.Th scope="col">Nội dung mới nhất</Table.Th>
              <Table.Th scope="col">Tài xế</Table.Th>
              <Table.Th scope="col">Báo lúc</Table.Th>
              <Table.Th scope="col">Hết chờ lúc</Table.Th>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((r) => (
              <Table.Tr key={r.connector_id}>
                <Table.Td>
                  <Link className="nowrap" to={`/operator/charge-points/${r.charge_point_id}`}>
                    {r.display_code ?? r.charge_point_serial}
                  </Link>
                  {r.station_name && (
                    <Text size="xs" c="dimmed">
                      {r.station_name}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td className="nowrap">
                  Súng {gunLabel(r.connector_no)}
                  {r.connector_status && (
                    <Text size="xs" c="dimmed">
                      {r.connector_status}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td miw={240}>{r.latest_description}</Table.Td>
                <Table.Td className="num">
                  {r.driver_count}/2
                  {r.report_count > r.driver_count && (
                    <Text size="xs" c="dimmed">
                      {r.report_count} báo cáo
                    </Text>
                  )}
                </Table.Td>
                <Table.Td className="nowrap">{time(r.last_reported_at)}</Table.Td>
                <Table.Td className="nowrap">{time(r.expires_at)}</Table.Td>
                <Table.Td>
                  {r.latest_report_id && (
                    <Button
                      variant="default"
                      size="compact-sm"
                      onClick={() => {
                        rejection.reset();
                        setPending({ id: r.latest_report_id!, description: r.latest_description });
                      }}
                    >
                      Từ chối
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {pending && (
        <ConfirmDialog
          title="Từ chối báo cáo này?"
          confirmLabel="Từ chối"
          busy={rejection.isLoading}
          onCancel={() => setPending(null)}
          onConfirm={async () => {
            if ('data' in (await reject(pending.id))) setPending(null);
          }}
        >
          <p style={{ overflowWrap: 'anywhere' }}>{pending.description}</p>
          <p>Báo cáo này sẽ không được tính khi hệ thống xác định sự cố.</p>
          {rejection.error && (
            <Notice tone="error">
              {(rejection.error as { code?: string }).code === 'report_not_waiting'
                ? 'Báo cáo không còn chờ xác minh. Hãy kiểm tra lại danh sách sự cố.'
                : errorMessage(rejection.error)}
            </Notice>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
