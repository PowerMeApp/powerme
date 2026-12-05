/**
 * Labels and small pieces shared by every place that shows a FaultEvent (screen 21 list, the fault
 * detail page, the charge point "Sự cố" tab, the station faults tab), so a status or severity reads
 * the same everywhere.
 */
import { Badge } from '@mantine/core';
import { IconClockHour4 } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import type { OperatorFault } from '@powerme/shared';
import type { DetailScope } from '../../core/api/api';
import { gunLabel } from '../chargePoints/connectorPolicy';

export const FAULT_STATUS = {
  raised: 'Mới',
  acknowledged: 'Đã xác nhận',
  resetting: 'Đang khởi động lại',
  resolved: 'Đã xử lý',
} as const;
export const FAULT_SEVERITY = {
  critical: 'Nghiêm trọng',
  major: 'Nặng',
  minor: 'Nhẹ',
  none: '—',
} as const;

/** The fault detail page (T-SU-CO), in the area of the page that links to it. */
export const faultPath = (scope: DetailScope, id: string) => `/${scope}/faults/${id}`;

const where = (no: number | null) => (no ? `Súng ${gunLabel(no)}` : 'toàn trụ sạc');

/**
 * D39 kind label: Faulted · code · Connector, Offline · whole charge point, Driver report · Connector.
 * A driver report that also got a hardware code (T131) shows it: Driver report · code · Connector.
 */
export function kindLabel(f: Pick<OperatorFault, 'kind' | 'error_code' | 'connector_no'>): string {
  if (f.kind === 'offline') return 'Mất kết nối · toàn trụ sạc';
  if (f.kind === 'driver_report')
    return `Tài xế báo lỗi · ${f.error_code ? `${f.error_code} · ` : ''}${where(f.connector_no)}`;
  return `Trụ báo lỗi · ${f.error_code ?? '—'} · ${where(f.connector_no)}`;
}

/** 05/12/2026 14:05:09 — seconds matter while following a reset. */
export const faultTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }) : '—';

/** Countdown to the end of the reset wait (STM-6 t6). */
export function Countdown({ deadline }: { deadline: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
  return (
    <Badge
      color="warning"
      variant="outline"
      size="md"
      className="status-badge"
      leftSection={<IconClockHour4 size={14} aria-hidden="true" />}
    >
      Chờ súng hoạt động lại · còn {left} s
    </Badge>
  );
}
