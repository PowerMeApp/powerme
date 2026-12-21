/**
 * T226 — history tabs of the charge point page (T225): "Lịch sử trạng thái" (STM-3 lifecycle
 * events, who and why) and "Kết nối" (OCPP connections, one row each: when it opened and how it
 * ended). Both use the shared HistoryTable; the CSMS filters and pages.
 */
import {
  useChargePointConnectionsQuery,
  useChargePointLifecycleEventsQuery,
  type DetailScope,
} from '../../core/api/api';
import { dayRange, when, type DayRange } from '../../core/format/time';
import { HistoryTable, type HistoryRow } from '../../ui/HistoryTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { CONNECTION_STATES, LIFECYCLE_EVENT, LIFECYCLE_STATES } from './labels';
import { useServerHistory } from './useServerHistory';

const toQuery = (state: string, range: DayRange) => ({
  ...(state ? { state } : {}),
  ...dayRange(range),
});

export function LifecycleHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const h = useServerHistory(useChargePointLifecycleEventsQuery, scope, id, toQuery, 'sự kiện');
  const rows: HistoryRow[] | undefined = h.data?.items.map((e) => ({
    id: e.id,
    at: e.at,
    from: e.from,
    to: e.to,
    actor: e.actor_name ?? (e.actor_user_id ? `Người dùng #${e.actor_user_id}` : 'Hệ thống'),
    reason: [LIFECYCLE_EVENT[e.event] ?? e.event, e.reason].filter(Boolean).join(' · '),
  }));
  return (
    <HistoryTable
      label="Lịch sử trạng thái trụ"
      rows={rows}
      labels={LIFECYCLE_STATES}
      loading={h.loading}
      error={h.failed}
      server={h}
    />
  );
}

export function ConnectionHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const h = useServerHistory(useChargePointConnectionsQuery, scope, id, toQuery, 'lần kết nối');
  const rows: HistoryRow[] | undefined = h.data?.items.map((c) => ({
    id: String(c.epoch),
    at: c.opened_at,
    from: null,
    to: c.closed_at ? 'closed' : 'open',
    change: c.closed_at ? (
      <>Ngắt lúc {when(c.closed_at)}</>
    ) : (
      <StatusBadge tone="ok" size="sm">
        Đang kết nối
      </StatusBadge>
    ),
    actor: c.remote_address ?? null,
    reason: [`Lần nối #${c.epoch}`, c.close_reason].filter(Boolean).join(' · '),
  }));
  return (
    <HistoryTable
      label="Lịch sử kết nối"
      rows={rows}
      labels={CONNECTION_STATES}
      loading={h.loading}
      error={h.failed}
      actorLabel="Địa chỉ"
      server={h}
    />
  );
}
