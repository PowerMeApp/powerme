// Shared SQL predicates. Browsing can include offline or suspended connectors; charging also checks OCPP state.
export const activeSite = "st.status = 'active'";
export const inServiceChargePoint = "cp.lifecycle = 'in_service'";
export const visibleChargePoint = `${activeSite} AND ${inServiceChargePoint}`;
export const operativeConnector = "c.operational_status = 'operative'";
export const availableConnector = `${visibleChargePoint} AND ${operativeConnector}`;

export function recoveryHoldsConnector(restoreCommandId?: string) {
  return `EXISTS (
  SELECT 1 FROM driver_charge_intents i
  JOIN driver_start_recoveries r ON r.intent_id=i.id
  LEFT JOIN remote_commands restore ON restore.id=r.restore_command_id
  WHERE i.connector_id=c.id ${restoreCommandId ? `AND restore.id IS DISTINCT FROM ${restoreCommandId}` : ''}
    AND (restore.id IS NULL OR restore.status<>'accepted'
    OR restore.error='scheduled')
)`;
}

export function freshConnectorStatus(staleMs: string) {
  return `cp.last_message_at BETWEEN now()-(${staleMs}::bigint*interval '1 millisecond') AND now()
    AND c.status_changed_at <= now()
    AND (cp.online_changed_at IS NULL OR c.status_changed_at >= cp.online_changed_at)`;
}

export function matchingVehicleConnector(modelId: string) {
  return `vmct.vehicle_model_id = ${modelId} AND vmct.connector_type = c.connector_type
    AND vmct.current = CASE WHEN c.connector_type = 'type2' THEN 'ac' ELSE 'dc' END`;
}

// The rated power is the fallback for older connectors that have no per-connector rating.
export const connectorPowerKw = 'coalesce(c.max_power_kw, cp.rated_power_kw)';
export const effectivePowerKw = `CASE WHEN ${connectorPowerKw} > 0
  THEN least(${connectorPowerKw}, vmct.max_kw) END`;
