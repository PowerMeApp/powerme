/**
 * ADR-0034: account audit log for the master Admin (GET /api/admin/v1/audit-events): who did what to
 * which account, when, from which IP; newest first, paged on the server, filtered by action. No
 * password or token ever appears here (the CSMS does not store them in the log).
 */
import { Loader, Table } from '@mantine/core';
import { useState } from 'react';
import type { AuditEvent } from '@powerme/shared';
import { AUDIT_PAGE_SIZE, useAuditEventsQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Section } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { accountError } from './format';

export const AUDIT_ACTION: Record<string, string> = {
  admin_created: 'Tạo quản trị viên',
  staff_created: 'Tạo nhân viên vận hành',
  profile_updated: 'Sửa thông tin',
  role_changed: 'Đổi vai trò',
  master_granted: 'Cấp quyền Quản trị viên chính',
  master_revoked: 'Gỡ quyền Quản trị viên chính',
  account_locked: 'Khoá tài khoản',
  account_unlocked: 'Mở khoá tài khoản',
  invite_sent: 'Gửi email mời',
  password_set_by_invite: 'Đặt mật khẩu từ lời mời',
  password_reset_requested: 'Yêu cầu đặt lại mật khẩu',
  password_reset: 'Đặt lại mật khẩu',
  password_changed: 'Đổi mật khẩu',
  password_change_failed: 'Nhập sai mật khẩu khi đổi',
};

const who = (p: AuditEvent['actor']) => (p ? (p.email ?? `#${p.id}`) : '—');

export function AuditLog() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const { data, error, isLoading } = useAuditEventsQuery({
    page,
    ...(action ? { action } : {}),
  });
  const total = data?.total ?? 0;
  const first = (page - 1) * AUDIT_PAGE_SIZE + 1;
  return (
    <Section label="Nhật ký thay đổi tài khoản">
      <FilterBar>
        <SelectFilter
          label="Hành động"
          value={action}
          options={[['', 'Tất cả'], ...Object.entries(AUDIT_ACTION)] as [string, string][]}
          onChange={(v) => {
            setAction(v);
            setPage(1);
          }}
        />
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{accountError(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>Chưa có thay đổi nào.</EmptyState>
      ) : (
        <DataTable
          label="Nhật ký thay đổi tài khoản"
          minWidth={760}
          footer={
            total > AUDIT_PAGE_SIZE && (
              <Pager
                first={first}
                last={first + data.items.length - 1}
                total={total}
                page={page}
                pages={pageCount(total, AUDIT_PAGE_SIZE)}
                onPage={setPage}
              />
            )
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Lúc</Table.Th>
              <Table.Th>Hành động</Table.Th>
              <Table.Th>Người làm</Table.Th>
              <Table.Th>Tài khoản</Table.Th>
              <Table.Th>IP</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((e) => (
              <Table.Tr key={e.id}>
                <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
                <Table.Td>{AUDIT_ACTION[e.action] ?? e.action}</Table.Td>
                <Table.Td>{e.actor ? who(e.actor) : 'Không đăng nhập'}</Table.Td>
                <Table.Td>{who(e.target)}</Table.Td>
                <Table.Td className="muted small">{e.ip ?? '—'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </DataTable>
      )}
    </Section>
  );
}
