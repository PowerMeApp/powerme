/**
 * T210c "Biểu giá": the price history as one full-width table, like the other list pages (Phiên
 * sạc, Trạm sạc). Each row is one price created from a date — never edited, deleted or reused —
 * with the general fields only (#id, scope, state, dates, number of bands, price range, creator,
 * created at); the #id link (or a click on the row) opens its page with the bands. Scope, state and
 * date filters live in the URL and run on the server, with server paging, newest first. Shared by
 * the Admin (company default + every site) and an Operator account (its site, and the default
 * read-only). "Tạo biểu giá" creates a new price from a date. T257: bands from Pricing Lab open that
 * form filled in, only when they were simulated on the site being worked on (checked once, here).
 */
import { Button, Loader, Stack, Table, Text } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { TariffPlanState } from '@powerme/shared';
import { useListAdminSitesQuery, useTariffPlansQuery } from '../../core/api/api';
import { when } from '../../core/format/time';
import { DataTable, EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, DateRangeFilter, FilterBar, SelectFilter } from '../../ui/FilterBar';
import type { Note } from '../../ui/Notice';
import { Notice } from '../../ui/Notice';
import { Pager, pageCount } from '../../ui/Pager';
import { StatusBadge } from '../../ui/StatusBadge';
import {
  dayLabel,
  effectiveText,
  personName,
  PLAN_STATE,
  planCode,
  planScope,
  planTitle,
  priceRange,
  pricingError,
} from './format';
import type { LabPrices } from './labHandoff';
import { TariffPlanDialog, type TariffPrefill } from './TariffPlanDialog';
import type { PricingScope } from './usePricingScope';

export const PLAN_PAGE_SIZE = 20;

const STATE_OPTIONS: readonly (readonly ['' | TariffPlanState, string])[] = [
  ['', 'Tất cả'],
  ['in_use', PLAN_STATE.in_use[0]],
  ['upcoming', PLAN_STATE.upcoming[0]],
  ['ended', PLAN_STATE.ended[0]],
  ['replaced', PLAN_STATE.replaced[0]],
];
const isState = (v: string | null): v is TariffPlanState =>
  v === 'in_use' || v === 'upcoming' || v === 'ended' || v === 'replaced';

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
  labPrices = null,
}: {
  scope: PricingScope;
  onNote: (n: Note) => void;
  /** Bands from the Operator's Pricing Lab, read once when the page opened. */
  labPrices?: LabPrices | null;
}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const admin = scope.role === 'admin';
  const sites = useListAdminSitesQuery(
    { operator_id: scope.operatorId, page_size: 500 },
    { skip: !admin },
  );
  const rawState = params.get('state');
  const state = isState(rawState) ? rawState : '';
  const from = params.get('from');
  const to = params.get('to');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const scoped = scopeQuery(scope, params.get('scope'));
  const filtered = !!(state || from || to) || scoped.value !== (admin ? 'default' : 'all');
  const { data, error, isLoading, isFetching } = useTariffPlansQuery({
    ...(scope.operatorId ? { operatorId: scope.operatorId } : {}),
    ...scoped.query,
    state,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    page,
    page_size: PLAN_PAGE_SIZE,
  });
  const [prefill, setPrefill] = useState<TariffPrefill | null>(() =>
    labPrices && scope.ownSite && labPrices.siteId === scope.ownSite.id
      ? { site: scope.ownSite, periods: labPrices.periods }
      : null,
  );
  const [otherSite, setOtherSite] = useState(!!labPrices && !prefill);
  const [creating, setCreating] = useState(!!prefill);
  const close = () => {
    setCreating(false);
    setPrefill(null);
  };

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
  const stop = (e: MouseEvent) => e.stopPropagation();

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
      {otherSite && (
        <Notice tone="warn" onClose={() => setOtherSite(false)}>
          Bộ giá này được mô phỏng cho trạm khác, nên chưa mở form tạo biểu giá. Hãy mô phỏng lại
          cho trạm đang làm việc.
        </Notice>
      )}
      <FilterBar>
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
          onClear={() => set({ scope: null, state: null, from: null, to: null })}
        />
        <Button
          type="button"
          ml="auto"
          leftSection={<IconPlus size={16} aria-hidden="true" />}
          onClick={() => {
            onNote(null);
            setOtherSite(false);
            setCreating(true);
          }}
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
          minWidth={1040}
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
              <Table.Th scope="col">Mã</Table.Th>
              <Table.Th scope="col">Phạm vi</Table.Th>
              <Table.Th scope="col">Trạng thái</Table.Th>
              <Table.Th scope="col">Hiệu lực</Table.Th>
              <Table.Th scope="col">Khung giờ</Table.Th>
              <Table.Th scope="col">Giá</Table.Th>
              <Table.Th scope="col">Người tạo</Table.Th>
              <Table.Th scope="col">Tạo lúc</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((p) => {
              const [label, tone] = PLAN_STATE[p.state];
              const href = `${scope.base}/tariffs/${p.id}`;
              return (
                <Table.Tr
                  key={p.id}
                  aria-label={planTitle(p)}
                  className="row-link"
                  data-tone={p.state === 'ended' || p.state === 'replaced' ? 'muted' : undefined}
                  onClick={() => navigate(href)}
                >
                  <Table.Td className="nowrap">
                    <Link className="cell-title" to={href} onClick={stop}>
                      {planCode(p)}
                    </Link>
                  </Table.Td>
                  <Table.Td>{planScope(p)}</Table.Td>
                  <Table.Td>
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                  </Table.Td>
                  <Table.Td className="nowrap">
                    {p.state === 'replaced'
                      ? `từ ${dayLabel(p.effective_from)} (không áp dụng)`
                      : effectiveText(p)}
                  </Table.Td>
                  <Table.Td>{p.band_count}</Table.Td>
                  <Table.Td className="nowrap">{priceRange(p)}</Table.Td>
                  <Table.Td>{personName(p.created_by)}</Table.Td>
                  <Table.Td className="small nowrap">{when(p.created_at)}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </DataTable>
      )}
      {creating && (
        <TariffPlanDialog
          scope={scope}
          siteId={createSite}
          prefill={prefill}
          onCancel={close}
          onDone={(_plan, text) => {
            close();
            onNote({ tone: 'ok', text });
          }}
        />
      )}
      {!admin && rows.some((p) => p.scope === 'default') && (
        <Text size="xs" c="dimmed">
          Biểu giá chung do quản trị viên đặt, trạm chỉ xem. Trạm không có giá riêng thì dùng giá
          chung.
        </Text>
      )}
    </Stack>
  );
}
