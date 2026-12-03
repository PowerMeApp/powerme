/**
 * T226: labels of the charge point detail page and the connector drawer — gun letters, the state
 * labels the history tables filter on, and the T225 / T227 event names.
 */
import type {
  ChargePointLifecycle,
  ConnectorAdminEventKind,
  ConnectorLive,
  ConnectorOperationalStatus,
} from '@powerme/shared';
import type { StateLabels } from '../../ui/HistoryTable';
import { CONNECTOR_STATUS, LIFECYCLE } from '../chargePoints/format';

/** Connector 1 → A, 2 → B … (letter printed beside the gun). */
export const gunLetter = (no: number) => (no >= 1 && no <= 26 ? String.fromCharCode(64 + no) : '?');
export const gunName = (c: Pick<ConnectorLive, 'connector_no'>) =>
  `Súng ${gunLetter(c.connector_no)}`;

const LIFECYCLE_TONE: Record<ChargePointLifecycle, string> = {
  registered: 'muted',
  awaiting_connection: 'major',
  in_service: 'ok',
  disabled: 'major',
  decommissioned: 'muted',
};
export const LIFECYCLE_STATES: StateLabels = Object.fromEntries(
  (Object.keys(LIFECYCLE) as ChargePointLifecycle[]).map((l) => [
    l,
    [LIFECYCLE[l], LIFECYCLE_TONE[l]] as const,
  ]),
);

/** T225 event names (STM-3), shown before the reason. */
export const LIFECYCLE_EVENT: Record<string, string> = {
  REGISTER: 'Đăng ký',
  ACTIVATE: 'Kích hoạt',
  FIRST_CONNECT: 'Kết nối lần đầu',
  DISABLE: 'Tạm ngừng',
  ENABLE: 'Hoạt động lại',
  DECOMMISSION: 'Gỡ trụ',
};

export const CONNECTION_STATES: StateLabels = {
  connected: ['Đã kết nối', 'ok'],
  disconnected: ['Mất kết nối', 'muted'],
};

const STATUS_TONE: Record<string, string> = {
  Faulted: 'critical',
  Unavailable: 'major',
  Reserved: 'major',
  Available: 'ok',
};
export const CONNECTOR_STATES: StateLabels = Object.fromEntries(
  Object.entries(CONNECTOR_STATUS).map(([k, l]) => [k, [l, STATUS_TONE[k] ?? ''] as const]),
);

export const OPERATIONAL: Record<ConnectorOperationalStatus, readonly [string, string]> = {
  operative: ['Đang vận hành', 'ok'],
  suspended: ['Tạm ngừng súng', 'major'],
};

export const ADMIN_EVENT_STATES: StateLabels = {
  ...OPERATIONAL,
  specs_change: ['Sửa thông số', ''],
};
export const ADMIN_EVENT: Record<ConnectorAdminEventKind, string> = {
  suspend: 'Tạm ngừng súng',
  resume: 'Hoạt động lại',
  specs_change: 'Sửa thông số',
};

/** Driver fault report: open until the fault is cleared (`cleared_at`, T227). */
export const FAULT_REPORT_STATUS: Record<string, string> = {
  open: 'Đang mở',
  cleared: 'Đã xử lý',
};
