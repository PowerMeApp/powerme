/**
 * T210c "Khuyến mãi" (own page, was a tab of "Giá & khuyến mãi"): the company-wide promotions as a
 * full-width table with search, state and date filters in the URL, run on the server with server
 * paging (T210 review). The Admin creates, edits and ends them early; an Operator account searches,
 * filters and reads (T209: promotions stay the Admin's). Each row says who created it and, when it
 * was ended early, who ended it (migration 0051; older rows show "Không rõ"). The code is a link
 * (`?promo=<id>`) that opens the detail sheet, so a detail can be shared and Back closes it.
 */
import { ActionIcon, Button, Group, Loader, Menu, Stack, Table, Text } from '@mantine/core';
import { IconDots, IconPencil, IconPlayerStop, IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Promotion } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useDeactivatePromotionMutation, usePromotionsQuery } from '../../core/api/api';
import { dayRange, when, type DayRange } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import {
  ClearFiltersButton,
  DateRangeFilter,
  FilterBar,
  SearchInput,
  SelectFilter,
} from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { Sheet } from '../../ui/Sheet';
import { StatusBadge } from '../../ui/StatusBadge';
import {
  discountText,
  personName,
  pricingError,
  PROMOTION_STATE,
  promotionEnded,
  promotionState,
  vnd,
  type PromotionState,
} from './format';
import { PromotionDialog } from './PromotionDialog';
import type { PricingScope } from './usePricingScope';

type StatusFilter = '' | PromotionState;
const STATUS_OPTIONS: readonly (readonly [StatusFilter, string])[] = [
  ['', 'Tất cả'],
  ['running', PROMOTION_STATE.running[0]],
  ['upcoming', PROMOTION_STATE.upcoming[0]],
  ['ended', PROMOTION_STATE.ended[0]],
];
const isStatus = (v: string | null): v is PromotionState =>
  v === 'running' || v === 'upcoming' || v === 'ended';

/** Rows per page (paged on the server). */
export const PROMOTION_PAGE_SIZE = 20;

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; promotion: Promotion }
  | { kind: 'deactivate'; promotion: Promotion };

function PromotionDetail({ p, onClose }: { p: Promotion; onClose: () => void }) {
  const [label, tone] = PROMOTION_STATE[promotionState(p)];
  return (
    <Sheet title={`Khuyến mãi ${p.promotion_code}`} onClose={onClose}>
      <Stack gap="md">
        <dl className="info-list">
          <dt>Mã</dt>
          <dd>{p.promotion_code}</dd>
          <dt>Giảm</dt>
          <dd>{discountText(p)}</dd>
          <dt>Bắt đầu</dt>
          <dd>{when(p.valid_from)}</dd>
          <dt>Kết thúc</dt>
          <dd>{when(p.valid_to)}</dd>
          <dt>Trạng thái</dt>
          <dd>
            <StatusBadge tone={tone}>{label}</StatusBadge>
          </dd>
          <dt>Phạm vi</dt>
          <dd>Toàn công ty (mọi trạm)</dd>
          <dt>Người tạo</dt>
          <dd>{personName(p.created_by)}</dd>
          <dt>Sửa lần cuối</dt>
          <dd>{personName(p.updated_by)}</dd>
          {p.ended_by && (
            <>
              <dt>Người kết thúc sớm</dt>
              <dd>{p.ended_by.full_name}</dd>
            </>
          )}
        </dl>
        <section aria-label="Lịch sử áp dụng">
          <Text fw={600} mb="xs">
            Lịch sử áp dụng
          </Text>
          {p.applied_sessions > 0 ? (
            <dl className="info-list">
              <dt>Số phiên đã giảm</dt>
              <dd>{p.applied_sessions.toLocaleString('vi-VN')}</dd>
              <dt>Tổng đã giảm</dt>
              <dd>{vnd(p.discount_total_vnd)}</dd>
            </dl>
          ) : (
            <Notice tone="info">Chưa có phiên nào được giảm theo mã này.</Notice>
          )}
        </section>
        <Group justify="flex-end">
          <Button type="button" variant="subtle" color="slate" onClick={onClose}>
            Đóng
          </Button>
        </Group>
      </Stack>
    </Sheet>
  );
}

function DeactivateDialog({
  operatorId,
  p,
  onDone,
  onCancel,
}: {
  operatorId: string;
  p: Promotion;
  onDone: (n: Note) => void;
  onCancel: () => void;
}) {
  const [deactivate, { isLoading }] = useDeactivatePromotionMutation();
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={`Ngừng khuyến mãi ${p.promotion_code}?`}
      confirmLabel="Ngừng khuyến mãi"
      danger
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() =>
        void deactivate({ operatorId, id: p.id }).then((res) => {
          if ('error' in res) {
            if ((res.error as { code?: string }).code === 'promotion_expired')
              return onDone({ tone: 'warn', text: pricingError(res.error) });
            return setError(pricingError(res.error));
          }
          onDone({ tone: 'ok', text: `Đã ngừng khuyến mãi ${p.promotion_code}` });
        })
      }
    >
      <Text size="sm">
        Khuyến mãi kết thúc ngay bây giờ và không bật lại được. Muốn chạy tiếp thì tạo mã mới.
      </Text>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmDialog>
  );
}

export function PromotionList({
  scope,
  onNote,
}: {
  scope: PricingScope;
  onNote: (n: Note) => void;
}) {
  const [params, setParams] = useSearchParams();
  const admin = scope.role === 'admin' && !!scope.operatorId;
  const q = params.get('q') ?? '';
  const rawStatus = params.get('status');
  const status: StatusFilter = isStatus(rawStatus) ? rawStatus : '';
  const range: DayRange = [params.get('from'), params.get('to')];
  const page = Math.max(1, Number(params.get('page')) || 1);
  const filtered = !!(q || status || range[0] || range[1]);
  const { data, error, isLoading } = usePromotionsQuery({
    ...(scope.operatorId ? { operatorId: scope.operatorId } : {}),
    q: q.trim(),
    state: status,
    ...dayRange(range),
    page,
    page_size: PROMOTION_PAGE_SIZE,
  });
  const rows = data?.items ?? [];
  const shown = rows.find((r) => r.id === params.get('promo'));
  /** The current query with `promo` set (or removed): the code link and closing the sheet. */
  const withPromo = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('promo', id);
    else next.delete('promo');
    const qs = next.toString();
    return qs ? `?${qs}` : '?';
  };
  const total = data?.total ?? 0;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const set = (values: Record<string, string | null>, keepPage = false) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(values)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!keepPage) next.delete('page');
        next.delete('promo');
        return next;
      },
      { replace: true },
    );
  const open = (d: Dialog) => {
    onNote(null);
    setDialog(d);
  };
  const done = (n: Note) => {
    setDialog(null);
    onNote(n);
  };

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        Khuyến mãi áp dụng cho toàn công ty (mọi trạm).{' '}
        {admin ? 'Đơn vị vận hành chỉ xem.' : 'Quản trị viên tạo, sửa và ngừng khuyến mãi.'} Mỗi
        phiên sạc tự được giảm theo một mã có lợi nhất cho tài xế, trong các mã đang chạy lúc bắt
        đầu sạc.
      </Text>
      <FilterBar>
        <SearchInput
          label="Tìm mã"
          value={q}
          placeholder="VD: TET2027"
          onChange={(v) => set({ q: v })}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(v) => set({ status: v })}
        />
        <DateRangeFilter
          label="Hiệu lực trong khoảng"
          value={range}
          onChange={([from, to]) => set({ from, to })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => set({ q: null, status: null, from: null, to: null })}
        />
        {admin && (
          <Button
            type="button"
            ml="auto"
            leftSection={<IconPlus size={16} aria-hidden="true" />}
            onClick={() => open({ kind: 'create' })}
          >
            Tạo khuyến mãi
          </Button>
        )}
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{pricingError(error)}</Notice>
      ) : rows.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có khuyến mãi nào khớp bộ lọc.' : 'Chưa có khuyến mãi nào.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Danh sách khuyến mãi"
          minWidth={1160}
          footer={
            total > PROMOTION_PAGE_SIZE ? (
              <Pager
                label="Phân trang khuyến mãi"
                first={(page - 1) * PROMOTION_PAGE_SIZE + 1}
                last={(page - 1) * PROMOTION_PAGE_SIZE + rows.length}
                total={total}
                page={page}
                pages={pageCount(total, PROMOTION_PAGE_SIZE)}
                onPage={(p) => set({ page: p > 1 ? String(p) : null }, true)}
              />
            ) : undefined
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Mã</Table.Th>
              <Table.Th scope="col">Giảm</Table.Th>
              <Table.Th scope="col">Thời gian</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Đã áp dụng</Table.Th>
              <Table.Th scope="col">Người tạo</Table.Th>
              <Table.Th scope="col">Người kết thúc</Table.Th>
              {admin && <Table.Th scope="col">Thao tác</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((p) => {
              const [label, tone] = PROMOTION_STATE[promotionState(p)];
              const ended = promotionEnded(p);
              return (
                <Table.Tr
                  key={p.id}
                  aria-label={`Khuyến mãi ${p.promotion_code}`}
                  data-tone={ended ? 'muted' : undefined}
                >
                  <Table.Td className="nowrap">
                    <Link className="cell-title" to={withPromo(p.id)}>
                      {p.promotion_code}
                    </Link>
                  </Table.Td>
                  <Table.Td className="nowrap">{discountText(p)}</Table.Td>
                  <Table.Td className="small">
                    {when(p.valid_from)} – {when(p.valid_to)}
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                  <Table.Td className="nowrap">
                    {p.applied_sessions > 0
                      ? `${p.applied_sessions.toLocaleString('vi-VN')} phiên · ${vnd(p.discount_total_vnd)}`
                      : '—'}
                  </Table.Td>
                  <Table.Td>{personName(p.created_by)}</Table.Td>
                  <Table.Td>{p.ended_by ? p.ended_by.full_name : '—'}</Table.Td>
                  {admin && (
                    <Table.Td>
                      {!ended && (
                        <Menu position="bottom-end" withinPortal shadow="md">
                          <Menu.Target>
                            <ActionIcon
                              variant="subtle"
                              color="slate"
                              aria-label={`Thao tác cho ${p.promotion_code}`}
                            >
                              <IconDots size={18} aria-hidden="true" />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item
                              leftSection={<IconPencil size={16} />}
                              onClick={() => open({ kind: 'edit', promotion: p })}
                            >
                              Sửa
                            </Menu.Item>
                            <Menu.Divider />
                            <Menu.Item
                              color="danger"
                              leftSection={<IconPlayerStop size={16} />}
                              onClick={() => open({ kind: 'deactivate', promotion: p })}
                            >
                              Ngừng
                            </Menu.Item>
                          </Menu.Dropdown>
                        </Menu>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
      {admin && (dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <PromotionDialog
          key={dialog.kind === 'edit' ? dialog.promotion.id : 'create'}
          operatorId={scope.operatorId!}
          {...(dialog.kind === 'edit' ? { promotion: dialog.promotion } : {})}
          onCancel={() => setDialog(null)}
          onDone={(text) => done({ tone: 'ok', text })}
        />
      )}
      {admin && dialog?.kind === 'deactivate' && (
        <DeactivateDialog
          operatorId={scope.operatorId!}
          p={dialog.promotion}
          onCancel={() => setDialog(null)}
          onDone={done}
        />
      )}
      {shown && <PromotionDetail p={shown} onClose={() => setParams(withPromo(null))} />}
    </Stack>
  );
}
