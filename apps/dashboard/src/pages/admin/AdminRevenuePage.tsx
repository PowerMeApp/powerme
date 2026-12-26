/**
 * Screen 35 "Doanh thu & giao dịch" (UC-ADM-10, F-16; FE-07), merged with T233 "Giao dịch thanh
 * toán": one Admin page, one tab each in `?tab=`:
 *   - "Doanh thu" (default): revenue of the whole platform, by Operator first, then the transaction
 *     list (GET /admin/v1/transactions, T108b) for the same period;
 *   - "Nạp tiền", "Hoàn tiền", "Sổ cái": every driver's top-ups, refunds and credit ledger rows
 *     and "Điều chỉnh credit", every manual adjustment (features/payments), filters in the URL sent to the CSMS, server paging.
 * Switching tab drops the other tab's filters. The old /admin/payments redirects here.
 */
import { useSearchParams } from 'react-router';
import {
  AdjustmentsTab,
  LedgerTab,
  RefundsTab,
  TopUpsTab,
} from '../../features/payments/PaymentTabs';
import { RevenueReportView } from '../../features/revenue/RevenueReportView';
import { TransactionList } from '../../features/revenue/TransactionList';
import { PageHeader } from '../../ui/PageHeader';
import { QueueSwitch } from '../../ui/QueueSwitch';

export const REVENUE_TABS = [
  ['revenue', 'Doanh thu'],
  ['top-ups', 'Nạp tiền'],
  ['refunds', 'Hoàn tiền'],
  ['ledger', 'Sổ cái'],
  ['adjustments', 'Điều chỉnh credit'],
] as const;
type Tab = (typeof REVENUE_TABS)[number][0];

export function AdminRevenuePage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = REVENUE_TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'revenue';
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Tài chính' }, { label: 'Doanh thu & giao dịch' }]}
        title="Doanh thu & giao dịch"
        subtitle="Doanh thu toàn nền tảng; nạp tiền, hoàn tiền và sổ cái tín dụng sạc của mọi tài xế"
      />
      <QueueSwitch
        label="Loại dữ liệu"
        value={tab}
        onChange={(next) => setParams(next === 'revenue' ? {} : { tab: next }, { replace: true })}
        items={REVENUE_TABS.map(([key, label]) => ({ key, label }))}
      />
      {tab === 'revenue' ? (
        <>
          <RevenueReportView scope="admin" />
          <TransactionList />
        </>
      ) : tab === 'top-ups' ? (
        <TopUpsTab key={tab} />
      ) : tab === 'refunds' ? (
        <RefundsTab key={tab} />
      ) : tab === 'ledger' ? (
        <LedgerTab key={tab} />
      ) : (
        <AdjustmentsTab key={tab} />
      )}
    </>
  );
}
