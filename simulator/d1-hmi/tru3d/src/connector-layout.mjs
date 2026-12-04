// Reuse the two existing sides; additional gun pairs have separate docks and car lanes.
export function connectorSlots(ids) {
  const rows = Math.ceil(ids.length / 2);
  return ids.map((id, slot) => ({
    id,
    label: String.fromCharCode(64 + id),
    side: slot % 2 === 0 ? -1 : 1,
    multi: rows > 1,
    dockY: (Math.floor(slot / 2) - (rows - 1) / 2) * 0.42,
    carZ: (Math.floor(slot / 2) - (rows - 1) / 2) * 2.3,
  }));
}
