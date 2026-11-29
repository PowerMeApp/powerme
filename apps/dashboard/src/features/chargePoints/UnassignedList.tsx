/**
 * "Chờ đưa vào vận hành" above the charge point list: serials the admin registered that nobody has
 * onboarded yet. Each row opens the onboarding page with its serial filled in. Hidden when empty.
 */
import { Button, Table, VisuallyHidden } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { UNASSIGNED_PAGE_SIZE, useUnassignedChargePointsQuery } from '../../core/api/api';
import { DataTable } from '../../ui/DataTable';
import { Section } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

export function UnassignedList() {
  const [page, setPage] = useState(1);
  const { data } = useUnassignedChargePointsQuery({ page });
  const total = data?.total ?? 0;
  if (!data || total === 0) return null;
  const pages = pageCount(total, UNASSIGNED_PAGE_SIZE);
  if (page > pages) setPage(pages);
  const first = (data.page - 1) * data.page_size + 1;
  return (
    <Section label="Chờ đưa vào vận hành" title={`Chờ đưa vào vận hành (${total})`}>
      <DataTable
        label="Chờ đưa vào vận hành"
        minWidth={560}
        footer={
          pages > 1 ? (
            <Pager
              first={first}
              last={first + data.items.length - 1}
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
            <Table.Th scope="col">Số seri</Table.Th>
            <Table.Th scope="col">Model</Table.Th>
            <Table.Th scope="col">Công suất</Table.Th>
            <Table.Th scope="col">Ngày đăng ký</Table.Th>
            <Table.Th scope="col">
              <VisuallyHidden>Thao tác</VisuallyHidden>
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.items.map((cp) => (
            <Table.Tr key={cp.id} aria-label={`Chờ đưa vào vận hành ${cp.serial_number}`}>
              <Table.Td className="cell-title">{cp.serial_number}</Table.Td>
              <Table.Td>{cp.model ?? <span className="muted">—</span>}</Table.Td>
              <Table.Td>
                {cp.rated_power_kw === null ? (
                  <span className="muted">—</span>
                ) : (
                  `${cp.rated_power_kw} kW`
                )}
              </Table.Td>
              <Table.Td>{day(cp.created_at)}</Table.Td>
              <Table.Td>
                <Button
                  component={Link}
                  size="compact-sm"
                  variant="light"
                  leftSection={<IconPlus size={14} aria-hidden="true" />}
                  to={`/operator/charge-points/onboard?serial=${encodeURIComponent(cp.serial_number)}`}
                  aria-label={`Đưa ${cp.serial_number} vào vận hành`}
                >
                  Đưa vào vận hành
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
    </Section>
  );
}
