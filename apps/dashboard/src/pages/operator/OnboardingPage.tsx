/**
 * Screen 19 "Kích hoạt trụ" (T174, WF-05 phương án A). The admin has already registered each
 * charge point with its serial, catalog model and site. Staff see the registered charge points at
 * their assigned site, confirm that one is installed, then activate it. The CSMS creates the
 * connectors from the model and returns the OCPP password once. No site, serial or connector is
 * typed here. The password is shown once in a dialog (as for "Cấp lại mật khẩu"), with copy and a
 * .txt download (ActivateFlow, shared with the charge point page). Each serial opens the charge
 * point's page, as in the charge point list.
 */
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button, Loader, Table, VisuallyHidden } from '@mantine/core';
import type { RegistryChargePoint } from '@powerme/shared';
import { useDebounced } from '../../core/search/search';
import { ActivateFlow } from '../../features/chargePoints/ActivateFlow';
import { ACTIVATION_PAGE_SIZE, usePendingActivationQuery } from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');
const dash = <span className="muted">—</span>;

export function OnboardingPage() {
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('serial') ?? '');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<RegistryChargePoint | null>(null);
  const navigate = useNavigate();
  const list = usePendingActivationQuery({
    page,
    pageSize: ACTIVATION_PAGE_SIZE,
    ...(q ? { q } : {}),
  });
  const data = list.currentData;
  const total = data?.total ?? 0;
  const pages = pageCount(total, ACTIVATION_PAGE_SIZE);
  if (data && total > 0 && page > pages) setPage(pages);
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? ACTIVATION_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Trụ sạc', to: '/operator/charge-points' }, { label: 'Kích hoạt trụ' }]}
        title="Kích hoạt trụ"
        subtitle="Trụ do Admin đăng ký về trạm được giao. Kích hoạt khi trụ đã lắp đặt xong để nhận mật khẩu kết nối."
      />
      <FilterBar>
        <SearchInput
          label="Tìm trụ"
          value={search}
          maxLength={48}
          placeholder="Số seri hoặc model"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {list.isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : list.isError && !data ? (
        <Notice tone="error">Chưa tải được danh sách trụ chờ kích hoạt.</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {q ? 'Không có trụ chờ kích hoạt khớp ô tìm kiếm.' : 'Chưa có trụ chờ kích hoạt.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Trụ chờ kích hoạt"
          minWidth={760}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={setPage}
            />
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
              <Table.Tr key={cp.id} aria-label={`Trụ chờ kích hoạt ${cp.serial_number}`}>
                <Table.Td>
                  <Link className="cell-title" to={`/operator/charge-points/${cp.id}`}>
                    {cp.serial_number}
                  </Link>
                </Table.Td>
                <Table.Td>{cp.model ?? dash}</Table.Td>
                <Table.Td className="nowrap">
                  {cp.rated_power_kw === null ? dash : `${cp.rated_power_kw} kW`}
                </Table.Td>
                <Table.Td>
                  {cp.site ? (
                    <>
                      {cp.site.site_name}
                      <div className="muted small">{cp.site.site_code}</div>
                    </>
                  ) : (
                    dash
                  )}
                </Table.Td>
                <Table.Td className="nowrap">{day(cp.created_at)}</Table.Td>
                <Table.Td>
                  <Button
                    size="compact-sm"
                    variant="light"
                    aria-label={`Kích hoạt ${cp.serial_number}`}
                    onClick={() => setPicked(cp)}
                  >
                    Kích hoạt
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {picked && (
        <ActivateFlow
          cp={picked}
          onCancel={() => setPicked(null)}
          onFinished={() => void navigate('/operator/charge-points')}
          doneLabel="Đã lưu, về danh sách"
        />
      )}
    </>
  );
}
