// Keep in sync with apps/csms/src/stations/connector-policy.ts; shared exports types only.
export const MAX_CONNECTORS_PER_CP = 8;

/** Display labels never replace the physical connector number in API requests. */
export const gunLabel = (connectorNo: number): string =>
  Number.isInteger(connectorNo) && connectorNo >= 1 && connectorNo <= MAX_CONNECTORS_PER_CP
    ? String.fromCharCode(64 + connectorNo)
    : String(connectorNo);
