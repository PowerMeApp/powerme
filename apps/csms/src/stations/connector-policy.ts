/** T235: API policy; physical connector identity is still checked against the database. */
export const MAX_CONNECTORS_PER_CP = 8;

export function isConnectorNo(value: unknown, allowChargePoint = false): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= (allowChargePoint ? 0 : 1) &&
    value <= MAX_CONNECTORS_PER_CP
  );
}
