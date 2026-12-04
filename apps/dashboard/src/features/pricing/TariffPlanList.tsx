/**
 * T210c "Biểu giá": the named tariff plans as one full-width table, like the other list pages
 * (Phiên sạc, Trạm sạc). Rows show the general fields only (name, scope, state, effective dates,
 * number of bands, price range, creator, last change); a click opens the plan's page with its
 * bands. Search, scope, state and date filters live in the URL and run on the server, with server
 * paging. Shared by the Admin (company default + every site) and an Operator account (its site,
 * and the default read-only, which it can copy into a site plan).
 */
import { ActionIcon, Button, Loader, Menu, Stack, Table, Text } from '@mantine/core';
import {
  IconCalendarCheck,
  IconCopy,
  IconDots,
  IconPencil,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { useState, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { TariffPlan, TariffPlanDetail, TariffPlanState } from '@powerme/shared';
import {
  useLazyTariffPlanQuery,
  useListAdminSitesQuery,
  useTariffPlansQuery,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import {
  ClearFiltersButton,
  DateRangeFilter,
  FilterBar,
  SearchInput,
  SelectFilter,
} from '../../ui/FilterBar';
import type { Note } from '../../ui/Notice';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import {
  effectiveText,
  personName,
  PLAN_STATE,
  planScope,
  priceRange,
  pricingError,
} from './format';
import { ActivatePlanDialog, activateLabel, DeletePlanDialog } from './PlanDialogs';
import { TariffPlanDialog, type PlanDialogMode } from './TariffPlanDialog';
import type { PricingScope } from './usePricingScope';

export const PLAN_PAGE_SIZE = 20;

const STATE_OPTIONS: readonly (readonly ['' | TariffPlanState, string])[] = [
  ['', 'Tất cả'],
  ['in_use', PLAN_STATE.in_use[0]],
  ['upcoming', PLAN_STATE.upcoming[0]],
  ['draft', PLAN_STATE.draft[0]],
  ['ended', PLAN_STATE.ended[0]],
];
const isState = (v: string | null): v is TariffPlanState =>
  v === 'in_use' || v === 'upcoming' || v === 'draft' || v === 'ended';

type Dialog =
  | { kind: 'form'; mode: PlanDialogMode }
  | { kind: 'activate'; plan: TariffPlan }
  | { kind: 'delete'; plan: TariffPlan };

/** What a row lets the caller do (the detail page shows the same buttons). */
export function planActions(plan: TariffPlan) {
  return {
    edit: plan.can_edit,
    activate: plan.can_edit && plan.state !== 'in_use',
    remove: plan.can_edit && !plan.locked,
  };
}

/**
 * `scope` URL value: Admin `default` (its own plans, the default view) | `all` | `site:<id>`;
 * Operator `all` (default) | `mine` | `default`.
 */
function scopeQuery(scope: PricingScope, raw: string | null) {
  const value = raw ?? (scope.role === 'admin' ? 'default' : 'all');
  if (value === 'default') return { value, query: { scope: 'default' as const } };
  if (value === 'mine') return { value, query: { scope: 'site' as const } };
  if (value.startsWith('site:'))
    return { value, query: { scope: 'site' as const, site_id: value.slice(5) } };
  return { value: 'all', query: {} };
}

export function TariffPlanList({
  scope,
  onNote,
}: {
  scope: PricingScope;
  onNote: (n: Note) => void;
}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const admin = scope.role === 'admin';
  const sites = useListAdminSitesQuery(
    { ...(scope.operatorId ? { operatorId: scope.operatorId } : {}) },
    { skip: !admin },
  );
  const q = params.get('q') ?? '';
  const rawState = params.get('state');
  const state = isState(rawState) ? rawState : '';
  const from = params.get('from');
  const to = params.get('to');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const scoped = scopeQuery(scope, params.get('scope'));
  const filtered = !!(q || state || from || to) || scoped.value !== (admin ? 'default' : 'all');
  const { data, error, isLoading, isFetching } = useTariffPlansQuery({
    ...(scope.operatorId ? { operatorId: scope.operatorId } : {}),
    ...scoped.query,
    q: q.trim(),
    state,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    page,
    page_size: PLAN_PAGE_SIZE,
  });
  const [dialog, setDialog] = useState<Dialog | null>(null);

  /** Sets (or, when empty, removes) URL parameters; a filter change goes back to page 1. */
  const set = (values: Record<string, string | null>, keepPage = false) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(values)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!keepPage) next.delete('page');
        return next;
      },
      { replace: true },
    );
  const open = (d: Dialog) => {
    onNote(null);
    setDialog(d);
  };
  const done = (text: string) => {
    setDialog(null);
    onNote({ tone: 'ok', text });
  };
  const stop = (e: MouseEvent) => e.stopPropagation();
  const [fetchPlan] = useLazyTariffPlanQuery();
  /** Edit and copy need the bands, which the list rows do not carry. */
  const withBands = async (plan: TariffPlan, then: (d: TariffPlanDetail) => void) => {
    onNote(null);
    const res = await fetchPlan({
      id: plan.id,
      ...(scope.operatorId ? { operatorId: scope.operatorId } : {}),
    });
    if (res.data) then(res.data);
    else onNote({ tone: 'error', text: pricingError(res.error) });
  };

  const scopeOptions: readonly (readonly [string, string])[] = admin
    ? [
        ['default', 'Giá chung công ty'],
        ['all', 'Tất cả phạm vi'],
        ...(sites.data?.items ?? []).map(
          (s) => [`site:${s.site_id}`, `${s.site_code} · ${s.site_name}`] as const,
        ),
      ]
    : [
        ['all', 'Tất cả'],
        ['mine', 'Giá riêng của trạm'],
        ['default', 'Giá chung công ty'],
      ];
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  // Admin creating from a site filter starts with that site as the scope.
  const createSite = scoped.value.startsWith('site:') ? scoped.value.slice(5) : null;

  return (
    <Stack gap="md">
      <FilterBar>
        <SearchInput
          label="Tìm theo tên"
          value={q}
          placeholder="VD: Giá điện 2027"
          onChange={(v) => set({ q: v })}
        />
        <SelectFilter
          label="Phạm vi"
          value={scoped.value}
          options={scopeOptions}
          onChange={(v) => set({ scope: v === (admin ? 'default' : 'all') ? null : v })}
        />
        <SelectFilter
          label="Trạng thái"
          value={state}
          options={STATE_OPTIONS}
          onChange={(v) => set({ state: v })}
        />
        <DateRangeFilter
          label="Áp dụng trong khoảng"
          value={[from, to]}
          onChange={([f, t]) => set({ from: f, to: t })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => set({ q: null, scope: null, state: null, from: null, to: null })}
        />
        <Button
          type="button"
          ml="auto"
          leftSection={<IconPlus size={16} aria-hidden="true" />}
          onClick={() => open({ kind: 'form', mode: { kind: 'create', siteId: createSite } })}
        >
          Tạo biểu giá
        </Button>
      </FilterBar>
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{pricingError(error)}</Notice>
      ) : rows.length === 0 ? (
        <EmptyState>
          {filtered ? 'Không có biểu giá nào khớp bộ lọc.' : 'Chưa có biểu giá nào.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Danh sách biểu giá"
          minWidth={1080}
          aria-busy={isFetching}
          footer={
            total > PLAN_PAGE_SIZE ? (
              <Pager
                label="Phân trang biểu giá"
                first={(page - 1) * PLAN_PAGE_SIZE + 1}
                last={(page - 1) * PLAN_PAGE_SIZE + rows.length}
                total={total}
                page={page}
                pages={pageCount(total, PLAN_PAGE_SIZE)}
                onPage={(p) => set({ page: p > 1 ? String(p) : null }, true)}
              />
            ) : undefined
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Tên biểu giá</Table.Th>
              <Table.Th scope="col">Phạm vi</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Hiệu lực</Table.Th>
              <Table.Th scope="col">Khung giờ</Table.Th>
              <Table.Th scope="col">Giá</Table.Th>
              <Table.Th scope="col">Người tạo</Table.Th>
              <Table.Th scope="col">Cập nhật</Table.Th>
              <Table.Th scope="col">Thao tác</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((p) => {
              const [label, tone] = PLAN_STATE[p.state];
              const can = planActions(p);
              const href = `${scope.base}/tariffs/${p.id}`;
              return (
                <Table.Tr
                  key={p.id}
                  aria-label={`Biểu giá ${p.name}`}
                  className="row-link"
                  data-tone={p.state === 'ended' ? 'muted' : undefined}
                  onClick={() => navigate(href)}
                >
                  <Table.Td className="cell-title">
                    <Link to={href} onClick={stop}>
                      {p.name}
                    </Link>
                  </Table.Td>
                  <Table.Td>{planScope(p)}</Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                  <Table.Td className="nowrap">{effectiveText(p)}</Table.Td>
                  <Table.Td>{p.band_count}</Table.Td>
                  <Table.Td className="nowrap">{priceRange(p)}</Table.Td>
                  <Table.Td>{personName(p.created_by)}</Table.Td>
                  <Table.Td className="small nowrap">{when(p.updated_at)}</Table.Td>
                  <Table.Td onClick={stop}>
                    <PlanRowActions
                      plan={p}
                      canCopy={admin || p.scope === 'default' || p.can_edit}
                      onEdit={() =>
                        void withBands(p, (plan) =>
                          setDialog({ kind: 'form', mode: { kind: 'edit', plan } }),
                        )
                      }
                      onCopy={() =>
                        void withBands(p, (plan) =>
                          setDialog({
                            kind: 'form',
                            mode: {
                              kind: 'create',
                              from: plan,
                              // An Operator copies the default into its own site plan.
                              siteId: admin ? plan.site_id : null,
                            },
                          }),
                        )
                      }
                      onActivate={() => open({ kind: 'activate', plan: p })}
                      onDelete={() => open({ kind: 'delete', plan: p })}
                      can={can}
                    />
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
      {dialog?.kind === 'form' && (
        <TariffPlanDialog
          scope={scope}
          mode={dialog.mode}
          onCancel={() => setDialog(null)}
          onDone={(plan, apply, text) => {
            if (apply) return setDialog({ kind: 'activate', plan });
            done(text);
          }}
        />
      )}
      {dialog?.kind === 'activate' && (
        <ActivatePlanDialog
          scope={scope}
          plan={dialog.plan}
          onCancel={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeletePlanDialog
          scope={scope}
          plan={dialog.plan}
          onCancel={() => setDialog(null)}
          onDone={done}
        />
      )}
      {!admin && rows.some((p) => p.scope === 'default') && (
        <Text size="xs" c="dimmed">
          Biểu giá chung do quản trị viên đặt, trạm chỉ xem. Bấm "Nhân bản" để lập giá riêng cho
          trạm từ biểu giá chung.
        </Text>
      )}
    </Stack>
  );
}

/**
 * Row actions in one "⋯" menu: Sửa · Đặt làm đang dùng / giá chung · Nhân bản · Xoá, each only
 * when allowed. No menu at all when nothing is allowed.
 */
function PlanRowActions({
  plan,
  can,
  canCopy,
  onEdit,
  onCopy,
  onActivate,
  onDelete,
}: {
  plan: TariffPlan;
  can: ReturnType<typeof planActions>;
  canCopy: boolean;
  onEdit: () => void;
  onCopy: () => void;
  onActivate: () => void;
  onDelete: () => void;
}) {
  if (!can.edit && !can.activate && !canCopy && !can.remove) return null;
  return (
    <Menu position="bottom-end" withinPortal shadow="md">
      <Menu.Target>
        <ActionIcon variant="subtle" color="slate" aria-label={`Thao tác cho ${plan.name}`}>
          <IconDots size={18} aria-hidden="true" />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {can.edit && (
          <Menu.Item leftSection={<IconPencil size={16} />} onClick={onEdit}>
            Sửa
          </Menu.Item>
        )}
        {can.activate && (
          <Menu.Item leftSection={<IconCalendarCheck size={16} />} onClick={onActivate}>
            {activateLabel(plan)}
          </Menu.Item>
        )}
        {canCopy && (
          <Menu.Item leftSection={<IconCopy size={16} />} onClick={onCopy}>
            Nhân bản
          </Menu.Item>
        )}
        {can.remove && (
          <>
            <Menu.Divider />
            <Menu.Item color="danger" leftSection={<IconTrash size={16} />} onClick={onDelete}>
              Xoá
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
