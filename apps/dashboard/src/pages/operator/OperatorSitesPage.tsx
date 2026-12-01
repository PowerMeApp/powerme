/**
 * "Trạm sạc" (operator, T173; under "Trạm & trụ" in the navigation): the stations of the signed-in
 * staff's Operator (GET /api/operator/v1/sites) with how many of their charge points are
 * connected (from the charge point list, up to 100). Each station opens its page. Search by code,
 * name or address and paging run in the browser.
 */
import { Loader, Table } from '@mantine/core';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  errorMessage,
  useOperatorChargePointsQuery,
  useOperatorSitesQuery,
} from '../../core/api/api';
import { matchesSearch, useDebounced } from '../../core/search/search';
import { isOffline } from '../../features/chargePoints/ConnectorList';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, useClientPage } from '../../ui/Pager';

const dash = <span className="muted">—</span>;

export function OperatorSitesPage() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const sites = useOperatorSitesQuery();
  const cps = useOperatorChargePointsQuery({ page: 1, pageSize: 100 });
  // Charge points per station: [connected, total].
  const counts = useMemo(() => {
    const m = new Map<string, [number, number]>();
    for (const cp of cps.data?.items ?? []) {
      const c = m.get(cp.site.id) ?? [0, 0];
      m.set(cp.site.id, [c[0] + (isOffline(cp) ? 0 : 1), c[1] + 1]);
    }
    return m;
  }, [cps.data]);
  const shown = useMemo(
    () =>
      (sites.data?.items ?? []).filter((s) =>
        matchesSearch(q, [s.site_code, s.site_name, s.address]),
      ),
    [sites.data, q],
  );
  const { pageRows, paged, pagerProps, reset } = useClientPage(shown);

  return (
    <>
      <PageHeader crumbs={[{ label: 'Trạm & trụ' }, { label: 'Trạm sạc' }]} title="Trạm sạc" />
      <FilterBar>
        <SearchInput
          label="Tìm trạm"
          value={search}
          maxLength={48}
          placeholder="Mã trạm, tên hoặc địa chỉ"
          onChange={(v) => {
            setSearch(v);
            reset();
          }}
        />
      </FilterBar>
      {sites.isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : sites.error && !sites.data ? (
        <Notice tone="error">{errorMessage(sites.error)}</Notice>
      ) : shown.length === 0 ? (
        <EmptyState>
          {q ? 'Không có trạm nào khớp ô tìm kiếm.' : 'Đơn vị chưa có trạm nào.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={760}
          footer={paged ? <Pager label="Phân trang trạm sạc" {...pagerProps} /> : undefined}
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã trạm</Table.Th>
              <Table.Th scope="col">Tên trạm</Table.Th>
              <Table.Th scope="col">Địa chỉ</Table.Th>
              <Table.Th scope="col">Trụ đang kết nối / tổng</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {pageRows.map((s) => {
              const [on, total] = counts.get(s.id) ?? [0, 0];
              return (
                <Table.Tr key={s.id} aria-label={`Trạm ${s.site_code}`}>
                  <Table.Td className="nowrap">
                    <Link className="cell-title" to={`/operator/stations/${s.id}`}>
                      {s.site_code}
                    </Link>
                  </Table.Td>
                  <Table.Td>
                    {s.site_name}
                    {s.vinfast_only && <div className="muted small">Chỉ xe VinFast</div>}
                  </Table.Td>
                  <Table.Td>{s.address ?? dash}</Table.Td>
                  <Table.Td className="nowrap">{cps.data ? `${on} / ${total}` : dash}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
