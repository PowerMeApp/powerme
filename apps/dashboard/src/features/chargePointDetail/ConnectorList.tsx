/**
 * T239 — the Súng tab of the charge point page: the gun cards with filters by connector type and
 * operational status (Ân 04/12). The OCPP status stays a separate badge on each card and is not a
 * filter here. Filters live in the URL (`gun_type`, `gun_op`, replace) so a link keeps them; the
 * gun letter and QR come from connector_no, so filtering never relabels a gun. The bar shows only
 * when the charge point has at least two guns.
 */
import { Button, Stack, Text } from '@mantine/core';
import type { ConnectorLive, ConnectorOperationalStatus } from '@powerme/shared';
import { useSearchParams } from 'react-router';
import { EmptyState } from '../../ui/DataTable';
import { ClearFiltersButton, FilterBar, SelectFilter } from '../../ui/FilterBar';
import { CONNECTOR_LABEL } from '../chargePoints/onboardSchema';
import { ConnectorCards } from './ConnectorCards';
import { OPERATIONAL } from './labels';

/** `''` = every type; `UNKNOWN_TYPE` = guns without a declared type. */
export const UNKNOWN_TYPE = 'unknown';
export type GunFilter = { type: string; op: '' | ConnectorOperationalStatus };

const operational = (c: ConnectorLive): ConnectorOperationalStatus =>
  c.operational_status ?? 'operative';

/** Pure filter of the Súng tab; an empty field keeps every gun. Order is kept. */
export function filterConnectors(connectors: ConnectorLive[], f: GunFilter): ConnectorLive[] {
  return connectors.filter(
    (c) =>
      (f.type === '' || (c.connector_type ?? UNKNOWN_TYPE) === f.type) &&
      (f.op === '' || operational(c) === f.op),
  );
}

const typeLabel = (t: string) =>
  t === UNKNOWN_TYPE
    ? 'Chưa rõ'
    : (CONNECTOR_LABEL[t as keyof typeof CONNECTOR_LABEL] ?? t.toUpperCase());

/** "Tất cả" then only the types present on this charge point (first-seen order). */
export function typeOptions(connectors: ConnectorLive[]): [string, string][] {
  const types = [...new Set(connectors.map((c) => c.connector_type ?? UNKNOWN_TYPE))];
  return [['', 'Tất cả'], ...types.map((t): [string, string] => [t, typeLabel(t)])];
}

const OP_OPTIONS: [GunFilter['op'], string][] = [
  ['', 'Tất cả'],
  ['operative', OPERATIONAL.operative[0]],
  ['suspended', OPERATIONAL.suspended[0]],
];

export function ConnectorList({
  connectors,
  now,
  onOpen,
}: {
  connectors: ConnectorLive[];
  now: number;
  onOpen: (connectorId: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const rawOp = params.get('gun_op') ?? '';
  const filter: GunFilter = {
    type: params.get('gun_type') ?? '',
    op: rawOp === 'operative' || rawOp === 'suspended' ? rawOp : '',
  };
  const set = (patch: Partial<Record<'gun_type' | 'gun_op', string>>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  const clear = () => set({ gun_type: '', gun_op: '' });

  if (connectors.length < 2)
    return <ConnectorCards connectors={connectors} now={now} onOpen={onOpen} />;

  const active = filter.type !== '' || filter.op !== '';
  const shown = filterConnectors(connectors, filter);
  const types = typeOptions(connectors);
  // A type in the URL that this charge point no longer has still shows as an option.
  if (filter.type && !types.some(([t]) => t === filter.type))
    types.push([filter.type, typeLabel(filter.type)]);

  return (
    <Stack gap="md">
      <FilterBar>
        <SelectFilter
          label="Loại đầu nối"
          value={filter.type}
          onChange={(v) => set({ gun_type: v })}
          options={types}
        />
        <SelectFilter
          label="Trạng thái vận hành"
          value={filter.op}
          onChange={(v) => set({ gun_op: v })}
          options={OP_OPTIONS}
        />
        <ClearFiltersButton active={active} onClear={clear} />
        <Text size="sm" c="dimmed" role="status" className="gun-filter-count">
          Hiển thị {shown.length} / {connectors.length} súng
        </Text>
      </FilterBar>
      {shown.length === 0 ? (
        <EmptyState>
          Không có súng khớp bộ lọc.{' '}
          <Button variant="subtle" size="compact-sm" onClick={clear}>
            Bỏ lọc
          </Button>
        </EmptyState>
      ) : (
        <ConnectorCards connectors={shown} now={now} onOpen={onOpen} />
      )}
    </Stack>
  );
}
