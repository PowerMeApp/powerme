/**
 * Customer page (T228), Admin only: one driver's account (GET /api/admin/v1/users/{id}) with
 * Khoá / Mở khoá / Đóng tài khoản by status, each with a required reason (the CSMS state machine
 * decides what is allowed; a refusal shows its message). No profile edit: the driver edits it in
 * the app (the CSMS answers 403 `driver_profile_self_only`). Tabs, kept in the URL (`?tab=`), each
 * call their own route when opened: profile, vehicles, sessions (T222), credit, top-ups and
 * invoices, refunds and adjustments, points, RFID cards, account history. "Điều chỉnh credit" (T233)
 * shows for every status: the CSMS decides (a closed account only takes a debit, 409 otherwise).
 * T236: the CSMS sends the driver's PII masked. "Xem đầy đủ" asks for chosen fields with a reason
 * (logged, tab "Nhật ký xem dữ liệu"); the full values live in this component's state only and are
 * gone when the Admin leaves the page or presses "Ẩn lại".
 */
import { Anchor, Button, Loader } from '@mantine/core';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { useAdminUserQuery, type ApiError } from '../../core/api/api';
import { CreditAdjustmentDialog } from '../../features/credit-adjustments/CreditAdjustmentDialog';
import { CloseAccountDialog } from '../../features/customers/CloseAccountDialog';
import { PiiRevealDialog } from '../../features/customers/PiiRevealDialog';
import { mergeReveal, type Revealed } from '../../features/customers/pii';
import {
  CREDIT_FILTER_KEYS,
  CreditTab,
  CUSTOMER_TABS,
  HistoryTab,
  LoyaltyTab,
  PiiLogTab,
  ProfileTab,
  RefundsTab,
  RfidTab,
  SessionsTab,
  TopUpsTab,
  VehiclesTab,
  type CustomerTab,
} from '../../features/customers/CustomerTabs';
import { customerError } from '../../features/customers/format';
import { STATUS } from '../../features/users/format';
import { LockDialog } from '../../features/users/UserDialogs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader } from '../../ui/PageHeader';
import { QueueSwitch } from '../../ui/QueueSwitch';
import { StatusBadge } from '../../ui/StatusBadge';

const LIST = { label: 'Khách hàng', to: '/admin/customers' };

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  return <CustomerDetail key={id} id={id} />;
}

function CustomerDetail({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const tab = (CUSTOMER_TABS.find(([k]) => k === params.get('tab'))?.[0] ??
    'profile') as CustomerTab;
  const { currentData: user, error, isFetching, refetch } = useAdminUserQuery(id);
  const [dialog, setDialog] = useState<'lock' | 'close' | 'credit' | 'reveal' | null>(null);
  const [note, setNote] = useState<Note>(null);
  // T236: full values from pii-reveal; state only (not the RTK cache), lost on leaving the page.
  const [revealed, setRevealed] = useState<Revealed | null>(null);

  if (isFetching && !user) return <Loader size="sm" aria-label="Đang tải…" />;
  if ((error as ApiError | undefined)?.status === 404 || (user && user.role !== 'driver'))
    return (
      <>
        <Breadcrumbs items={[LIST, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy khách hàng này.
        </Notice>
        <Anchor component={Link} to="/admin/customers">
          ← Danh sách khách hàng
        </Anchor>
      </>
    );
  if (error || !user) return <Notice tone="error">{customerError(error)}</Notice>;

  const [label, tone] = STATUS[user.account_status];
  const done = (text: string) => {
    setDialog(null);
    setNote({ tone: 'ok', text });
  };
  const switchTab = (next: CustomerTab) =>
    setParams(
      (p) => {
        if (next === 'profile') p.delete('tab');
        else p.set('tab', next);
        // T233b: the credit tab's filters belong to that tab only.
        for (const k of CREDIT_FILTER_KEYS) p.delete(k);
        return p;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader
        crumbs={[LIST, { label: user.full_name }]}
        title={revealed?.full_name ?? user.full_name}
        badges={
          <>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {revealed && <StatusBadge tone="major">Đang hiện bản đầy đủ</StatusBadge>}
          </>
        }
        subtitle={[
          revealed?.email ?? user.email,
          revealed?.phone_number !== undefined ? revealed.phone_number : user.phone_number,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {revealed ? (
              <Button type="button" variant="default" onClick={() => setRevealed(null)}>
                Ẩn lại
              </Button>
            ) : null}
            <Button
              type="button"
              variant="default"
              onClick={() => {
                setNote(null);
                setDialog('reveal');
              }}
            >
              Xem đầy đủ
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => {
                setNote(null);
                setDialog('credit');
              }}
            >
              Điều chỉnh credit
            </Button>
            {user.account_status !== 'closed' && (
              <Button
                type="button"
                variant={user.account_status === 'active' ? 'light' : 'default'}
                color={user.account_status === 'active' ? 'red' : undefined}
                onClick={() => {
                  setNote(null);
                  setDialog('lock');
                }}
              >
                {user.account_status === 'active' ? 'Khoá' : 'Mở khoá'}
              </Button>
            )}
            {user.account_status === 'suspended' && (
              <Button
                type="button"
                color="red"
                onClick={() => {
                  setNote(null);
                  setDialog('close');
                }}
              >
                Đóng tài khoản
              </Button>
            )}
          </>
        }
      />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <QueueSwitch
        label="Thông tin khách hàng"
        value={tab}
        onChange={switchTab}
        items={CUSTOMER_TABS.map(([key, text]) => ({ key, label: text }))}
      />
      {tab === 'profile' ? (
        <ProfileTab user={user} revealed={revealed} />
      ) : tab === 'vehicles' ? (
        <VehiclesTab id={id} plates={revealed?.plates} />
      ) : tab === 'sessions' ? (
        <SessionsTab id={id} />
      ) : tab === 'credit' ? (
        <CreditTab id={id} />
      ) : tab === 'top-ups' ? (
        <TopUpsTab id={id} />
      ) : tab === 'refunds' ? (
        <RefundsTab id={id} />
      ) : tab === 'loyalty' ? (
        <LoyaltyTab id={id} />
      ) : tab === 'rfid' ? (
        <RfidTab id={id} uids={revealed?.uids} />
      ) : tab === 'pii-log' ? (
        <PiiLogTab id={id} />
      ) : (
        <HistoryTab id={id} />
      )}
      {dialog === 'reveal' && (
        <PiiRevealDialog
          userId={id}
          onCancel={() => setDialog(null)}
          onRevealed={(r) => {
            setDialog(null);
            setRevealed((prev) => mergeReveal(prev, r));
          }}
        />
      )}
      {dialog === 'lock' && (
        <LockDialog
          user={user}
          onDone={done}
          onCancel={() => setDialog(null)}
          onStale={() => void refetch()}
        />
      )}
      {dialog === 'credit' && (
        <CreditAdjustmentDialog user={user} onDone={done} onCancel={() => setDialog(null)} />
      )}
      {dialog === 'close' && (
        <CloseAccountDialog
          user={user}
          onDone={done}
          onCancel={() => setDialog(null)}
          onStale={() => void refetch()}
        />
      )}
    </>
  );
}
