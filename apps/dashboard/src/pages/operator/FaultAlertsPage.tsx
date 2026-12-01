/**
 * Screen 21 — Fault Alerts (UC-OPS-03, WF-04 / AD-7): one table area with two views, switched above
 * it — "Sự cố" (every fault of the Operator, features/alerts/FaultTable, shared with Charge Point
 * Detail, screen 20) and "Báo cáo chờ xác minh" (driver reports still below BR-P42). Both views stay
 * mounted so a filter or page survives switching; both poll, so the counts on the switch stay live.
 */
import { useState } from 'react';
import { useOperatorFaultsQuery, useWaitingFaultReportsQuery } from '../../core/api/api';
import { FaultTable, POLL_MS } from '../../features/alerts/FaultTable';
import { WaitingReports } from '../../features/alerts/WaitingReports';
import { PageHeader } from '../../ui/PageHeader';
import { QueueSwitch } from '../../ui/QueueSwitch';

type View = 'faults' | 'waiting';
const POLL = { pollingInterval: POLL_MS, skipPollingIfUnfocused: true };

export function FaultAlertsPage() {
  const [view, setView] = useState<View>('faults');
  // Same arguments as the first page of each view, so RTK Query shares the request.
  const open = useOperatorFaultsQuery({ status: 'open', page: 1 }, POLL);
  const waiting = useWaitingFaultReportsQuery({ page: 1 }, POLL);
  return (
    <div className="fault-alerts">
      <PageHeader crumbs={[{ label: 'Cảnh báo sự cố' }]} title="Cảnh báo sự cố" />
      <QueueSwitch
        label="Danh sách"
        value={view}
        onChange={setView}
        items={[
          {
            key: 'faults',
            label: 'Sự cố',
            count: open.data?.total,
            countLabel: 'sự cố đang mở',
          },
          {
            key: 'waiting',
            label: 'Báo cáo chờ xác minh',
            count: waiting.data?.total,
            countLabel: 'báo cáo chờ xác minh',
          },
        ]}
      />
      <div className="fault-view" hidden={view !== 'faults'}>
        <FaultTable />
      </div>
      <div className="fault-view" hidden={view !== 'waiting'}>
        <WaitingReports />
      </div>
    </div>
  );
}
