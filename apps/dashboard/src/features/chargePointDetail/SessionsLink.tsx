/**
 * "Phiên sạc" tab of the charge point page and of the connector drawer: a link to the session list
 * of the same area, filtered by charge point or connector (the list reads `charge_point_id` /
 * `connector_id` from the URL).
 */
import { Anchor, Text } from '@mantine/core';
import { IconListDetails } from '@tabler/icons-react';
import { Link } from 'react-router';
import type { DetailScope } from '../../core/api/api';

// T223: thay bằng <SessionList fixed=…/> khi gộp nhánh danh sách phiên.
export function SessionsLink({
  scope,
  chargePointId,
  connectorId,
}: {
  scope: DetailScope;
  chargePointId?: string;
  connectorId?: string;
}) {
  const q = new URLSearchParams();
  if (chargePointId) q.set('charge_point_id', chargePointId);
  if (connectorId) q.set('connector_id', connectorId);
  return (
    <>
      <Text size="sm" c="dimmed">
        {connectorId
          ? 'Các phiên sạc của súng này, lọc theo thời gian và trạng thái ở trang Phiên sạc.'
          : 'Các phiên sạc của trụ này, lọc theo thời gian và trạng thái ở trang Phiên sạc.'}
      </Text>
      <Anchor component={Link} to={`/${scope}/sessions?${q}`}>
        <IconListDetails size={16} aria-hidden="true" />{' '}
        {connectorId ? 'Xem phiên sạc của súng' : 'Xem phiên sạc của trụ'}
      </Anchor>
    </>
  );
}
