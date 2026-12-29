/**
 * T228 customer page tabs. Each tab mounts only while selected, so it calls its own route when
 * opened, and pages on its own (CUSTOMER_PAGE_SIZE). The CSMS filters and decides; tabs only show
 * what it returns. T236: the CSMS masks the driver's PII; after "Xem đầy đủ" the page passes the full
 * values (`revealed`) down, and only then do the email / phone links and copy buttons appear.
 * T233b: "Giao dịch credit" filters by type and VN days, kept in the URL and sent to the CSMS.
 */
import { Anchor, Button, Group, Loader, Table } from '@mantine/core';
import { IconCopy } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { CustomerCreditTransactionsQuery, CustomerPage, UserAccount } from '@powerme/shared';
import {
  CUSTOMER_PAGE_SIZE,
  errorMessage,
  useCustomerCreditTransactionsQuery,
  useCustomerLoyaltyQuery,
  useCustomerRefundsQuery,
  useCustomerRfidCardsQuery,
  useCustomerSessionsQuery,
  useCustomerTopUpsQuery,
  useCustomerVehiclesQuery,
  usePiiAccessLogQuery,
  useUserStatusEventsQuery,
} from '../../core/api/api';
import { REFUND_KIND, vnd, when } from '../billing/format';
import { compact, TX_TYPES, usePage, useUrlFilters } from '../payments/PaymentTabs';
import { SESSION_STATUS } from '../sessions/format';
import { STATUS } from '../users/format';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import {
  ADJUSTMENT_REASON,
  CREDIT_TX,
  INVOICE_STATUS,
  LOYALTY_TX,
  REFUND_STATUS,
  STATUS_EVENT,
  TOP_UP_STATUS,
} from './format';
import { PII_LABEL, type Revealed } from './pii';

export const CUSTOMER_TABS = [
  ['profile', 'Hồ sơ'],
  ['vehicles', 'Xe'],
  ['sessions', 'Phiên sạc'],
  ['credit', 'Giao dịch credit'],
  ['top-ups', 'Nạp tiền & hoá đơn'],
  ['refunds', 'Hoàn tiền & điều chỉnh'],
  ['loyalty', 'Điểm'],
  ['rfid', 'Thẻ RFID'],
  ['history', 'Lịch sử tài khoản'],
  ['pii-log', 'Nhật ký xem dữ liệu'],
] as const;
export type CustomerTab = (typeof CUSTOMER_TABS)[number][0];

interface Result<T> {
  currentData?: CustomerPage<T> | undefined;
  error?: unknown;
  isFetching: boolean;
}

/** Loader / error / empty / one page of a table with its pager. */
function Paged<T>({
  label,
  result,
  page,
  onPage,
  head,
  row,
  empty,
  before,
}: {
  label: string;
  result: Result<T>;
  page: number;
  onPage: (p: number) => void;
  head: string[];
  row: (item: T) => ReactNode;
  empty: string;
  before?: ReactNode;
}) {
  const { currentData: data, error, isFetching } = result;
  if (isFetching && !data) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error)
    return (
      <>
        <Notice tone="error">{errorMessage(error)}</Notice>
        {page > 1 && (
          <Button variant="subtle" onClick={() => onPage(page - 1)}>
            Về trang trước
          </Button>
        )}
      </>
    );
  if (!data) return null;
  const first = (data.page - 1) * data.page_size + 1;
  return (
    <>
      {before}
      {data.items.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <DataTable
          minWidth={720}
          footer={
            <Pager
              label={`Phân trang ${label}`}
              first={first}
              last={first + data.items.length - 1}
              total={data.total}
              page={page}
              pages={pageCount(data.total, CUSTOMER_PAGE_SIZE)}
              onPage={onPage}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              {head.map((h) => (
                <Table.Th key={h} scope="col">
                  {h}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody aria-label={label}>{data.items.map(row)}</Table.Tbody>
        </DataTable>
      )}
    </>
  );
}

const signed = (n: number) => (n > 0 ? `+${vnd(n)}` : vnd(n));
const kwh = (wh: number | null) =>
  wh === null ? '—' : `${(wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} kWh`;

/** Copy a full value; only rendered for values the Admin has revealed (T236). */
function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="compact-sm"
      variant="subtle"
      color="slate"
      leftSection={<IconCopy size={14} aria-hidden="true" />}
      aria-label={label}
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}
    >
      {copied ? 'Đã chép' : 'Chép'}
    </Button>
  );
}

/** Masked: plain text. Revealed: a `mailto:` / `tel:` link and a copy button. */
function Contact({ kind, value }: { kind: 'mailto' | 'tel'; value: string | null | undefined }) {
  if (value === null || value === undefined) return <>{'—'}</>;
  return (
    <Group gap={4} wrap="nowrap">
      <Anchor href={`${kind}:${value}`}>{value}</Anchor>
      <CopyValue label={`Chép ${kind === 'mailto' ? 'email' : 'số điện thoại'}`} value={value} />
    </Group>
  );
}

export function ProfileTab({ user, revealed }: { user: UserAccount; revealed?: Revealed | null }) {
  const rows: [string, ReactNode][] = [
    ['Mã khách hàng', user.id],
    ['Họ tên', revealed?.full_name ?? user.full_name],
    [
      'Email',
      revealed?.email !== undefined ? <Contact kind="mailto" value={revealed.email} /> : user.email,
    ],
    [
      'Số điện thoại',
      revealed?.phone_number !== undefined ? (
        <Contact kind="tel" value={revealed.phone_number} />
      ) : (
        (user.phone_number ?? '—')
      ),
    ],
    ['Trạng thái', STATUS[user.account_status][0]],
    ['Ngày đăng ký', when(user.created_at)],
  ];
  return (
    <>
      <dl className="info-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="muted small">Hồ sơ do tài xế tự sửa trong ứng dụng; Admin không sửa.</p>
    </>
  );
}

export function VehiclesTab({ id, plates }: { id: string; plates?: Record<string, string> }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Xe"
      result={useCustomerVehiclesQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Biển số', 'Mẫu xe', 'Mặc định', 'Trạng thái']}
      empty="Khách chưa thêm xe nào."
      row={(v) => (
        <Table.Tr key={v.vehicle_id} aria-label={`Xe ${plates?.[v.vehicle_id] ?? v.plate_number}`}>
          <Table.Td className="cell-title">{plates?.[v.vehicle_id] ?? v.plate_number}</Table.Td>
          <Table.Td>
            <Link to={`/admin/vehicle-models/${v.vehicle_model_id}`}>
              {v.brand} {v.model_name}
            </Link>
          </Table.Td>
          <Table.Td>{v.is_default ? 'Có' : '—'}</Table.Td>
          <Table.Td>
            {v.removed ? (
              <StatusBadge tone="muted">Đã gỡ {when(v.removed_at)}</StatusBadge>
            ) : (
              <StatusBadge tone="">Đang dùng</StatusBadge>
            )}
          </Table.Td>
        </Table.Tr>
      )}
    />
  );
}

export function SessionsTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const result = useCustomerSessionsQuery({ id, page });
  return (
    <Paged
      label="Phiên sạc"
      result={result}
      page={page}
      onPage={setPage}
      head={['Phiên', 'Trạm / trụ', 'Bắt đầu', 'Điện năng', 'Đã trừ', 'Trạng thái']}
      empty="Khách chưa có phiên sạc nào."
      row={(s) => (
        <Table.Tr key={s.id} aria-label={`Phiên ${s.id}`}>
          <Table.Td>
            <Link className="cell-title" to={`/admin/sessions/${s.id}`}>
              #{s.id}
            </Link>
          </Table.Td>
          <Table.Td>
            {s.site_name ?? '—'} ·{' '}
            <Link to={`/admin/charge-points/${s.charge_point_id}`}>{s.serial_number}</Link>
          </Table.Td>
          <Table.Td className="nowrap">{when(s.started_at)}</Table.Td>
          <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
          <Table.Td className="nowrap">{s.debit_vnd === null ? '—' : vnd(s.debit_vnd)}</Table.Td>
          <Table.Td>{SESSION_STATUS[s.status]?.[0] ?? s.status}</Table.Td>
        </Table.Tr>
      )}
    />
  );
}

/** URL keys of the credit tab filters (cleared when another tab opens). */
export const CREDIT_FILTER_KEYS = ['transaction_type', 'from', 'to'] as const;

export function CreditTab({ id }: { id: string }) {
  const f = useUrlFilters();
  const type = f.pick('transaction_type', TX_TYPES);
  const filters = compact<Omit<CustomerCreditTransactionsQuery, 'id'>>({
    transaction_type: type || undefined,
    from: f.get('from') || undefined,
    to: f.get('to') || undefined,
  });
  const [page, setPage] = usePage(filters);
  const result = useCustomerCreditTransactionsQuery({ id, page, ...filters });
  const filtered = Object.keys(filters).length > 0;
  return (
    <>
      <FilterBar>
        <DateRangeFilter value={f.range.value} onChange={f.range.onChange} />
        <SelectFilter
          label="Loại giao dịch"
          value={type}
          options={[['', 'Tất cả'], ...TX_TYPES.map((t) => [t, CREDIT_TX[t]!] as const)]}
          onChange={(v) => f.update({ transaction_type: v })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => f.update({ transaction_type: '', from: '', to: '' })}
        />
      </FilterBar>
      <Paged
        label="Giao dịch credit"
        result={result}
        page={page}
        onPage={setPage}
        head={['Lúc', 'Loại', 'Số tiền', 'Số dư sau', 'Liên quan']}
        empty={filtered ? 'Không có giao dịch nào khớp bộ lọc.' : 'Chưa có giao dịch nào.'}
        row={(t) => (
          <Table.Tr key={t.transaction_id} aria-label={`Giao dịch ${t.entry_no}`}>
            <Table.Td className="nowrap">{when(t.created_at)}</Table.Td>
            <Table.Td>
              {CREDIT_TX[t.transaction_type] ?? t.transaction_type}
              {t.adjustment_reason && (
                <div className="muted small">
                  {ADJUSTMENT_REASON[t.adjustment_reason] ?? t.adjustment_reason}
                </div>
              )}
            </Table.Td>
            <Table.Td className="nowrap">{signed(t.amount_vnd)}</Table.Td>
            <Table.Td className="nowrap">{vnd(t.balance_after_vnd)}</Table.Td>
            <Table.Td className="small">
              {t.session_id ? (
                <Anchor component={Link} to={`/admin/sessions/${t.session_id}`}>
                  Phiên #{t.session_id}
                </Anchor>
              ) : t.top_up_id ? (
                <Anchor component={Link} to={`/admin/payments/top-ups/${t.top_up_id}`}>
                  Nạp #{t.top_up_id}
                </Anchor>
              ) : t.reservation_id ? (
                `Giữ chỗ #${t.reservation_id}`
              ) : (
                '—'
              )}
            </Table.Td>
          </Table.Tr>
        )}
      />
    </>
  );
}

export function TopUpsTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Nạp tiền"
      result={useCustomerTopUpsQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Lần nạp', 'Lúc tạo', 'Số tiền', 'Đã trả', 'Trạng thái', 'Hoàn tiền', 'Hoá đơn']}
      empty="Chưa có lần nạp nào."
      row={(t) => {
        const [label, tone] = TOP_UP_STATUS[t.status];
        return (
          <Table.Tr key={t.top_up_id} aria-label={`Lần nạp #${t.top_up_id}`}>
            <Table.Td>
              <Link className="cell-title" to={`/admin/payments/top-ups/${t.top_up_id}`}>
                #{t.top_up_id}
              </Link>
              <div className="muted small">{t.gateway_reference}</div>
            </Table.Td>
            <Table.Td className="nowrap">{when(t.created_at)}</Table.Td>
            <Table.Td className="nowrap">{vnd(t.amount_vnd)}</Table.Td>
            <Table.Td className="nowrap">{vnd(t.amount_paid_vnd)}</Table.Td>
            <Table.Td>
              <StatusBadge tone={tone}>{label}</StatusBadge>
            </Table.Td>
            <Table.Td>{t.refund_status ? REFUND_STATUS[t.refund_status] : '—'}</Table.Td>
            <Table.Td>
              {t.invoice ? (
                <>
                  {INVOICE_STATUS[t.invoice.status] ?? t.invoice.status}
                  {t.invoice.invoice_no && (
                    <div className="muted small">{t.invoice.invoice_no}</div>
                  )}
                </>
              ) : (
                '—'
              )}
            </Table.Td>
          </Table.Tr>
        );
      }}
    />
  );
}

export function RefundsTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Hoàn tiền và điều chỉnh"
      result={useCustomerRefundsQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Lúc', 'Loại', 'Lý do', 'Số tiền', 'Trạng thái', 'Ghi chú']}
      empty="Chưa có hoàn tiền hay điều chỉnh nào."
      row={(r) => (
        <Table.Tr key={`${r.type}-${r.id}`} aria-label={`${r.type} ${r.id}`}>
          <Table.Td className="nowrap">{when(r.created_at)}</Table.Td>
          <Table.Td>
            {r.type === 'refund' ? (
              <Link to={`/admin/payments/refunds/${r.id}`}>Hoàn tiền #{r.id}</Link>
            ) : (
              'Điều chỉnh'
            )}
            {r.top_up_id ? (
              <div className="small">
                <Link to={`/admin/payments/top-ups/${r.top_up_id}`}>Nạp #{r.top_up_id}</Link>
              </div>
            ) : (
              r.session_id && (
                <div className="small">
                  <Link to={`/admin/sessions/${r.session_id}`}>Phiên #{r.session_id}</Link>
                </div>
              )
            )}
          </Table.Td>
          <Table.Td>
            {r.type === 'refund'
              ? (REFUND_KIND[r.reason as keyof typeof REFUND_KIND] ?? r.reason)
              : (ADJUSTMENT_REASON[r.reason] ?? r.reason)}
          </Table.Td>
          <Table.Td className="nowrap">
            {r.type === 'refund' ? vnd(r.amount_vnd) : signed(r.amount_vnd)}
          </Table.Td>
          <Table.Td>{r.status ? (REFUND_STATUS[r.status] ?? r.status) : '—'}</Table.Td>
          <Table.Td className="small">{r.note ?? '—'}</Table.Td>
        </Table.Tr>
      )}
    />
  );
}

export function LoyaltyTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const result = useCustomerLoyaltyQuery({ id, page });
  const s = result.currentData?.summary;
  return (
    <Paged
      label="Lịch sử điểm"
      result={result}
      page={page}
      onPage={setPage}
      head={['Lúc', 'Loại', 'Điểm', 'Hết hạn']}
      empty="Chưa có giao dịch điểm nào."
      before={
        s && (
          <p>
            Điểm hiện có: <b>{s.points_available.toLocaleString('vi-VN')}</b>
            {s.points_expiring_soon > 0 &&
              ` · ${s.points_expiring_soon.toLocaleString('vi-VN')} điểm sắp hết hạn trong ${s.expiring_within_days} ngày`}
          </p>
        )
      }
      row={(t) => (
        <Table.Tr key={t.transaction_id} aria-label={`Điểm ${t.entry_no}`}>
          <Table.Td className="nowrap">{when(t.created_at)}</Table.Td>
          <Table.Td>{LOYALTY_TX[t.transaction_type] ?? t.transaction_type}</Table.Td>
          <Table.Td className="nowrap">{t.points > 0 ? `+${t.points}` : t.points}</Table.Td>
          <Table.Td className="nowrap">{when(t.expires_at)}</Table.Td>
        </Table.Tr>
      )}
    />
  );
}

const CARD_STATUS: Record<string, [string, string]> = {
  active: ['Đang dùng', ''],
  blocked: ['Đã khoá', 'major'],
  unlinked: ['Chưa gắn', 'muted'],
};

export function RfidTab({ id, uids }: { id: string; uids?: Record<string, string> }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Thẻ RFID"
      result={useCustomerRfidCardsQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Mã thẻ', 'Trạng thái', 'Ngày cấp']}
      empty="Khách chưa có thẻ RFID nào."
      row={(c) => {
        const [label, tone] = CARD_STATUS[c.status] ?? [c.status, ''];
        const uid = uids?.[c.id] ?? c.card_identifier;
        return (
          <Table.Tr key={c.id} aria-label={`Thẻ ${uid}`}>
            <Table.Td>
              <Link className="cell-title" to={`/admin/rfid-cards/${c.id}`}>
                {uid}
              </Link>
            </Table.Td>
            <Table.Td>
              <StatusBadge tone={tone}>{label}</StatusBadge>
            </Table.Td>
            <Table.Td className="nowrap">{when(c.issued_at)}</Table.Td>
          </Table.Tr>
        );
      }}
    />
  );
}

export function HistoryTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Lịch sử tài khoản"
      result={useUserStatusEventsQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Lúc', 'Sự kiện', 'Trạng thái', 'Người làm', 'Lý do']}
      empty="Tài khoản chưa đổi trạng thái lần nào."
      row={(e) => (
        <Table.Tr key={e.id} aria-label={`Sự kiện ${e.id}`}>
          <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
          <Table.Td>{STATUS_EVENT[e.event]}</Table.Td>
          <Table.Td className="nowrap">
            {STATUS[e.from_status][0]} → {STATUS[e.to_status][0]}
          </Table.Td>
          <Table.Td>
            {e.actor.full_name}
            <div className="muted small">{e.actor.email}</div>
          </Table.Td>
          <Table.Td className="small">{e.reason}</Table.Td>
        </Table.Tr>
      )}
    />
  );
}

/** T236: who saw this driver's full PII, which fields and why (GET …/pii-access-log). */
export function PiiLogTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  return (
    <Paged
      label="Nhật ký xem dữ liệu"
      result={usePiiAccessLogQuery({ id, page })}
      page={page}
      onPage={setPage}
      head={['Lúc', 'Người xem', 'Trường', 'Lý do']}
      empty="Chưa ai xem đầy đủ thông tin của khách này."
      row={(e) => (
        <Table.Tr key={e.id} aria-label={`Lần xem ${e.id}`}>
          <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
          <Table.Td>{e.admin.email}</Table.Td>
          <Table.Td>{e.fields.map((f) => PII_LABEL[f]).join(', ')}</Table.Td>
          <Table.Td className="small">{e.reason}</Table.Td>
        </Table.Tr>
      )}
    />
  );
}
