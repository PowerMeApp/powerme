/**
 * T226 — one card per gun of the charge point (raw OCPP status D21, Offline overriding it D20,
 * stale hint, operational status T227). The grid wraps (1 → 2 → 3 → 4 columns) so a charge point
 * with 3–8 guns stays readable. A card is a button that opens the connector drawer.
 */
import { Card, Group, SimpleGrid, Text } from '@mantine/core';
import { IconBolt } from '@tabler/icons-react';
import type { ConnectorLive } from '@powerme/shared';
import { EmptyState } from '../../ui/DataTable';
import { StatusBadge } from '../../ui/StatusBadge';
import { ago, connectorTone, statusLabel } from '../chargePoints/format';
import { gunName, OPERATIONAL } from './labels';

export function ConnectorCards({
  connectors,
  now,
  onOpen,
}: {
  connectors: ConnectorLive[];
  now: number;
  onOpen: (connectorId: string) => void;
}) {
  if (connectors.length === 0) return <EmptyState>Trụ chưa khai báo súng nào.</EmptyState>;
  return (
    <SimpleGrid cols={{ base: 1, xs: 2, md: 3, xl: 4 }} spacing="md" className="connector-cards">
      {connectors.map((c) => {
        const tone = connectorTone(c);
        const suspended = c.operational_status === 'suspended';
        return (
          <Card
            key={c.connector_id}
            component="button"
            type="button"
            className="tile connector-card"
            aria-label={`${gunName(c)} (số ${c.connector_no}): xem chi tiết`}
            data-tone={tone === 'critical' ? 'critical' : tone === 'major' ? 'major' : undefined}
            onClick={() => onOpen(c.connector_id)}
            style={{ textAlign: 'left', cursor: 'pointer' }}
          >
            <Group gap="xs" className="tile-head">
              <IconBolt size={18} aria-hidden="true" />
              <Text component="span" fw={600} className="tile-title">
                {gunName(c)}
              </Text>
              <Text component="span" size="sm" c="dimmed">
                · số {c.connector_no}
              </Text>
            </Group>
            <span>
              <StatusBadge tone={tone} size="lg" title={c.status}>
                {c.status_quality === 'offline' ? 'Mất kết nối' : statusLabel(c.status)}
                {c.status === 'Faulted' && c.error_code ? ` · ${c.error_code}` : ''}
              </StatusBadge>
              {suspended && (
                <>
                  {' '}
                  <StatusBadge tone={OPERATIONAL.suspended[1]}>
                    {OPERATIONAL.suspended[0]}
                  </StatusBadge>
                </>
              )}
              {c.status_quality === 'stale' && <span className="muted small"> · có thể đã cũ</span>}
            </span>
            <Text component="span" size="sm" c="dimmed" display="block">
              {[c.connector_type?.toUpperCase(), c.max_power_kw ? `${c.max_power_kw} kW` : null]
                .filter(Boolean)
                .join(' · ') || '—'}
            </Text>
            <Text component="span" size="sm" c="dimmed" display="block">
              {c.active_session_id
                ? `Đang có phiên ${c.active_session_id}`
                : 'Không có phiên đang chạy'}
              {c.status_updated_at ? ` · trạng thái từ ${ago(c.status_updated_at, now)}` : ''}
            </Text>
          </Card>
        );
      })}
    </SimpleGrid>
  );
}
