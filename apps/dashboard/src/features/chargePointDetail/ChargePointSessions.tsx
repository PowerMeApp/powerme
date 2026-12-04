/**
 * "Phiên sạc" tab of the charge point page and of the connector drawer: the T223 session table
 * pinned to this charge point (and connector). Its own filters (status, payment, dates) still work;
 * the Operator gets the same labels and row actions as on "Phiên sạc".
 */
import type { DetailScope } from '../../core/api/api';
import { SessionList } from '../sessions/SessionList';

export function ChargePointSessions({
  scope,
  chargePointId,
  connectorId,
}: {
  scope: DetailScope;
  chargePointId: string;
  connectorId?: string;
}) {
  return (
    <SessionList
      scope={scope}
      fixed={{
        charge_point_id: chargePointId,
        ...(connectorId ? { connector_id: connectorId } : {}),
      }}
    />
  );
}
