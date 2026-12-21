/**
 * Customers (T228; with Staff accounts, replaces screen 28 Users & Roles), Admin only: drivers only
 * (GET /api/admin/v1/users?role=driver — the CSMS filters), searched by name / email / phone (`q`,
 * 2+ characters) and filtered by account status. A row's name opens the customer page.
 * Drivers sign up themselves, so there is no "create" here.
 */
import { Anchor, Loader, Table } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';
import type { UserAccount } from '@powerme/shared';
import { useAdminUsersQuery, USER_PAGE_SIZE } from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { STATUS, userError } from '../../features/users/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SearchInput, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['account_status', 'created_at'];

const day = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

export function CustomersPage() {
  const [status, setStatus] = useState<UserAccount['account_status'] | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const sort = useSort(SORT_COLUMNS, () => setPage(1));
  const q = useDebounced(search);
  // `q` needs 2+ characters on the server; shorter text is not sent.
  const query = q.trim().length >= 2 ? q : '';
  const { data, error, isLoading } = useAdminUsersQuery({
    ...(sort.value ? { sort: sort.value } : {}),
    page,
    role: 'driver',
    ...(status ? { account_status: status } : {}),
    ...(query ? { q: query } : {}),
  });
  const total = data?.total ?? 0;
  const pages = pageCount(total, USER_PAGE_SIZE);
  if (data && page > pages) setPage(pages);
  const first = ((data?.page ?? 1) - 1) * (data?.page_size ?? USER_PAGE_SIZE) + 1;

  return (
    <>
      <PageHeader crumbs={[{ label: 'Khách hàng' }]} title="Khách hàng" />
      <FilterBar>
        <SearchInput
          label="Tìm khách hàng"
          value={search}
          placeholder="Email / SĐT / biển số / UID đầy đủ, hoặc một phần họ tên"
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...(Object.keys(STATUS) as UserAccount['account_status'][]).map(
              (k) => [k, STATUS[k][0]] as const,
            ),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{userError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {status || query ? 'Không có khách hàng nào khớp bộ lọc.' : 'Chưa có khách hàng nào.'}
        </EmptyState>
      ) : (
        <DataTable
          minWidth={720}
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
              <Table.Th scope="col">Họ tên</Table.Th>
              <Table.Th scope="col">Email · điện thoại</Table.Th>
              <SortTh by={sort} column="account_status">
                Trạng thái
              </SortTh>
              <SortTh by={sort} column="created_at" first="desc">
                Ngày đăng ký
              </SortTh>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((u) => {
              const [label, tone] = STATUS[u.account_status];
              return (
                <Table.Tr
                  key={u.id}
                  aria-label={`Khách hàng ${u.email}`}
                  data-tone={u.account_status === 'suspended' ? 'major' : undefined}
                >
                  <Table.Td>
                    <Anchor component={Link} to={`/admin/customers/${u.id}`} className="cell-title">
                      {u.full_name}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    {u.email}
                    {u.phone_number && <div className="muted small">{u.phone_number}</div>}
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                  <Table.Td className="nowrap">{day(u.created_at)}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
    </>
  );
}
