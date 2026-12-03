/**
 * Admin > Giá & khuyến mãi (T210 b, T209 / ADR-0026). One company: the Admin writes the company
 * default tariff and every site's own tariff (the same editor as the Operator page), and manages
 * the company-wide promotions (create, edit, end early; no delete). Everything goes through
 * admin/v1/operators/{id}/… of the platform's Operator (`useSoleOperator`).
 *
 * Tabs and filters live in the URL (`?tab=`, `?site=`, `?q=&status=&from=&to=`) so a link or a
 * reload shows the same view. Promotion filters and paging run on the server (`q`, `state`,
 * `from`, `to`, `page`), so a promotion past the first page is still found and edited.
 */
import { Button, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Promotion } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  useAdminPromotionsQuery,
  useAdminTariffsQuery,
  useDeactivatePromotionMutation,
  useListAdminSitesQuery,
} from '../../core/api/api';
import { dayRange, when, type DayRange } from '../../core/format/time';
import { useSoleOperator } from '../../features/operators/useSoleOperator';
import {
  discountText,
  pricingError,
  PROMOTION_STATE,
  promotionEnded,
  promotionState,
  type PromotionState,
} from '../../features/pricing/format';
import { PromotionDialog } from '../../features/pricing/PromotionDialog';
import { TariffSchedules } from '../../features/pricing/ScheduleTable';
import { TariffEditor } from '../../features/pricing/TariffEditor';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { DetailTabs } from '../../ui/DetailTabs';
import {
  ClearFiltersButton,
  DateRangeFilter,
  FilterBar,
  SearchInput,
  SelectFilter,
} from '../../ui/FilterBar';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { Pager, pageCount } from '../../ui/Pager';
import { SearchSelect } from '../../ui/SearchSelect';
import { Sheet } from '../../ui/Sheet';
import { StatusBadge } from '../../ui/StatusBadge';

const DEFAULT = 'default';
const DEFAULT_LABEL = 'Mặc định công ty';

/** Sets (or, when empty, removes) URL parameters, keeping the others. */
function useParamSetter() {
  const [params, setParams] = useSearchParams();
  const set = (values: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(values)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  return [params, set] as const;
}

// ---- Tariffs -----------------------------------------------------------------------------

function TariffTab({ operatorId, onNote }: { operatorId: string; onNote: (n: Note) => void }) {
  const [params, setParam] = useParamSetter();
  const sites = useListAdminSitesQuery({ operatorId });
  const siteId = params.get('site') ?? '';
  const site = sites.data?.items.find((s) => s.site_id === siteId);
  const scopeLabel = site ? `${site.site_code} · ${site.site_name}` : DEFAULT_LABEL;
  const {
    currentData: data,
    error,
    isFetching,
  } = useAdminTariffsQuery({ operatorId, ...(siteId ? { siteId } : {}) });
  const [editing, setEditing] = useState(false);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <div className="search-field">
          <SearchSelect
            label="Phạm vi biểu giá"
            value={siteId || DEFAULT}
            onChange={(v) => {
              onNote(null);
              setParam({ site: v === DEFAULT ? null : v });
            }}
            options={[
              {
                value: DEFAULT,
                label: DEFAULT_LABEL,
                detail: 'Trạm không có biểu giá riêng dùng biểu giá này',
              },
              ...(sites.data?.items ?? []).map((s) => ({
                value: s.site_id,
                label: `${s.site_code} · ${s.site_name}`,
                ...(s.address ? { detail: s.address } : {}),
              })),
            ]}
            placeholder="Gõ mã trạm, tên hoặc địa chỉ"
            nothingFound="Không có trạm nào khớp"
            loading={sites.isLoading}
          />
        </div>
        <Button
          type="button"
          leftSection={<IconPlus size={16} aria-hidden="true" />}
          disabled={!data}
          onClick={() => {
            onNote(null);
            setEditing(true);
          }}
        >
          Lập biểu giá mới
        </Button>
      </Group>
      {siteId && data?.source === 'operator' && (
        <Text size="sm" c="dimmed">
          Trạm chưa có biểu giá riêng nên đang dùng biểu giá mặc định công ty. Lập biểu giá mới để
          đặt giá riêng cho trạm.
        </Text>
      )}
      <TariffSchedules
        data={data}
        error={error}
        loading={isFetching}
        empty={
          siteId
            ? 'Trạm chưa có biểu giá riêng và công ty chưa có biểu giá mặc định.'
            : 'Công ty chưa có biểu giá mặc định. Trạm không có biểu giá riêng chưa bắt đầu sạc được.'
        }
      />
      {editing && data && (
        <TariffEditor
          operatorId={operatorId}
          siteId={siteId || undefined}
          scopeLabel={scopeLabel}
          // A site still on the default starts from the default's prices.
          current={data.upcoming.at(-1) ?? data.current}
          onCancel={() => setEditing(false)}
          onDone={(text) => {
            setEditing(false);
            onNote({ tone: 'ok', text: `${scopeLabel}: ${text}` });
          }}
        />
      )}
    </Stack>
  );
}

// ---- Promotions --------------------------------------------------------------------------

type StatusFilter = '' | PromotionState;
const STATUS_OPTIONS: readonly (readonly [StatusFilter, string])[] = [
  ['', 'Tất cả'],
  ['running', PROMOTION_STATE.running[0]],
  ['upcoming', PROMOTION_STATE.upcoming[0]],
  ['ended', PROMOTION_STATE.ended[0]],
];
const isStatus = (v: string | null): v is PromotionState =>
  v === 'running' || v === 'upcoming' || v === 'ended';

/** Rows per page of the promotion list (paged on the server). */
const PROMOTION_PAGE_SIZE = 10;

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; promotion: Promotion }
  | { kind: 'deactivate'; promotion: Promotion }
  | { kind: 'detail'; promotion: Promotion };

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
        </dl>
        <section aria-label="Lịch sử áp dụng">
          <Text fw={600} mb="xs">
            Lịch sử áp dụng
          </Text>
          <Notice tone="info">
            Chưa có lịch sử áp dụng: CSMS chưa áp mã khuyến mãi khi tính tiền phiên sạc, nên chưa có
            phiên nào dùng mã này.
          </Notice>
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

function PromotionTab({ operatorId, onNote }: { operatorId: string; onNote: (n: Note) => void }) {
  const [params, setParam] = useParamSetter();
  const q = params.get('q') ?? '';
  const rawStatus = params.get('status');
  const status: StatusFilter = isStatus(rawStatus) ? rawStatus : '';
  const range: DayRange = [params.get('from'), params.get('to')];
  const filtered = !!(q || status || range[0] || range[1]);
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useAdminPromotionsQuery({
    operatorId,
    q: q.trim(),
    state: status,
    ...dayRange(range),
    page,
    page_size: PROMOTION_PAGE_SIZE,
  });
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total, PROMOTION_PAGE_SIZE);
  const reset = () => setPage(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const open = (d: Dialog) => {
    onNote(null);
    setDialog(d);
  };
  const filter = (values: Record<string, string | null>) => {
    reset();
    setParam(values);
  };
  const done = (n: Note) => {
    setDialog(null);
    onNote(n);
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <Text size="sm" c="dimmed">
          Khuyến mãi áp dụng cho toàn công ty. Đơn vị vận hành chỉ xem. Mã khuyến mãi chưa được áp
          dụng khi tính tiền phiên sạc.
        </Text>
        <Button
          type="button"
          leftSection={<IconPlus size={16} aria-hidden="true" />}
          onClick={() => open({ kind: 'create' })}
        >
          Tạo khuyến mãi
        </Button>
      </Group>
      <FilterBar>
        <SearchInput
          label="Tìm mã"
          value={q}
          placeholder="VD: TET2027"
          onChange={(v) => filter({ q: v })}
        />
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={STATUS_OPTIONS}
          onChange={(v) => filter({ status: v })}
        />
        <DateRangeFilter
          label="Hiệu lực trong khoảng"
          value={range}
          onChange={([from, to]) => filter({ from, to })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => filter({ q: null, status: null, from: null, to: null })}
        />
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
          minWidth={860}
          footer={
            total > PROMOTION_PAGE_SIZE ? (
              <Pager
                label="Phân trang khuyến mãi"
                first={(page - 1) * PROMOTION_PAGE_SIZE + 1}
                last={(page - 1) * PROMOTION_PAGE_SIZE + rows.length}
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
              <Table.Th scope="col">Mã</Table.Th>
              <Table.Th scope="col">Giảm</Table.Th>
              <Table.Th scope="col">Thời gian</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((p) => {
              const [label, tone] = PROMOTION_STATE[promotionState(p)];
              const ended = promotionEnded(p);
              return (
                <Table.Tr key={p.id} aria-label={`Khuyến mãi ${p.promotion_code}`}>
                  <Table.Td className="cell-title">{p.promotion_code}</Table.Td>
                  <Table.Td className="nowrap">{discountText(p)}</Table.Td>
                  <Table.Td className="small">
                    {when(p.valid_from)} – {when(p.valid_to)}
                  </Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      <Button
                        type="button"
                        size="compact-sm"
                        variant="default"
                        onClick={() => open({ kind: 'detail', promotion: p })}
                      >
                        Chi tiết
                      </Button>
                      {!ended && (
                        <>
                          <Button
                            type="button"
                            size="compact-sm"
                            variant="light"
                            onClick={() => open({ kind: 'edit', promotion: p })}
                          >
                            Sửa
                          </Button>
                          <Button
                            type="button"
                            size="compact-sm"
                            variant="light"
                            color="danger"
                            onClick={() => open({ kind: 'deactivate', promotion: p })}
                          >
                            Ngừng
                          </Button>
                        </>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <PromotionDialog
          key={dialog.kind === 'edit' ? dialog.promotion.id : 'create'}
          operatorId={operatorId}
          {...(dialog.kind === 'edit' ? { promotion: dialog.promotion } : {})}
          onCancel={() => setDialog(null)}
          onDone={(text) => done({ tone: 'ok', text })}
        />
      )}
      {dialog?.kind === 'deactivate' && (
        <DeactivateDialog
          operatorId={operatorId}
          p={dialog.promotion}
          onCancel={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === 'detail' && (
        <PromotionDetail p={dialog.promotion} onClose={() => setDialog(null)} />
      )}
    </Stack>
  );
}

export function AdminPricingPage() {
  const { operator, isLoading, missing } = useSoleOperator();
  const [note, setNote] = useState<Note>(null);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Giá & khuyến mãi' }]}
        title="Giá & khuyến mãi"
        subtitle="Biểu giá mặc định của công ty, biểu giá riêng từng trạm và khuyến mãi toàn công ty."
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : missing || !operator ? (
        <Notice tone="warn">Chưa có đơn vị vận hành đang hoạt động để đặt giá.</Notice>
      ) : (
        <DetailTabs
          label="Mục"
          tabs={[
            {
              value: 'tariffs',
              label: 'Biểu giá',
              content: <TariffTab operatorId={operator.id} onNote={setNote} />,
            },
            {
              value: 'promotions',
              label: 'Khuyến mãi',
              content: <PromotionTab operatorId={operator.id} onNote={setNote} />,
            },
          ]}
        />
      )}
    </>
  );
}
