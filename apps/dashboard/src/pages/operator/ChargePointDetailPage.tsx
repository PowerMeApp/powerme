import { StationControls } from './StationControls';
import { RfidProtection } from '../../components/RfidProtection';
/**
 * Screen 20 — Charge Point Detail (FE-05, UC-OPS-02 / UC-OPS-04; T226 Admin mode). Operator: GET
 * /api/operator/v1/charge-points/{id} (own site only; another id → not found). Admin (route
 * /admin/charge-points/:id): GET /api/admin/v1/charge-points/{id}/detail, same body, any site.
 * Header with lifecycle and "last seen" (D22); tabs (in ?tab=): Thông tin | Súng | Phiên sạc |
 * Sự cố | Lệnh | Kết nối | Lịch sử trạng thái | Hiệu suất. Clicking a gun card opens the connector
 * drawer (?gun=); T239: the Súng tab filters guns by connector type and operational status
 * (?gun_type=, ?gun_op=). Operator keeps every action it had (Sửa thông số, Cấp lại mật khẩu, Tạm ngừng /
 * Hoạt động lại, remote commands); Admin gets Tạm ngừng / Hoạt động lại / Gỡ trụ (or Đổi trạm and
 * Hủy đăng ký for a charge point never activated, as in the Trụ sạc list) and "Đặt mã" / "Sửa mã" of free vend (T196, moved here from
 * the registry list). Every lifecycle action needs a reason (T225).
 * A `registered` charge point (WF-05 phương án A, not activated yet) opens like any other; the
 * Operator gets "Kích hoạt trụ" (ActivateFlow, as on screen 19) and no editing or remote commands
 * until it is activated.
 */
import { Anchor, Button, Card, Group, Loader, SimpleGrid, Stack, Title } from '@mantine/core';
import {
  IconAdjustments,
  IconBolt,
  IconGift,
  IconInfoCircle,
  IconKey,
  IconMapPin,
  IconPlayerPause,
  IconPlayerPlay,
  IconTrash,
} from '@tabler/icons-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import {
  errorMessage,
  useAdminChargePointQuery,
  useOperatorChargePointQuery,
  type ApiError,
  type DetailScope,
} from '../../core/api/api';
import { FaultTable } from '../../features/alerts/FaultTable';
import { ActivateDialog } from '../../features/chargePoints/ActivateDialog';
import { ActivateFlow } from '../../features/chargePoints/ActivateFlow';
import { LifecycleDialog, type LifecycleAction } from '../../features/chargePoints/LifecycleDialog';
import { SpecsDialog } from '../../features/chargePoints/SpecsDialog';
import { ChangeSiteDialog } from '../../features/registry/ChangeSiteDialog';
import { canFreeVend, FreeVendDialog } from '../../features/registry/FreeVendDialog';
import { ago, LIFECYCLE, OFFLINE_CARD_RISK, useNow } from '../../features/chargePoints/format';
import {
  ConnectionHistory,
  LifecycleHistory,
} from '../../features/chargePointDetail/ChargePointHistory';
import { CommandsTable, MetricsPanel } from '../../features/chargePointDetail/ChargePointPanels';
import { ConnectorList } from '../../features/chargePointDetail/ConnectorList';
import { ConnectorDrawer } from '../../features/chargePointDetail/ConnectorDrawer';
import { ChargePointSessions } from '../../features/chargePointDetail/ChargePointSessions';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { PageHeader, Section } from '../../ui/PageHeader';
import { StatusBadge } from '../../ui/StatusBadge';
import { onlineBadge } from '../../ui/tones';

export const DETAIL_POLL_MS = 2000;

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }) : '—';

/** Status codes meaning "this id is not yours / does not exist": a clean not-found state. */
const NOT_FOUND = new Set<ApiError['status']>([400, 403, 404]);

export function ChargePointDetailPage({ scope = 'operator' }: { scope?: DetailScope }) {
  const { id = '' } = useParams();
  const admin = scope === 'admin';
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const [activating, setActivating] = useState(false);
  const [onboarding, setOnboarding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [freeVend, setFreeVend] = useState(false);
  const [moving, setMoving] = useState(false);
  const [lifecycle, setLifecycle] = useState<LifecycleAction | null>(null);
  const [note, setNote] = useState<Note>(null);
  // QA-23: nhân viên vận hành sửa thông số trụ (ADR-0035: không còn chức vụ, ai cũng sửa được).
  const poll = { pollingInterval: DETAIL_POLL_MS, skipPollingIfUnfocused: true };
  const operatorQuery = useOperatorChargePointQuery(id, { ...poll, skip: admin });
  const adminQuery = useAdminChargePointQuery(id, { ...poll, skip: !admin });
  const { data, error, isLoading } = admin ? adminQuery : operatorQuery;
  const listPath = admin ? '/admin/charge-points' : '/operator/charge-points';
  const listLabel = 'Trụ sạc';

  if (isLoading) return <Loader size="sm" aria-label="Đang tải…" />;
  if (!data) {
    const notFound = NOT_FOUND.has((error as ApiError | undefined)?.status ?? 'network');
    return (
      <>
        <Breadcrumbs items={[{ label: listLabel, to: listPath }, { label: id }]} />
        <Notice tone="error">{notFound ? 'Không tìm thấy trụ sạc' : errorMessage(error)}</Notice>
        <Anchor component={Link} to={listPath}>
          {admin ? '← Trụ sạc' : '← Danh sách trụ sạc'}
        </Anchor>
      </>
    );
  }

  const label = data.display_code ?? data.serial_number;
  // T226: an Admin can open a registered charge point that has no site yet (site null).
  const site = data.site;
  const sitePath = site
    ? admin
      ? `/admin/sites/${site.id}`
      : `/operator/stations/${site.id}`
    : null;
  const siteCrumb = site && sitePath ? [{ label: site.site_name, to: sitePath }] : [];
  // WF-05 option A: a registered charge point is activated first (screen 19 or here).
  const registered = data.lifecycle === 'registered';
  const canActivate = !admin && registered;
  const canEdit = !admin && data.lifecycle !== 'decommissioned' && !registered;
  // T177 (STM-3 #4 / #5): any staff of the site, or Admin (T225); the CSMS checks the state again.
  const toggle =
    data.lifecycle === 'in_service' ? 'disable' : data.lifecycle === 'disabled' ? 'enable' : null;
  // T225 (STM-3 #6): Admin only; disabled → decommissioned, or registered (never activated).
  const canDecommission =
    admin && (data.lifecycle === 'disabled' || data.lifecycle === 'registered');
  // T196: free vend is the Admin's, on onboarded charge points (not registered or decommissioned).
  const canSetFreeVend = admin && canFreeVend(data);
  // "Đổi trạm" of the Trụ sạc list: Admin, before activation.
  const canMove = admin && registered;
  const offline = !data.is_online || data.connectors.some((c) => c.status_quality === 'offline');
  const [onlineLabel, onlineTone] = onlineBadge(offline);
  const gunId = params.get('gun');
  const gun = data.connectors.find((c) => c.connector_id === gunId);
  const openGun = (connectorId: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (connectorId) next.set('gun', connectorId);
      else {
        next.delete('gun');
        next.delete('gun_tab');
      }
      return next;
    });
  const info: [string, string][] = [
    ['Số seri', data.serial_number],
    ['Dòng máy', data.model ?? '—'],
    ['Phần mềm', data.firmware_version ?? '—'],
    ['Công suất định mức', data.rated_power_kw ? `${data.rated_power_kw} kW` : '—'],
    ['Số súng', String(data.connectors.length)],
    ['Báo mức pin', data.reports_soc ? 'Có' : 'Không'],
    ['Hỗ trợ đặt chỗ', data.supports_reservation ? 'Có' : 'Không'],
  ];
  const hasActions =
    canActivate ||
    canEdit ||
    toggle ||
    canDecommission ||
    canSetFreeVend ||
    canMove ||
    (!admin && data.lifecycle === 'awaiting_connection');

  return (
    <>
      <PageHeader
        crumbs={
          admin
            ? [
                { label: 'Trạm & trụ' },
                { label: 'Trụ sạc', to: '/admin/charge-points' },
                ...siteCrumb,
                { label },
              ]
            : [{ label: 'Trụ sạc', to: '/operator/charge-points' }, ...siteCrumb, { label }]
        }
        title={label}
        badges={
          <>
            <StatusBadge>{LIFECYCLE[data.lifecycle]}</StatusBadge>
            {!registered && <StatusBadge tone={onlineTone}>{onlineLabel}</StatusBadge>}
          </>
        }
        subtitle={
          <>
            {site && sitePath ? (
              <>
                <Link to={sitePath}>{site.site_name}</Link> · {site.site_code}
              </>
            ) : (
              'Chưa gán trạm'
            )}{' '}
            · Lần cuối nhận bản tin: {ago(data.last_message_at, now)}
          </>
        }
        actions={
          hasActions ? (
            <>
              {canActivate && (
                <Button
                  leftSection={<IconBolt size={16} aria-hidden="true" />}
                  onClick={() => setOnboarding(true)}
                >
                  Kích hoạt trụ
                </Button>
              )}
              {canEdit && (
                <Button
                  variant="default"
                  leftSection={<IconAdjustments size={16} aria-hidden="true" />}
                  onClick={() => setEditing(true)}
                >
                  Sửa thông số
                </Button>
              )}
              {!admin && data.lifecycle === 'awaiting_connection' && (
                <Button
                  leftSection={<IconKey size={16} aria-hidden="true" />}
                  onClick={() => setActivating(true)}
                >
                  Cấp lại mật khẩu
                </Button>
              )}
              {canMove && (
                <Button
                  variant="default"
                  leftSection={<IconMapPin size={16} aria-hidden="true" />}
                  onClick={() => {
                    setNote(null);
                    setMoving(true);
                  }}
                >
                  Đổi trạm
                </Button>
              )}
              {canSetFreeVend && (
                <Button
                  variant="default"
                  leftSection={<IconGift size={16} aria-hidden="true" />}
                  onClick={() => {
                    setNote(null);
                    setFreeVend(true);
                  }}
                >
                  {data.free_vend_tag ? 'Sửa mã sạc miễn phí' : 'Đặt mã sạc miễn phí'}
                </Button>
              )}
              {toggle && (
                <Button
                  variant={toggle === 'disable' ? 'default' : 'filled'}
                  color={toggle === 'disable' ? 'danger' : undefined}
                  leftSection={
                    toggle === 'disable' ? (
                      <IconPlayerPause size={16} aria-hidden="true" />
                    ) : (
                      <IconPlayerPlay size={16} aria-hidden="true" />
                    )
                  }
                  onClick={() => {
                    setNote(null);
                    setLifecycle(toggle);
                  }}
                >
                  {toggle === 'disable' ? 'Tạm ngừng' : 'Hoạt động lại'}
                </Button>
              )}
              {canDecommission && (
                <Button
                  variant="default"
                  color="danger"
                  leftSection={<IconTrash size={16} aria-hidden="true" />}
                  onClick={() => {
                    setNote(null);
                    setLifecycle('decommission');
                  }}
                >
                  {data.lifecycle === 'registered' ? 'Hủy đăng ký' : 'Gỡ trụ'}
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      {editing && <SpecsDialog cp={data} onClose={() => setEditing(false)} />}
      {moving && (
        <ChangeSiteDialog
          cp={data}
          onCancel={() => setMoving(false)}
          onDone={() => {
            setMoving(false);
            setNote({ tone: 'ok', text: 'Đã cập nhật trạm được giao.' });
          }}
        />
      )}
      {freeVend && (
        <FreeVendDialog
          cp={data}
          onCancel={() => setFreeVend(false)}
          onDone={(text) => {
            setFreeVend(false);
            setNote({ tone: 'ok', text });
          }}
        />
      )}
      {lifecycle && (
        <LifecycleDialog
          chargePointId={data.id}
          label={label}
          action={lifecycle}
          scope={scope}
          offline={offline}
          registered={data.lifecycle === 'registered'}
          onClose={() => setLifecycle(null)}
          onDone={setNote}
        />
      )}
      {onboarding && (
        <ActivateFlow
          cp={{
            id: data.id,
            serial_number: data.serial_number,
            model: data.model,
            site: data.site,
          }}
          onCancel={() => setOnboarding(false)}
          onFinished={() => setOnboarding(false)}
          doneLabel="Đã lưu, đóng"
          viewLink={false}
        />
      )}
      {registered && !admin && (
        <Notice tone="info">
          Trụ chưa được kích hoạt. Kích hoạt khi trụ đã lắp đặt xong tại trạm để có mã in, súng theo
          model và mật khẩu kết nối.
        </Notice>
      )}
      {activating && (
        <ActivateDialog
          chargePointId={data.id}
          label={label}
          onClose={() => setActivating(false)}
        />
      )}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {gun && (
        <ConnectorDrawer
          scope={scope}
          cp={data}
          connector={gun}
          canOperate={!admin && data.lifecycle !== 'decommissioned' && !registered}
          canEditSpecs={canEdit}
          onClose={() => openGun(null)}
        />
      )}

      <DetailTabs
        label="Chi tiết trụ sạc"
        tabs={[
          {
            value: 'info',
            label: 'Thông tin',
            content: (
              <Stack gap="md">
                {data.offline_card_risk ? (
                  <Notice
                    tone="warn"
                    role="note"
                    label="Rủi ro thẻ khi mất kết nối"
                    title="Rủi ro thẻ khi mất kết nối"
                    className="note"
                  >
                    {OFFLINE_CARD_RISK[data.offline_card_risk_reason ?? 'not_checked']}. Khi trụ mất
                    mạng, thẻ lạ hoặc thẻ đã khoá có thể vẫn sạc được và chỉ bị phát hiện khi trụ
                    nối lại.
                    {data.offline_auth_check
                      ? ` Lần kiểm cuối: ${time(data.offline_auth_check.checked_at)}.`
                      : ''}
                  </Notice>
                ) : data.offline_auth_check ? (
                  <p className="muted small">
                    Đã tắt chấp nhận thẻ khi mất kết nối trên trụ · kiểm lúc{' '}
                    {time(data.offline_auth_check.checked_at)}
                  </p>
                ) : null}
                <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                  <Card component="section" aria-label="Thông tin trụ sạc" className="tile">
                    <Group gap="xs" className="tile-head">
                      <IconInfoCircle size={18} aria-hidden="true" />
                      <Title order={2} className="tile-title">
                        Thông tin
                      </Title>
                    </Group>
                    <dl className="info-list">
                      {info.map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                </SimpleGrid>
                <RfidProtection data={data.rfid_credit_protection} />
              </Stack>
            ),
          },
          {
            value: 'connectors',
            label: 'Súng',
            count: data.connectors.length,
            content: <ConnectorList connectors={data.connectors} now={now} onOpen={openGun} />,
          },
          {
            value: 'sessions',
            label: 'Phiên sạc',
            content: (
              <ChargePointSessions scope={scope} chargePointId={data.id} guns={data.connectors} />
            ),
          },
          {
            value: 'faults',
            label: 'Sự cố',
            count: data.open_faults.length,
            // T226: Admin sees closed faults too (read only, GET /admin/v1/faults).
            content: <FaultTable chargePointId={data.id} defaultStatus="all" scope={scope} />,
          },
          {
            value: 'commands',
            label: 'Lệnh',
            content: (
              <Stack gap="md">
                {!admin && !registered && (
                  <Section label="Điều khiển từ xa">
                    <StationControls key={id} id={id} online={!offline} guns={data.connectors} />
                  </Section>
                )}
                <Section label="Lệnh gần đây">
                  <CommandsTable commands={data.recent_commands} />
                </Section>
              </Stack>
            ),
          },
          // T225: connection history is an Admin route only (the Operator one answers 404).
          ...(scope === 'admin'
            ? [
                {
                  value: 'connections',
                  label: 'Kết nối',
                  content: <ConnectionHistory scope={scope} id={data.id} />,
                },
              ]
            : []),
          {
            value: 'history',
            label: 'Lịch sử trạng thái',
            content: <LifecycleHistory scope={scope} id={data.id} />,
          },
          {
            value: 'metrics',
            label: 'Hiệu suất',
            content: <MetricsPanel scope={scope} id={data.id} />,
          },
        ]}
      />
    </>
  );
}
