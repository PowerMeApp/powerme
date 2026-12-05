/**
 * One FaultEvent (a table row) on screen 21 and the charge point "Sự cố" tab. `#N` opens the fault
 * detail page; the serial links to Charge Point Detail (FE-05, D41); the STM-6 actions live in
 * `FaultActions` (shared with the detail page).
 */
import { Table } from '@mantine/core';
import { Link } from 'react-router';
import type { OperatorFault } from '@powerme/shared';
import type { DetailScope } from '../../core/api/api';
import { StatusBadge } from '../../ui/StatusBadge';
import { SEVERITY_TONE } from '../../ui/tones';
import { FaultActions } from './FaultActions';
import {
  Countdown,
  FAULT_SEVERITY,
  FAULT_STATUS,
  faultPath,
  faultTime,
  kindLabel,
} from './faultFormat';

export { kindLabel } from './faultFormat';

export function FaultRow({
  fault,
  scope = 'operator',
}: {
  fault: OperatorFault;
  /** T226: `admin` is read only: no actions cell, the links open the Admin pages. */
  scope?: DetailScope;
}) {
  const no = `#${fault.event_no}`;
  const open = fault.status !== 'resolved';
  return (
    <Table.Tr
      aria-label={`Sự cố ${no}`}
      className={`sev-${open ? fault.severity : 'none'}`}
      data-tone={open ? SEVERITY_TONE[fault.severity] : 'none'}
      data-dim={!open}
    >
      <Table.Td className="num">
        <Link className="cell-title" to={faultPath(scope, fault.id)}>
          {no}
        </Link>
      </Table.Td>
      <Table.Td miw={240}>
        <div className="cell-title">{kindLabel(fault)}</div>
        <div className="muted small">{fault.hint}</div>
        {!!fault.report_descriptions?.length && (
          <details>
            <summary>Mô tả của tài xế</summary>
            <ul style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
              {fault.report_descriptions.map((description, index) => (
                <li key={index}>{description}</li>
              ))}
            </ul>
          </details>
        )}
        {fault.report_count > 0 && (
          <div>
            <StatusBadge tone="major">{fault.report_count} tài xế báo lỗi</StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td>
        <Link className="nowrap" to={`/${scope}/charge-points/${fault.charge_point_id}`}>
          {fault.charge_point_serial}
        </Link>
        {fault.station_name && <div className="muted small">{fault.station_name}</div>}
        {!fault.charge_point_online && (
          <div>
            <StatusBadge tone="muted">Trụ sạc mất kết nối</StatusBadge>
          </div>
        )}
      </Table.Td>
      <Table.Td>
        <StatusBadge
          tone={fault.severity}
          variant={fault.severity === 'critical' ? 'filled' : 'light'}
        >
          {FAULT_SEVERITY[fault.severity]}
        </StatusBadge>
      </Table.Td>
      <Table.Td>
        <StatusBadge tone={open ? '' : 'muted'}>{FAULT_STATUS[fault.status]}</StatusBadge>
        {fault.status === 'resetting' && fault.reset?.deadline && (
          <div className="small">
            <Countdown deadline={fault.reset.deadline} />
          </div>
        )}
        {fault.status === 'resolved' && fault.resolved_at && (
          <div className="muted small">Xử lý xong {faultTime(fault.resolved_at)}</div>
        )}
      </Table.Td>
      <Table.Td className="nowrap">{faultTime(fault.raised_at)}</Table.Td>
      {scope !== 'admin' && (
        <Table.Td>
          <FaultActions fault={fault} />
        </Table.Td>
      )}
    </Table.Tr>
  );
}
