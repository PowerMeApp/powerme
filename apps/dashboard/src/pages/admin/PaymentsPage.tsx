/**
 * T233 "Giao dịch thanh toán", Admin only: every driver's top-ups, refunds and credit ledger rows,
 * one tab each (`?tab=`), filters in the URL sent to the CSMS, server paging. A top-up row opens
 * its page (`/admin/payments/top-ups/:id`). Switching tab drops the other tab's filters.
 */
import { useSearchParams } from 'react-router';
import { LedgerTab, RefundsTab, TopUpsTab } from '../../features/payments/PaymentTabs';
import { PageHeader } from '../../ui/PageHeader';
import { QueueSwitch } from '../../ui/QueueSwitch';

const TABS = [
  ['top-ups', 'Nạp tiền'],
  ['refunds', 'Hoàn tiền'],
  ['ledger', 'Sổ cái'],
] as const;
type Tab = (typeof TABS)[number][0];

export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'top-ups';
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Giao dịch thanh toán' }]}
        title="Giao dịch thanh toán"
        subtitle="Nạp tiền, hoàn tiền và sổ cái tín dụng sạc của mọi tài xế, mới nhất trước"
      />
      <QueueSwitch
        label="Loại giao dịch"
        value={tab}
        onChange={(next) => setParams(next === 'top-ups' ? {} : { tab: next }, { replace: true })}
        items={TABS.map(([key, label]) => ({ key, label }))}
      />
      {tab === 'top-ups' ? (
        <TopUpsTab key={tab} />
      ) : tab === 'refunds' ? (
        <RefundsTab key={tab} />
      ) : (
        <LedgerTab key={tab} />
      )}
    </>
  );
}
