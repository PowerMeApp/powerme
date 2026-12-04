/**
 * T233 "Giao dịch thanh toán" tabs: top-ups, refunds (every status) and the credit ledger, across all
 * drivers. Filters live in the URL and go to the CSMS as they are; the CSMS pages (20 rows, newest
 * first). A filter change goes back to page 1, and a response for another page is not shown.
 * T233b: a refund row opens the refund page; the ledger filters by driver ID.
 */
import { Anchor, Loader, Table } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type {
  CustomerPage,
  PaymentLedgerQuery,
  PaymentRefundsQuery,
  PaymentTopUpsQuery,
} from '@powerme/shared';
import {
  usePaymentLedgerQuery,
  usePaymentRefundsQuery,
  usePaymentTopUpsQuery,
} from '../../core/api/api';
import { useDebounced } from '../../core/search/search';
import { DataTable, EmptyState } from '../../ui/DataTable';
import {
  ClearFiltersButton,
  DateRangeFilter,
  FilterBar,
  SearchInput,
  SelectFilter,
} from '../../ui/FilterBar';
import { Notice } from '../../ui/Notice';
import { Pager } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import { billingError, REFUND_KIND, vnd, when } from '../billing/format';
import {
  ADJUSTMENT_REASON,
  CREDIT_TX,
  INVOICE_STATUS,
  REFUND_STATUS,
  TOP_UP_STATUS,
} from '../customers/format';
import { INVOICE_FILTER, PAYMENTS_PAGE_SIZE, serverPage } from './format';

/** Filters of the open tab, read from and written to the URL (`?tab=` is kept). */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  /** A value from the URL, or '' when it is not one of `allowed`. */
  const pick = <V extends string>(k: string, allowed: readonly V[]): V | '' =>
    (allowed as readonly string[]).includes(get(k)) ? (get(k) as V) : '';
  const update = (changes: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(changes)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );
  const range = {
    value: [get('from') || null, get('to') || null] as [string | null, string | null],
    onChange: ([from, to]: [string | null, string | null]) =>
      update({ from: from ?? '', to: to ?? '' }),
  };
  return { get, pick, update, range };
}

/** Page of the current filters: back to 1 whenever they change. */
export function usePage(query: object) {
  const key = JSON.stringify(query);
  const [paging, setPaging] = useState({ key, page: 1 });
  const page = paging.key === key ? paging.page : 1;
  return [page, (p: number) => setPaging({ key, page: p })] as const;
}

/** Only the set values: the API takes no empty parameter. */
export function compact<T extends object>(q: T): T {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '' && v !== undefined)) as T;
}

function Paged<T>({
  label,
  result: { data, error, isFetching },
  page,
  onPage,
  head,
  row,
  minWidth = 960,
}: {
  label: string;
  result: { data?: CustomerPage<T> | undefined; error?: unknown; isFetching: boolean };
  page: number;
  onPage: (page: number) => void;
  head: string[];
  row: (item: T) => ReactNode;
  minWidth?: number;
}) {
  const current = data && data.page === page ? data : undefined;
  if (!current && isFetching) return <Loader size="sm" aria-label="Đang tải…" />;
  if (error && !current) return <Notice tone="error">{billingError(error)}</Notice>;
  if (!current) return null;
  if (current.total === 0) return <EmptyState>Không có giao dịch nào khớp bộ lọc.</EmptyState>;
  const pager = serverPage(current);
  return (
    <DataTable
      label={label}
      minWidth={minWidth}
      footer={<Pager label={`Phân trang ${label.toLowerCase()}`} {...pager} onPage={onPage} />}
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
      <Table.Tbody>{current.items.map(row)}</Table.Tbody>
    </DataTable>
  );
}

function DriverLink({ d }: { d: { driver_id: string; full_name: string } }) {
  return (
    <Anchor
      component={Link}
      to={`/admin/customers/${d.driver_id}`}
      onClick={(e) => e.stopPropagation()}
    >
      {d.full_name}
    </Anchor>
  );
}

const TOP_UP_STATUSES = ['pending', 'credited', 'failed', 'expired', 'refunded'] as const;
const INVOICE_VALUES = INVOICE_FILTER.map(([v]) => v).filter(Boolean) as Exclude<
  (typeof INVOICE_FILTER)[number][0],
  ''
>[];

export function TopUpsTab() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const [search, setSearch] = useState(f.get('q'));
  const q = useDebounced(search.trim());
  const urlQ = f.get('q');
  // The settled search goes to the URL like the other filters.
  useEffect(() => {
    if (q !== urlQ) f.update({ q });
  }, [q]);
  const status = f.pick('status', TOP_UP_STATUSES);
  const usedPoints = f.pick('used_points', ['true', 'false'] as const);
  const invoice = f.pick('invoice_status', INVOICE_VALUES);
  const query = compact<PaymentTopUpsQuery>({
    status: status || undefined,
    used_points: usedPoints ? usedPoints === 'true' : undefined,
    invoice_status: invoice || undefined,
    q: q || undefined,
    from: f.get('from') || undefined,
    to: f.get('to') || undefined,
  });
  const [page, setPage] = usePage(query);
  const result = usePaymentTopUpsQuery({ ...query, page, page_size: PAYMENTS_PAGE_SIZE });
  const filtered = Object.keys(query).length > 0;
  return (
    <>
      <FilterBar>
        <SearchInput
          label="Tìm"
          placeholder="Mã giao dịch hoặc email"
          value={search}
          onChange={setSearch}
        />
        <DateRangeFilter value={f.range.value} onChange={f.range.onChange} />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...TOP_UP_STATUSES.map((s) => [s, TOP_UP_STATUS[s][0]] as const),
          ]}
          onChange={(v) => f.update({ status: v })}
        />
        <SelectFilter
          label="Dùng điểm"
          value={usedPoints}
          options={[
            ['', 'Tất cả'],
            ['true', 'Có dùng điểm'],
            ['false', 'Không dùng điểm'],
          ]}
          onChange={(v) => f.update({ used_points: v })}
        />
        <SelectFilter
          label="Hoá đơn"
          value={invoice}
          options={INVOICE_FILTER}
          onChange={(v) => f.update({ invoice_status: v })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setSearch('');
            f.update({ q: '', status: '', used_points: '', invoice_status: '', from: '', to: '' });
          }}
        />
      </FilterBar>
      <Paged
        label="Nạp tiền"
        result={result}
        page={page}
        onPage={setPage}
        head={[
          'Lần nạp',
          'Tài xế',
          'Lúc tạo',
          'Số tiền',
          'Điểm dùng',
          'Đã trả',
          'Trạng thái',
          'Hoá đơn',
        ]}
        row={(t) => {
          const [label, tone] = TOP_UP_STATUS[t.status];
          const to = `/admin/payments/top-ups/${t.top_up_id}`;
          return (
            <Table.Tr
              key={t.top_up_id}
              aria-label={`Lần nạp #${t.top_up_id}`}
              className="row-link"
              onClick={() => void navigate(to)}
            >
              <Table.Td>
                <Anchor component={Link} to={to} className="cell-title">
                  #{t.top_up_id}
                </Anchor>
                <div className="muted small">{t.gateway_reference}</div>
              </Table.Td>
              <Table.Td>
                <DriverLink d={t.driver} />
              </Table.Td>
              <Table.Td className="nowrap">{when(t.created_at)}</Table.Td>
              <Table.Td className="nowrap">{vnd(t.amount_vnd)}</Table.Td>
              <Table.Td className="nowrap">
                {t.points_redeemed > 0 ? (
                  <>
                    {t.points_redeemed} điểm
                    <div className="muted small">-{vnd(t.points_discount_vnd)}</div>
                  </>
                ) : (
                  '—'
                )}
              </Table.Td>
              <Table.Td className="nowrap">{vnd(t.amount_paid_vnd)}</Table.Td>
              <Table.Td>
                <StatusBadge tone={tone}>{label}</StatusBadge>
                {t.refund_status && (
                  <div className="muted small">Hoàn: {REFUND_STATUS[t.refund_status]}</div>
                )}
              </Table.Td>
              <Table.Td className="small">
                {t.invoice ? (INVOICE_STATUS[t.invoice.status] ?? t.invoice.status) : '—'}
                {t.invoice?.invoice_no && <div className="muted small">{t.invoice.invoice_no}</div>}
              </Table.Td>
            </Table.Tr>
          );
        }}
      />
    </>
  );
}

const REFUND_STATUSES = ['requested', 'done', 'failed'] as const;
const REFUND_KINDS = ['top_up', 'late_payment', 'account_closure'] as const;

export function RefundsTab() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const status = f.pick('status', REFUND_STATUSES);
  const kind = f.pick('kind', REFUND_KINDS);
  const query = compact<PaymentRefundsQuery>({
    status: status || undefined,
    kind: kind || undefined,
    from: f.get('from') || undefined,
    to: f.get('to') || undefined,
  });
  const [page, setPage] = usePage(query);
  const result = usePaymentRefundsQuery({ ...query, page, page_size: PAYMENTS_PAGE_SIZE });
  return (
    <>
      <FilterBar>
        <DateRangeFilter value={f.range.value} onChange={f.range.onChange} />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[['', 'Tất cả'], ...REFUND_STATUSES.map((s) => [s, REFUND_STATUS[s]!] as const)]}
          onChange={(v) => f.update({ status: v })}
        />
        <SelectFilter
          label="Loại"
          value={kind}
          options={[['', 'Tất cả'], ...REFUND_KINDS.map((k) => [k, REFUND_KIND[k]] as const)]}
          onChange={(v) => f.update({ kind: v })}
        />
        <ClearFiltersButton
          active={Object.keys(query).length > 0}
          onClear={() => f.update({ status: '', kind: '', from: '', to: '' })}
        />
      </FilterBar>
      <Paged
        label="Hoàn tiền"
        result={result}
        page={page}
        onPage={setPage}
        head={['Hoàn tiền', 'Tài xế', 'Lần nạp', 'Loại', 'Số tiền', 'Trạng thái', 'Hoàn xong']}
        row={(r) => (
          <Table.Tr
            key={r.refund_id}
            aria-label={`Hoàn tiền #${r.refund_id}`}
            className="row-link"
            onClick={() => void navigate(`/admin/payments/refunds/${r.refund_id}`)}
          >
            <Table.Td className="nowrap">
              <Anchor
                component={Link}
                to={`/admin/payments/refunds/${r.refund_id}`}
                className="cell-title"
                onClick={(e) => e.stopPropagation()}
              >
                #{r.refund_id}
              </Anchor>
              <div className="muted small">{when(r.created_at)}</div>
            </Table.Td>
            <Table.Td>
              <DriverLink d={r.driver} />
            </Table.Td>
            <Table.Td>
              <Anchor
                component={Link}
                to={`/admin/payments/top-ups/${r.top_up_id}`}
                onClick={(e) => e.stopPropagation()}
              >
                #{r.top_up_id}
              </Anchor>
              <div className="muted small">{r.gateway_reference}</div>
            </Table.Td>
            <Table.Td className="small">
              {REFUND_KIND[r.kind]}
              {r.requested_by === null && <div className="muted small">Hệ thống tạo</div>}
            </Table.Td>
            <Table.Td className="nowrap">{vnd(r.amount_vnd)}</Table.Td>
            <Table.Td className="small">
              {REFUND_STATUS[r.status]}
              {r.failure_reason && <div className="muted small">{r.failure_reason}</div>}
            </Table.Td>
            <Table.Td className="small nowrap">
              {when(r.completed_at)}
              {r.gateway_refund_no && <div className="muted small">{r.gateway_refund_no}</div>}
            </Table.Td>
          </Table.Tr>
        )}
      />
    </>
  );
}

export const TX_TYPES = [
  'top_up',
  'session_debit',
  'refund',
  'adjustment',
  'reservation_fee',
] as const;
const TX_REASONS = [
  'manual',
  'closure_non_refundable',
  'closure_waiver',
  'session_correction',
] as const;

const signed = (n: number) => `${n > 0 ? '+' : ''}${vnd(n)}`;

/** A driver ID as the CSMS takes it; anything else is not sent (shown as an input error). */
const DRIVER_ID = /^[1-9][0-9]{0,18}$/;
const MAX_DRIVER_ID = 9223372036854775807n;
const isDriverId = (value: string) => DRIVER_ID.test(value) && BigInt(value) <= MAX_DRIVER_ID;

export function LedgerTab() {
  const f = useUrlFilters();
  const type = f.pick('transaction_type', TX_TYPES);
  const reason = f.pick('adjustment_reason', TX_REASONS);
  const [driverInput, setDriverInput] = useState(f.get('driver_id'));
  const typed = useDebounced(driverInput.trim());
  const urlDriver = f.get('driver_id');
  // The settled ID goes to the URL like the other filters (only a well-formed one).
  useEffect(() => {
    const next = isDriverId(typed) ? typed : '';
    if (next !== urlDriver) f.update({ driver_id: next });
  }, [typed]);
  const driverId = isDriverId(urlDriver) ? urlDriver : '';
  const query = compact<PaymentLedgerQuery>({
    driver_id: driverId || undefined,
    transaction_type: type || undefined,
    adjustment_reason: reason || undefined,
    from: f.get('from') || undefined,
    to: f.get('to') || undefined,
  });
  const [page, setPage] = usePage(query);
  const result = usePaymentLedgerQuery({ ...query, page, page_size: PAYMENTS_PAGE_SIZE });
  return (
    <>
      <FilterBar>
        <SearchInput
          label="ID tài xế"
          placeholder="Ví dụ 1024"
          value={driverInput}
          onChange={setDriverInput}
          error={
            typed && !isDriverId(typed) ? 'ID tài xế phải từ 1 đến 9223372036854775807' : undefined
          }
        />
        <DateRangeFilter value={f.range.value} onChange={f.range.onChange} />
        <SelectFilter
          label="Loại bút toán"
          value={type}
          options={[['', 'Tất cả'], ...TX_TYPES.map((t) => [t, CREDIT_TX[t]!] as const)]}
          onChange={(v) => f.update({ transaction_type: v })}
        />
        <SelectFilter
          label="Lý do điều chỉnh"
          value={reason}
          options={[['', 'Tất cả'], ...TX_REASONS.map((r) => [r, ADJUSTMENT_REASON[r]!] as const)]}
          onChange={(v) => f.update({ adjustment_reason: v })}
        />
        <ClearFiltersButton
          active={Object.keys(query).length > 0}
          onClear={() => {
            setDriverInput('');
            f.update({
              driver_id: '',
              transaction_type: '',
              adjustment_reason: '',
              from: '',
              to: '',
            });
          }}
        />
      </FilterBar>
      <Paged
        label="Sổ cái"
        result={result}
        page={page}
        onPage={setPage}
        head={['Thời điểm', 'Tài xế', 'Loại', 'Số tiền', 'Số dư sau', 'Liên quan']}
        row={(e) => (
          <Table.Tr key={e.transaction_id} aria-label={`Bút toán #${e.transaction_id}`}>
            <Table.Td className="nowrap">{when(e.created_at)}</Table.Td>
            <Table.Td>
              <DriverLink d={e.driver} />
            </Table.Td>
            <Table.Td className="small">
              {CREDIT_TX[e.transaction_type] ?? e.transaction_type}
              {e.adjustment_reason && (
                <div className="muted small">
                  {ADJUSTMENT_REASON[e.adjustment_reason] ?? e.adjustment_reason}
                </div>
              )}
            </Table.Td>
            <Table.Td className="nowrap">{signed(e.amount_vnd)}</Table.Td>
            <Table.Td className="nowrap">{vnd(e.balance_after_vnd)}</Table.Td>
            <Table.Td className="small">
              {e.top_up_id ? (
                <Anchor component={Link} to={`/admin/payments/top-ups/${e.top_up_id}`}>
                  Lần nạp #{e.top_up_id}
                </Anchor>
              ) : e.session_id ? (
                <Anchor component={Link} to={`/admin/sessions/${e.session_id}`}>
                  Phiên #{e.session_id}
                </Anchor>
              ) : e.credit_adjustment_id ? (
                `Điều chỉnh #${e.credit_adjustment_id}`
              ) : e.reservation_id ? (
                `Giữ chỗ #${e.reservation_id}`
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
