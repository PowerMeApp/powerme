/**
 * Screen 21, "Báo cáo chờ xác minh" (WF-04): connectors with driver reports that are not a fault yet.
 * BR-P42 needs a second driver within 2 h, or the connector already Faulted / Unavailable / offline;
 * until then a report is only stored, so without this section the Operator would see nothing. No
 * actions here: the row becomes a fault in the table below once BR-P42 is met. Polling 3 s (D5).
 */
import { Loader, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  errorMessage,
  useWaitingFaultReportsQuery,
  WAITING_REPORT_PAGE_SIZE,
} from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { Notice } from '../../ui/Notice';
import { Section } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { POLL_MS } from './FaultTable';

export const WAITING_HINT = 'Cần thêm 1 tài xế khác báo trong 2 giờ, hoặc súng đang lỗi';

const time = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

export function WaitingReports() {
  const [page, setPage] = useState(1);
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
    <Section
      label="Báo cáo chờ xác minh"
      title={`Báo cáo chờ xác minh${total > 0 ? ` (${total})` : ''}`}
      className="waiting-reports"
    >
      <Text size="sm" c="dimmed">
        {WAITING_HINT} thì báo cáo mới thành sự cố.
      </Text>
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
          maxHeight="none"
          footer={
            pages > 1 ? (
              <Pager
                label="Phân trang báo cáo chờ"
                first={first}
                last={last}
                total={total}
                page={page}
                pages={pages}
                onPage={setPage}
              />
            ) : undefined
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
                  Súng {r.connector_no}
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
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </Section>
  );
}
