/**
 * "Phiên sạc" table (T223): every session the signed-in user may see — the Operator's own site, or
 * the whole platform for the Admin — newest first, paged by the server. Filters: Trạng thái, Hình
 * thức thanh toán, Trụ, Súng, Từ ngày – Đến ngày and a search (Operator: session, transaction or
 * charge point code; Admin also by driver) and, Admin only, Trạm, with "Xóa lọc".
 *
 * Filters live in the URL query (`status`, `payment_mode`, `site_id`, `charge_point_id`,
 * `connector_id`, `driver_id`, `from`, `to` as YYYY-MM-DD days, `q`, `page`), so a link from a
 * station / charge point / connector page opens the list already filtered and the back button
 * returns to the same page. `fixed` pins filters when the list is embedded in such a page: they are
 * always sent, their selects are hidden and "Xóa lọc" keeps them.
 *
 * Operator (T223, replaces screen 23's separate queues): one table. Rows waiting for a decision
 * (`needs_action` from the CSMS, same rules as the old queues) are labelled and carry their actions —
 * Gán tài xế / Đóng, Chốt đối soát — and a charging row has Dừng sạc. "Cần xử lý" (`needs_action=1`)
 * keeps only the rows to decide; the list refreshes every 10 s.
 */
import { gunLabel } from '../chargePoints/connectorPolicy';
import { Button, Group, Loader, Table, VisuallyHidden } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { SessionListQuery, SessionRow } from '@powerme/shared';
import {
  errorMessage,
  SESSION_LIST_PAGE_SIZE,
  useOperatorSummaryQuery,
  useSessionListQuery,
  type SessionScope,
} from '../../core/api/api';
import { dayRange, when, type DayRange } from '../../core/format/time';
import { MAX_SEARCH, useDebounced } from '../../core/search/search';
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
import { StatusBadge } from '../../ui/StatusBadge';
import {
  ChargePointFilter,
  OperatorSiteFilter,
  SiteFilter,
  useChargePointById,
} from '../filters/RemoteFilters';
import { DecisionDialog, type Decision } from './DecisionDialog';
import {
  kwh,
  NOT_ASSIGNABLE,
  PAYMENT,
  PAYMENT_FILTER,
  SESSION_POLL_MS,
  SESSION_STATUS,
  vnd,
} from './format';
import { decisionSubject, StopDialog } from './SessionActions';
import { SortTh, useSort } from '../../ui/sort';

/** Columns the API can sort by. */
const SORT_COLUMNS = ['serial_number', 'started_at', 'energy_wh', 'status', 'debit_vnd'];

export interface SessionListFixed {
  site_id?: string;
  charge_point_id?: string;
  connector_id?: string;
  /** RFID card page: only the sessions started with this card. */
  rfid_card_id?: string;
}

/** URL keys the list owns (cleared by "Xóa lọc", except the fixed ones). */
const KEYS = [
  'q',
  'status',
  'payment_mode',
  'site_id',
  'charge_point_id',
  'connector_id',
  'driver_id',
  'needs_action',
  'from',
  'to',
  'page',
] as const;
type Key = (typeof KEYS)[number];

const dash = <span className="muted">—</span>;

/** A URL day: YYYY-MM-DD (an ISO instant is cut to its date). */
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** Base path of the session pages of this area. */
export const sessionsPath = (scope: SessionScope) => `/${scope}/sessions`;

const cpName = (c: { serial_number: string; display_code?: string | null }) =>
  c.display_code ?? c.serial_number;

/** What the Operator can do from a row (never the Admin). */
type RowAction = { kind: 'decide'; decision: Decision } | { kind: 'stop'; s: SessionRow };

function Row({
  s,
  scope,
  onAction,
}: {
  s: SessionRow;
  scope: SessionScope;
  onAction?: ((a: RowAction) => void) | undefined;
}) {
  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, 'muted'];
  const admin = scope === 'admin';
  const to = `${sessionsPath(scope)}/${s.id}`;
  const needs = s.needs_action ?? [];
  const assign = needs.includes('assign');
  const resolve = needs.includes('resolve');
  const blocked = s.not_assignable_reason ? NOT_ASSIGNABLE[s.not_assignable_reason] : undefined;
  const problem =
    needs.length > 0 ||
    s.status === 'review' ||
    s.status === 'orphaned' ||
    s.status === 'failed' ||
    !!s.has_conflict;
  const decide = (kind: Decision['kind']) =>
    onAction?.({ kind: 'decide', decision: { kind, s: decisionSubject(s) } });
  return (
    <Table.Tr aria-label={`Phiên ${s.id}`} data-tone={problem ? 'major' : undefined}>
      <Table.Td className="nowrap">
        <Link className="cell-title" to={to}>
          #{s.id}
        </Link>
        <div className="muted small">Mã GD {s.transaction_no}</div>
      </Table.Td>
      <Table.Td>
        {s.site_name &&
          (s.site_id ? (
            <Link to={`/${scope}/${admin ? 'sites' : 'stations'}/${s.site_id}`}>{s.site_name}</Link>
          ) : (
            s.site_name
          ))}
        <div className={s.site_name ? 'muted small' : undefined}>
          <Link to={`/${scope}/charge-points/${s.charge_point_id}`}>{cpName(s)}</Link> · Súng{' '}
          {gunLabel(s.connector_no)}
        </div>
      </Table.Td>
      <Table.Td>
        {s.driver && admin ? (
          <Link to={`/admin/customers/${s.driver.id}`}>
            {s.driver.email ?? s.driver.full_name ?? `#${s.driver.id}`}
          </Link>
        ) : (
          (s.driver?.email ?? s.driver?.full_name ?? (s.id_tag ? s.id_tag : dash))
        )}
        {s.driver && s.id_tag && <div className="muted small">{s.id_tag}</div>}
      </Table.Td>
      <Table.Td className="nowrap">
        {when(s.started_at)}
        {s.ended_at && <div className="muted small">đến {when(s.ended_at)}</div>}
      </Table.Td>
      <Table.Td className="nowrap">{kwh(s.energy_wh)}</Table.Td>
      <Table.Td>{PAYMENT[s.payment_mode] ?? s.payment_mode}</Table.Td>
      <Table.Td>
        <StatusBadge tone={tone} size="sm">
          {label}
        </StatusBadge>
        {assign && (
          <div>
            <StatusBadge tone="major" size="sm">
              Chưa gắn tài xế
            </StatusBadge>
          </div>
        )}
        {s.has_conflict && (
          <div>
            <StatusBadge tone="major" size="sm">
              Xung đột số đo
            </StatusBadge>
          </div>
        )}
        {s.delivered_offline && (
          <div>
            <StatusBadge tone="muted" size="sm">
              Gửi bù offline
            </StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td className="nowrap">
        {s.debit_vnd === null || s.debit_vnd === undefined ? dash : vnd(s.debit_vnd)}
        {!!s.corrected_vnd && <div className="muted small">đã hoàn {vnd(s.corrected_vnd)}</div>}
      </Table.Td>
      {onAction && (
        <Table.Td>
          <Group gap={6} wrap="nowrap">
            {assign && (
              <>
                <Button
                  type="button"
                  size="compact-sm"
                  disabled={!!blocked}
                  title={blocked}
                  onClick={() => decide('assign')}
                >
                  Gán tài xế
                </Button>
                <Button
                  type="button"
                  size="compact-sm"
                  variant="default"
                  onClick={() => decide('close')}
                >
                  Đóng
                </Button>
              </>
            )}
            {resolve && (
              <Button type="button" size="compact-sm" onClick={() => decide('resolve')}>
                Chốt đối soát
              </Button>
            )}
            {(s.status === 'active' || s.status === 'paused') && (
              <Button
                type="button"
                size="compact-sm"
                color="danger"
                variant="light"
                onClick={() => onAction({ kind: 'stop', s })}
              >
                Dừng sạc
              </Button>
            )}
          </Group>
        </Table.Td>
      )}
    </Table.Tr>
  );
}

export function SessionList({
  scope,
  fixed = {},
  guns,
}: {
  scope: SessionScope;
  fixed?: SessionListFixed;
  /**
   * T226: the guns of the pinned charge point (from its page), for the "Súng" select. Without it
   * the chosen charge point is read for its guns.
   */
  guns?: readonly { connector_id: string; connector_no: number }[];
}) {
  const admin = scope === 'admin';
  const [params, setParams] = useSearchParams();
  const sort = useSort(SORT_COLUMNS);
  const get = (k: Key) => params.get(k) ?? '';
  const status = get('status');
  const payment = get('payment_mode');
  const site = fixed.site_id ?? get('site_id');
  const cp = fixed.charge_point_id ?? get('charge_point_id');
  const connector = fixed.connector_id ?? get('connector_id');
  const driver = admin ? get('driver_id') : '';
  const needsAction = !admin && get('needs_action') === '1';
  const [action, setAction] = useState<RowAction | null>(null);
  const [note, setNote] = useState<Note>(null);
  const done = (text: string) => {
    setAction(null);
    setNote({ tone: 'ok', text });
  };
  const range: DayRange = [day(params.get('from')), day(params.get('to'))];
  const page = Math.max(1, Math.floor(Number(get('page'))) || 1);
  const [search, setSearch] = useState(get('q'));
  const q = useDebounced(search).trim();

  const showSite = !fixed.site_id && !fixed.charge_point_id && !fixed.connector_id;
  const showCp = !fixed.charge_point_id && !fixed.connector_id;
  const showConnector = !fixed.connector_id;

  /** Writes filters to the URL; any filter change goes back to page 1. */
  const update = (changes: Partial<Record<Key, string | null>>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );

  const query: SessionListQuery = {
    ...(status ? { status: status as SessionListQuery['status'] } : {}),
    ...(payment ? { payment_mode: payment as SessionListQuery['payment_mode'] } : {}),
    // T246: an Operator narrows to one assigned station the same way (no current station).
    ...(site ? { site_id: site } : {}),
    ...(cp ? { charge_point_id: cp } : {}),
    ...(connector ? { connector_id: connector } : {}),
    ...(driver ? { driver_id: driver } : {}),
    ...(fixed.rfid_card_id ? { rfid_card_id: fixed.rfid_card_id } : {}),
    ...(q ? { q } : {}),
    ...(needsAction ? { needs_action: true } : {}),
    ...dayRange(range),
    page,
    page_size: SESSION_LIST_PAGE_SIZE,
  };
  const { data, error, isLoading, isFetching } = useSessionListQuery(
    { scope, ...query, ...(sort.value ? { sort: sort.value } : {}) },
    // Operator: new sessions to decide appear without a reload (screen 23 polled too).
    admin ? {} : { pollingInterval: SESSION_POLL_MS, skipPollingIfUnfocused: true },
  );
  // Count on the "Cần xử lý" option, same summary as the menu badge.
  const { data: summary } = useOperatorSummaryQuery(undefined, {
    skip: admin,
    pollingInterval: SESSION_POLL_MS,
    skipPollingIfUnfocused: true,
  });
  const pending = summary ? summary.unattributed_sessions + summary.sessions_to_review : undefined;

  // Trạm and Trụ search on the server (RemoteFilters). Guns belong to one charge point, so the Súng
  // select offers those of the chosen one.
  const chosen = useChargePointById(scope, showConnector && !guns ? cp : '');
  const connectorOptions: [string, string][] = [
    ['', cp ? 'Tất cả' : 'Chọn trụ trước'],
    ...(guns ?? chosen?.connectors ?? []).map(
      (g) => [g.connector_id, `Súng ${gunLabel(g.connector_no)}`] as [string, string],
    ),
  ];
  if (connector && !connectorOptions.some(([v]) => v === connector))
    connectorOptions.push([connector, `Súng #${connector}`]);

  const filtered = !!(
    needsAction ||
    status ||
    payment ||
    (showSite && site) ||
    (showCp && cp) ||
    (showConnector && connector) ||
    driver ||
    range[0] ||
    range[1] ||
    q
  );

  const total = data?.total ?? 0;
  const pages = pageCount(total, SESSION_LIST_PAGE_SIZE);
  // Past the last page (rows left meanwhile): go to the last one.
  const pastEnd = !!data && !isFetching && page > pages;
  useEffect(() => {
    if (pastEnd)
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (pages > 1) next.set('page', String(pages));
          else next.delete('page');
          return next;
        },
        { replace: true },
      );
  }, [pastEnd, pages, setParams]);
  const first = (page - 1) * SESSION_LIST_PAGE_SIZE + 1;

  return (
    <>
      <FilterBar>
        <SearchInput
          label="Tìm phiên"
          value={search}
          placeholder={
            admin
              ? 'Mã phiên, idTag, hoặc email / SĐT / biển số / UID đầy đủ, hoặc một phần họ tên'
              : 'Mã phiên, mã giao dịch hoặc mã trụ'
          }
          maxLength={admin ? 254 : MAX_SEARCH}
          onChange={(v) => {
            setSearch(v);
            update({ q: v.trim() || null });
          }}
        />
        {!admin && (
          <SelectFilter
            label="Cần xử lý"
            value={needsAction ? '1' : ''}
            options={[
              ['', 'Tất cả phiên'],
              ['1', pending === undefined ? 'Cần xử lý' : `Cần xử lý (${pending})`],
            ]}
            onChange={(v) => update({ needs_action: v })}
          />
        )}
        <SelectFilter
          label="Trạng thái"
          value={status}
          options={[
            ['', 'Tất cả'],
            ...Object.entries(SESSION_STATUS).map(([k, [l]]) => [k, l] as const),
          ]}
          onChange={(v) => update({ status: v })}
        />
        <SelectFilter
          label="Hình thức thanh toán"
          value={payment}
          options={[['', 'Tất cả'], ...PAYMENT_FILTER]}
          onChange={(v) => update({ payment_mode: v })}
        />
        {showSite &&
          (admin ? (
            <SiteFilter
              value={site}
              onChange={(v) => update({ site_id: v, charge_point_id: null, connector_id: null })}
            />
          ) : (
            <OperatorSiteFilter
              value={site}
              onChange={(v) => update({ site_id: v, charge_point_id: null, connector_id: null })}
            />
          ))}
        {showCp && (
          <ChargePointFilter
            scope={scope}
            {...(site ? { siteId: site } : {})}
            value={cp}
            onChange={(v) => update({ charge_point_id: v, connector_id: null })}
          />
        )}
        {showConnector && (
          <SelectFilter
            label="Súng"
            value={connector}
            options={connectorOptions}
            onChange={(v) => update({ connector_id: v })}
          />
        )}
        <DateRangeFilter
          label="Từ ngày – đến ngày"
          value={range}
          onChange={([from, to]) => update({ from, to })}
        />
        <ClearFiltersButton
          active={filtered}
          onClear={() => {
            setSearch('');
            const cleared: Partial<Record<Key, null>> = {};
            for (const k of KEYS) cleared[k] = null;
            if (fixed.site_id) delete cleared.site_id;
            if (fixed.charge_point_id) delete cleared.charge_point_id;
            if (fixed.connector_id) delete cleared.connector_id;
            update(cleared);
          }}
        />
      </FilterBar>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {isLoading ? (
        <Loader size="sm" aria-label="Đang tải…" />
      ) : error && !data ? (
        <Notice tone="error">{errorMessage(error)}</Notice>
      ) : !data || data.items.length === 0 ? (
        <EmptyState>
          {needsAction && !status && !payment
            ? 'Không có phiên nào cần xử lý.'
            : filtered
              ? 'Không có phiên nào khớp bộ lọc.'
              : 'Chưa có phiên sạc nào.'}
        </EmptyState>
      ) : (
        <DataTable
          label="Danh sách phiên sạc"
          minWidth={1240}
          footer={
            <Pager
              first={first}
              last={first + data.items.length - 1}
              total={total}
              page={page}
              pages={pages}
              onPage={(p) => update({ page: p > 1 ? String(p) : null })}
            />
          }
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Phiên</Table.Th>
              <SortTh by={sort} column="serial_number">
                Trạm / trụ · súng
              </SortTh>
              <Table.Th scope="col">Tài xế / thẻ</Table.Th>
              <SortTh by={sort} column="started_at" first="desc">
                Thời gian
              </SortTh>
              <SortTh by={sort} column="energy_wh" first="desc">
                Điện năng
              </SortTh>
              <Table.Th scope="col">Thanh toán</Table.Th>
              <SortTh by={sort} column="status">
                Trạng thái
              </SortTh>
              <SortTh by={sort} column="debit_vnd" first="desc">
                Đã trừ
              </SortTh>
              {!admin && (
                <Table.Th scope="col">
                  <VisuallyHidden>Thao tác</VisuallyHidden>
                </Table.Th>
              )}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((s) => (
              <Row
                key={s.id}
                s={s}
                scope={scope}
                onAction={
                  admin
                    ? undefined
                    : (a) => {
                        setNote(null);
                        setAction(a);
                      }
                }
              />
            ))}
          </Table.Tbody>
        </DataTable>
      )}
      {action?.kind === 'decide' && (
        <DecisionDialog
          key={action.decision.s.session_id + action.decision.kind}
          decision={action.decision}
          onCancel={() => setAction(null)}
          onDone={done}
        />
      )}
      {action?.kind === 'stop' && (
        <StopDialog s={action.s} onCancel={() => setAction(null)} onDone={done} />
      )}
    </>
  );
}
