/**
 * Admin station page (T173, under "Trạm & trụ" › "Trạm sạc"): the same page as the operator's
 * station page (StationView: details, charge points with live status, the station's revenue),
 * plus open faults per charge point, counts by model and "Thêm trụ". Charge points come from
 * GET /api/admin/v1/network/charge-points?site_id= (polled like screen 31), revenue from
 * GET /api/admin/v1/revenue?site_id=.
 * T210: the site's Operator account (admin only: the row goes through `infoRows`, so the operator's
 * station page is unchanged).
 * T246: every action of the "Trạm sạc" list is in the header (Sửa, Gán / Đổi nhân viên, Bỏ gán
 * Operator, Tạm ngừng / Hoạt động lại, Thêm trụ); the assignment history is the "Lịch sử gán" tab.
 * T224: the site comes from GET /api/admin/v1/sites/{id} (the list is paged on the server); the
 * page has the shared tabs, charge point rows link to /admin/charge-points/{id}.
 */
import { Anchor, Button, Group, Loader } from '@mantine/core';
import {
  IconPencil,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconUserMinus,
  IconUserPlus,
} from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { ProvisionSiteResult } from '@powerme/shared';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { errorMessage, useAdminNetworkQuery, useGetAdminSiteQuery } from '../../core/api/api';
import { modelsSummary } from '../../features/sites/format';
import { AssignmentHistory } from '../../features/sites/AssignmentHistory';
import {
  AttachAccountDialog,
  ChangeAccountDialog,
  DetachAccountDialog,
  SiteAccountInfo,
} from '../../features/sites/OperatorAccount';
import {
  AddChargePointsDialog,
  EditSiteDialog,
  ProvisionResultDialog,
} from '../../features/sites/SiteDialogs';
import { SiteStatusDialog } from '../../features/sites/SiteStatus';
import { usePage } from '../../features/payments/PaymentTabs';
import { StationView } from '../../features/sites/StationView';
import { Notice } from '../../ui/Notice';
import { NETWORK_POLL_MS } from './NetworkMonitorPage';

type Action = 'edit' | 'add' | 'assign' | 'detach' | 'status';

const CRUMBS = [{ label: 'Trạm & trụ' }, { label: 'Trạm sạc', to: '/admin/sites' }];

export function AdminSitePage() {
  const { id = '' } = useParams();
  const sites = useGetAdminSiteQuery(id, { skip: !/^[1-9][0-9]{0,15}$/.test(id) });
  const site = sites.data?.site_id === id ? sites.data : undefined;
  const [page, setPage] = usePage({ id });
  const network = useAdminNetworkQuery(
    { page, site_id: id },
    { skip: !site, pollingInterval: NETWORK_POLL_MS, skipPollingIfUnfocused: true },
  );
  const [open, setOpen] = useState<Action | null>(null);
  const [result, setResult] = useState<ProvisionSiteResult | null>(null);

  if (sites.isLoading || (site && network.isLoading))
    return <Loader size="sm" aria-label="Đang tải…" />;
  if (sites.error && !sites.data && (sites.error as { status?: unknown }).status !== 404)
    return <Notice tone="error">{errorMessage(sites.error)}</Notice>;
  if (!site)
    return (
      <>
        <Breadcrumbs items={[...CRUMBS, { label: 'Không tìm thấy' }]} />
        <Notice tone="warn" role="alert">
          Không tìm thấy trạm sạc này.
        </Notice>
        <Anchor component={Link} to="/admin/sites">
          ← Danh sách trạm sạc
        </Anchor>
      </>
    );

  const account = site.operator_user ?? null;
  const suspend = site.status === 'active';
  const close = () => setOpen(null);
  return (
    <>
      <StationView
        scope="admin"
        siteId={id}
        site={site}
        operatorId={site.operator_id}
        chargePoints={network.data}
        onPage={setPage}
        crumbs={CRUMBS}
        chargePointHref={(cpId) => `/admin/charge-points/${cpId}`}
        // T226: màn Giá của Admin chưa có route; thêm pricingHref khi có.
        statusControl={false}
        extraTabs={[
          {
            value: 'assignments',
            label: 'Lịch sử gán',
            content: <AssignmentHistory siteId={site.site_id} />,
          },
        ]}
        actions={
          <Group gap="sm">
            <Button
              variant="default"
              leftSection={<IconPencil size={16} aria-hidden="true" />}
              onClick={() => setOpen('edit')}
            >
              Sửa
            </Button>
            <Button
              variant="default"
              leftSection={<IconUserPlus size={16} aria-hidden="true" />}
              onClick={() => setOpen('assign')}
            >
              {account ? 'Đổi nhân viên' : 'Gán nhân viên'}
            </Button>
            {account && (
              <Button
                variant="default"
                color="danger"
                leftSection={<IconUserMinus size={16} aria-hidden="true" />}
                onClick={() => setOpen('detach')}
              >
                Bỏ gán nhân viên
              </Button>
            )}
            <Button
              variant="default"
              color={suspend ? 'danger' : undefined}
              leftSection={
                suspend ? (
                  <IconPlayerPause size={16} aria-hidden="true" />
                ) : (
                  <IconPlayerPlay size={16} aria-hidden="true" />
                )
              }
              onClick={() => setOpen('status')}
            >
              {suspend ? 'Tạm ngừng' : 'Hoạt động lại'}
            </Button>
            <Button
              leftSection={<IconPlus size={16} aria-hidden="true" />}
              onClick={() => setOpen('add')}
            >
              Thêm trụ
            </Button>
          </Group>
        }
        infoRows={[
          [
            'Theo vòng đời',
            `${site.in_service} hoạt động · ${site.awaiting_connection} chờ kết nối`,
          ],
          ['Model', site.models.length ? modelsSummary(site.models) : '—'],
          ['Nhân viên phụ trách', <SiteAccountInfo key="account" site={site} />],
        ]}
        emptyText="Trạm chưa có trụ đang vận hành. Trụ mới đăng ký hiện ở đây sau khi được kích hoạt."
      />
      {open === 'edit' && <EditSiteDialog site={site} onDone={close} onCancel={close} />}
      {open === 'add' && (
        <AddChargePointsDialog
          site={site}
          onDone={(r) => {
            close();
            setResult(r);
          }}
          onCancel={close}
        />
      )}
      {open === 'assign' &&
        (account ? (
          <ChangeAccountDialog site={site} current={account} onClose={close} />
        ) : (
          <AttachAccountDialog site={site} onClose={close} />
        ))}
      {open === 'detach' && account && (
        <DetachAccountDialog site={site} current={account} onClose={close} />
      )}
      {open === 'status' && (
        <SiteStatusDialog
          scope="admin"
          siteId={site.site_id}
          siteName={site.site_name}
          status={site.status}
          onClose={close}
        />
      )}
      {result && <ProvisionResultDialog result={result} onClose={() => setResult(null)} />}
    </>
  );
}
