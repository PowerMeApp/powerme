import { Button, Loader, Stack, Table } from '@mantine/core';
import { Link, useSearchParams } from 'react-router';
import { errorMessage, useGetAdminSiteQuery, useListAdminSitesQuery } from '../../core/api/api';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import type { ReactNode } from 'react';

export function BookingSites({
  children,
}: {
  children: (siteId: string, siteName: string, back: string) => ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const siteId = params.get('site_id') ?? '';
  const q = params.get('q') ?? '';
  const rawPage = params.get('site_page') ?? '1';
  // The sites API accepts integer pages 1–10,000.
  const page = /^[1-9][0-9]*$/.test(rawPage) ? Math.min(10000, Number(rawPage)) : 1;
  const sites = useListAdminSitesQuery({ q, page, page_size: 20 }, { skip: !!siteId });
  const validSite = /^[1-9][0-9]{0,14}$/.test(siteId);
  const site = useGetAdminSiteQuery(siteId, { skip: !validSite });
  const backParams = new URLSearchParams(params);
  backParams.delete('site_id');
  const back = '/admin/reservations' + (backParams.size ? '?' + backParams : '');
  if (siteId) {
    if (!validSite)
      return (
        <Notice tone="error" role="alert">
          Trạm không hợp lệ.
        </Notice>
      );
    if (site.error)
      return (
        <Notice tone="error" role="alert">
          {errorMessage(site.error)}
          <Button variant="subtle" onClick={() => void site.refetch()}>
            Tải lại
          </Button>
          <Link to={back}>Quay lại danh sách trạm</Link>
        </Notice>
      );
    if (!site.currentData) return <Loader size="sm" aria-label="Đang tải trạm" />;
    return children(siteId, site.currentData.site_name, back);
  }
  const data = sites.currentData;
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    if (key === 'q') next.set('site_page', '1');
    setParams(next, { replace: key === 'q' });
  };
  return (
    <Stack gap="lg">
      <PageHeader title="Đặt chỗ" subtitle="Chọn trạm để xem đặt chỗ" />
      <FilterBar>
        <SearchInput
          label="Tìm trạm"
          placeholder="Tên, mã trạm hoặc địa chỉ"
          value={q}
          onChange={(v) => change('q', v)}
        />
        <Button variant="default" disabled={sites.isFetching} onClick={() => void sites.refetch()}>
          Tải lại
        </Button>
      </FilterBar>
      {sites.isFetching && <Loader size="sm" aria-label="Đang tải danh sách trạm" />}
      {sites.error && (
        <Notice tone="error" role="alert">
          {errorMessage(sites.error)}
        </Notice>
      )}
      {!sites.error && data && (
        <>
          {data.items.length ? (
            <DataTable label="Trạm đặt chỗ">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Tên trạm</Table.Th>
                  <Table.Th>Mã trạm</Table.Th>
                  <Table.Th>Địa chỉ</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((s) => {
                  const next = new URLSearchParams(params);
                  next.set('site_id', s.site_id);
                  return (
                    <Table.Tr key={s.site_id}>
                      <Table.Td>
                        <Link to={'?' + next}>{s.site_name}</Link>
                      </Table.Td>
                      <Table.Td>{s.site_code}</Table.Td>
                      <Table.Td>{s.address ?? '—'}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </DataTable>
          ) : (
            <EmptyState>Không có trạm khớp bộ lọc.</EmptyState>
          )}
          <Pager
            first={data.items.length ? (data.page - 1) * data.page_size + 1 : 0}
            last={(data.page - 1) * data.page_size + data.items.length}
            total={data.total}
            page={data.page}
            pages={Math.min(10000, pageCount(data.total, data.page_size))}
            onPage={(p) => change('site_page', String(p))}
          />
        </>
      )}
    </Stack>
  );
}
