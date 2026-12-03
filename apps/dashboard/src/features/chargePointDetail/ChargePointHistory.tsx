/**
 * T226 — history tabs of the charge point page (T225): "Lịch sử trạng thái" (STM-3 lifecycle
 * events, who and why) and "Kết nối" (OCPP connections, one row when the charge point connected
 * and one when it dropped). Both use the shared HistoryTable (day range + state filters).
 */
import {
  errorMessage,
  useChargePointConnectionsQuery,
  useChargePointLifecycleEventsQuery,
  type DetailScope,
} from '../../core/api/api';
import { HistoryTable, type HistoryRow } from '../../ui/HistoryTable';
import { CONNECTION_STATES, LIFECYCLE_EVENT, LIFECYCLE_STATES } from './labels';

export function LifecycleHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const { data, error, isLoading } = useChargePointLifecycleEventsQuery({ scope, id });
  const rows: HistoryRow[] | undefined = data?.items.map((e) => ({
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
      loading={isLoading}
      error={error && !data ? errorMessage(error) : undefined}
    />
  );
}

export function ConnectionHistory({ scope, id }: { scope: DetailScope; id: string }) {
  const { data, error, isLoading } = useChargePointConnectionsQuery({ scope, id });
  const rows: HistoryRow[] | undefined = data?.items.flatMap((c) => [
    {
      id: `${c.epoch}-up`,
      at: c.connected_at,
      from: 'disconnected',
      to: 'connected',
      actor: 'Trụ',
      reason: [`Lần nối #${c.epoch}`, c.remote_address].filter(Boolean).join(' · '),
    },
    ...(c.disconnected_at
      ? [
          {
            id: `${c.epoch}-down`,
            at: c.disconnected_at,
            from: 'connected',
            to: 'disconnected',
            actor: 'Trụ',
            reason: c.close_reason ?? null,
          },
        ]
      : []),
  ]);
  return (
    <HistoryTable
      label="Lịch sử kết nối"
      rows={rows}
      labels={CONNECTION_STATES}
      loading={isLoading}
      error={error && !data ? errorMessage(error) : undefined}
      actorLabel="Nguồn"
    />
  );
}
