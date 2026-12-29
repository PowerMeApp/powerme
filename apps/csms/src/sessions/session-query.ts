import { paymentModeEnum, sessionStatusEnum } from '../db/schema/enums.js';
import { AuthError } from '../users/auth.js';

export const SESSION_STATUSES: readonly string[] = sessionStatusEnum.enumValues;
export const FILTER_KEYS = [
  'status',
  'payment_mode',
  'site_id',
  'charge_point_id',
  'connector_id',
  'driver_id',
  'vehicle_id',
  'rfid_card_id',
  'from',
  'to',
];

export function sessionFilters(q: URLSearchParams, allowed: string[]) {
  const filters: Record<string, string> = {};
  for (const key of q.keys()) {
    if (!allowed.includes(key) || q.getAll(key).length !== 1)
      throw new AuthError(400, 'invalid_input');
    const value = q.get(key)!;
    if (!FILTER_KEYS.includes(key)) continue;
    if (key.endsWith('_id')) {
      if (!/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n)
        throw new AuthError(400, 'invalid_input');
    } else if (key === 'status') {
      if (!SESSION_STATUSES.includes(value)) throw new AuthError(400, 'invalid_input');
    } else if (key === 'payment_mode') {
      if (!(paymentModeEnum.enumValues as readonly string[]).includes(value))
        throw new AuthError(400, 'invalid_input');
    } else {
      // Validate the RFC 3339 profile and send a UTC timestamp to PostgreSQL.
      const m =
        /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(
          value,
        );
      const at = new Date(value);
      if (
        !m ||
        m[1]!.startsWith('0000') ||
        !Number.isFinite(at.getTime()) ||
        at.getUTCFullYear() < 1 ||
        at.getUTCFullYear() > 9999 ||
        Number(m[2]) > 23 ||
        Number(m[3]) > 59 ||
        Number(m[4]) > 59 ||
        new Date(m[1] + 'T00:00:00Z').toISOString().slice(0, 10) !== m[1] ||
        (m[5] !== 'Z' && (Number(m[5]!.slice(1, 3)) > 23 || Number(m[5]!.slice(4)) > 59))
      )
        throw new AuthError(400, 'invalid_input');
      filters[key] = at.toISOString();
      continue;
    }
    filters[key] = value;
  }
  if (filters.from && filters.to && Date.parse(filters.from) >= Date.parse(filters.to))
    throw new AuthError(400, 'invalid_input');
  return filters;
}

export function filterSql(
  filters: Record<string, string>,
  params: unknown[],
  time = 's.received_started_at',
) {
  return Object.entries(filters).map(([key, value]) => {
    params.push(value);
    const column = key === 'site_id' ? 'cp.site_id' : `s.${key}`;
    return key === 'from' || key === 'to'
      ? `${time} ${key === 'from' ? '>=' : '<'} $${params.length}::timestamptz`
      : `${column} = $${params.length}`;
  });
}

export function collectionPage(
  q: URLSearchParams,
  allowed: string[],
  defaultSize = 50,
  maxSize = 100,
) {
  const filters = sessionFilters(q, [...allowed, 'page', 'page_size']);
  const integer = (key: string, fallback: number, max: number) => {
    const raw = q.get(key);
    if (raw === null) return fallback;
    if (!/^[1-9][0-9]{0,5}$/.test(raw) || Number(raw) > max)
      throw new AuthError(400, 'invalid_input');
    return Number(raw);
  };
  return {
    page: integer('page', 1, 100000),
    pageSize: integer('page_size', defaultSize, maxSize),
    filters,
  };
}
