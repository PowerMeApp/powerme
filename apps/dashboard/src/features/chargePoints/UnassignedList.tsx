/**
 * "Chờ kích hoạt" above the charge point list: charge points the admin registered at the
 * operator's sites that are not activated yet. The serial opens the charge point's page (as in the
 * list below); "Kích hoạt" opens screen 19 "Kích hoạt trụ" filtered to its serial. Hidden when empty.
 */
import { Button, Table, VisuallyHidden } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { UNASSIGNED_PAGE_SIZE, usePendingActivationQuery } from '../../core/api/api';
import { DataTable } from '../../ui/DataTable';
import { Section } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

export function UnassignedList() {
  const [page, setPage] = useState(1);
  const { data } = usePendingActivationQuery({ page });
  const total = data?.total ?? 0;
  if (!data || total === 0) return null;
  const pages = pageCount(total, UNASSIGNED_PAGE_SIZE);
  if (page > pages) setPage(pages);
  const first = (data.page - 1) * data.page_size + 1;
  return (
    <Section label="Chờ kích hoạt" title={`Chờ kích hoạt (${total})`}>
      <DataTable
        label="Chờ kích hoạt"
        minWidth={680}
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
            <Table.Th scope="col">Trạm</Table.Th>
            <Table.Th scope="col">Ngày đăng ký</Table.Th>
            <Table.Th scope="col">
              <VisuallyHidden>Thao tác</VisuallyHidden>
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.items.map((cp) => (
            <Table.Tr key={cp.id} aria-label={`Chờ kích hoạt ${cp.serial_number}`}>
              <Table.Td>
                <Link className="cell-title" to={`/operator/charge-points/${cp.id}`}>
                  {cp.serial_number}
                </Link>
              </Table.Td>
              <Table.Td>{cp.model ?? <span className="muted">—</span>}</Table.Td>
              <Table.Td>
                {cp.rated_power_kw === null ? (
                  <span className="muted">—</span>
                ) : (
                  `${cp.rated_power_kw} kW`
                )}
              </Table.Td>
              <Table.Td>{cp.site?.site_name ?? <span className="muted">—</span>}</Table.Td>
              <Table.Td>{day(cp.created_at)}</Table.Td>
              <Table.Td>
                <Button
                  component={Link}
                  size="compact-sm"
                  variant="light"
                  to={`/operator/charge-points/onboard?serial=${encodeURIComponent(cp.serial_number)}`}
                  aria-label={`Kích hoạt ${cp.serial_number}`}
                >
                  Kích hoạt
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </DataTable>
    </Section>
  );
}
