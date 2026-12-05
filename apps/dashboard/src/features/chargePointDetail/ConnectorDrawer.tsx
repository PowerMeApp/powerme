/**
 * T226 — connector drawer (opened by clicking a gun card; `?gun=<connector id>` keeps it open on
 * reload, its tab lives in `?gun_tab=`). Tabs: Thông tin (number, letter, type, kW, OCPP status,
 * operational status, QR) | Lịch sử trạng thái | Phiên sạc | Báo lỗi | Lịch sử vận hành.
 * "Tạm ngừng súng" / "Hoạt động lại" and "Sửa thông số" (with a reason) are Operator only (T227:
 * Admin gets 403); "Sửa thông số" also needs a manager, as on the charge point.
 */
import { Button, Drawer, Group, Stack, Text } from '@mantine/core';
import { IconAdjustments, IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { useState } from 'react';
import type { ConnectorLive, OperatorChargePointDetail } from '@powerme/shared';
import {
  errorMessage,
  useSetConnectorOperationMutation,
  type ApiError,
  type DetailScope,
} from '../../core/api/api';
import { when } from '../../core/format/time';
import { DetailTabs } from '../../ui/DetailTabs';
import { Notice, type Note } from '../../ui/Notice';
import { StatusBadge } from '../../ui/StatusBadge';
import { CONNECTOR_LABEL } from '../chargePoints/onboardSchema';
import { connectorTone, statusLabel } from '../chargePoints/format';
import { availabilityWarning, ReasonDialog } from '../chargePoints/ReasonDialog';
import { SpecsDialog } from '../chargePoints/SpecsDialog';
import { ConnectorQr } from './ConnectorQr';
import {
  ConnectorAdminHistory,
  ConnectorFaultReports,
  ConnectorStatusHistory,
} from './ConnectorHistory';
import { gunLetter, gunName, OPERATIONAL } from './labels';
import { ChargePointSessions } from './ChargePointSessions';

/** Vietnamese text for the refusals of suspend / resume (T227). */
export function connectorOperationError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'session_running':
      return 'Súng đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ, chưa tạm ngừng được';
    case 'charge_point_not_in_service':
    case 'charge_point_disabled':
    case 'charge_point_unavailable':
      return 'Trụ đang tạm ngừng hoặc đã gỡ: thao tác trên cả trụ trước';
    case 'invalid_transition':
      return 'Trạng thái súng đã thay đổi, trang đã được làm mới';
  }
  return errorMessage(err);
}

function OperationDialog({
  connector,
  offline,
  onClose,
  onDone,
}: {
  connector: ConnectorLive;
  offline: boolean;
  onClose: () => void;
  onDone: (note: Note) => void;
}) {
  const suspend = (connector.operational_status ?? 'operative') === 'operative';
  const [send, { isLoading, error }] = useSetConnectorOperationMutation();
  const name = gunName(connector);
  return (
    <ReasonDialog
      title={suspend ? `Tạm ngừng ${name}` : `Cho ${name} hoạt động lại`}
      confirmLabel={suspend ? 'Tạm ngừng súng' : 'Hoạt động lại'}
      danger={suspend}
      busy={isLoading}
      intro={
        suspend
          ? 'Tài xế không bắt đầu sạc được ở súng này; các súng khác của trụ vẫn hoạt động. Chỉ tạm ngừng được khi súng không có phiên sạc.'
          : 'Súng sẽ nhận phiên sạc mới trở lại.'
      }
      warning={
        offline
          ? 'Trụ đang mất kết nối nên sẽ không nhận lệnh đổi trạng thái súng. Hệ thống vẫn ghi nhận thay đổi.'
          : undefined
      }
      error={error ? connectorOperationError(error) : undefined}
      onCancel={onClose}
      onConfirm={(reason) =>
        void send({
          id: connector.connector_id,
          action: suspend ? 'suspend' : 'resume',
          reason,
        }).then((r) => {
          if (!('data' in r) || !r.data) return;
          const done = suspend ? `Đã tạm ngừng ${name}.` : `${name} đã hoạt động lại.`;
          onDone(
            r.data.warnings?.length
              ? { tone: 'warn', text: `${done} ${availabilityWarning(r.data.warnings)}` }
              : { tone: 'ok', text: done },
          );
          onClose();
        })
      }
    />
  );
}

function Info({ cp, c }: { cp: OperatorChargePointDetail; c: ConnectorLive }) {
  const [opLabel, opTone] = OPERATIONAL[c.operational_status ?? 'operative'];
  const rows: [string, React.ReactNode][] = [
    ['Số súng', String(c.connector_no)],
    ['Nhãn', gunLetter(c.connector_no)],
    ['Loại đầu nối', c.connector_type ? CONNECTOR_LABEL[c.connector_type] : '—'],
    ['Công suất tối đa', c.max_power_kw ? `${c.max_power_kw} kW` : '—'],
    [
      'Trạng thái OCPP',
      <StatusBadge key="ocpp" tone={connectorTone(c)} title={c.status}>
        {c.status_quality === 'offline' ? 'Mất kết nối' : statusLabel(c.status)}
        {c.status === 'Faulted' && c.error_code ? ` · ${c.error_code}` : ''}
      </StatusBadge>,
    ],
    ['Cập nhật lúc', when(c.status_updated_at)],
    [
      'Trạng thái vận hành',
      <StatusBadge key="op" tone={opTone}>
        {opLabel}
      </StatusBadge>,
    ],
    ['Phiên đang chạy', c.active_session_id ?? 'Không có'],
  ];
  return (
    <Group align="flex-start" gap="xl" wrap="wrap">
      <dl className="info-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {cp.display_code ? (
        <ConnectorQr code={cp.display_code} gun={c.connector_no} />
      ) : (
        <Text size="sm" c="dimmed">
          Chưa có mã QR: trụ được cấp mã in khi kích hoạt.
        </Text>
      )}
    </Group>
  );
}

export function ConnectorDrawer({
  scope,
  cp,
  connector,
  canOperate,
  canEditSpecs,
  onClose,
}: {
  scope: DetailScope;
  cp: OperatorChargePointDetail;
  connector: ConnectorLive;
  /** Operator of the site (T227): suspend / resume. */
  canOperate: boolean;
  /** Operator manager: edit the connector's specs. */
  canEditSpecs: boolean;
  onClose: () => void;
}) {
  const [operating, setOperating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const offline = !cp.is_online || connector.status_quality === 'offline';
  const suspended = connector.operational_status === 'suspended';
  const id = connector.connector_id;
  return (
    <Drawer
      opened
      onClose={onClose}
      position="right"
      size={760}
      title={`${gunName(connector)} · số ${connector.connector_no} · ${cp.display_code ?? cp.serial_number}`}
      closeButtonProps={{ 'aria-label': 'Đóng chi tiết súng' }}
      classNames={{ title: 'sheet-title' }}
    >
      <Stack gap="md">
        {canOperate && (
          <Group gap="sm">
            <Button
              variant={suspended ? 'filled' : 'default'}
              color={suspended ? undefined : 'danger'}
              leftSection={
                suspended ? (
                  <IconPlayerPlay size={16} aria-hidden="true" />
                ) : (
                  <IconPlayerPause size={16} aria-hidden="true" />
                )
              }
              disabled={cp.lifecycle !== 'in_service'}
              onClick={() => {
                setNote(null);
                setOperating(true);
              }}
            >
              {suspended ? 'Hoạt động lại' : 'Tạm ngừng súng'}
            </Button>
            {canEditSpecs && (
              <Button
                variant="default"
                leftSection={<IconAdjustments size={16} aria-hidden="true" />}
                onClick={() => setEditing(true)}
              >
                Sửa thông số súng
              </Button>
            )}
          </Group>
        )}
        {note && <Notice tone={note.tone}>{note.text}</Notice>}
        <DetailTabs
          label="Chi tiết súng"
          param="gun_tab"
          tabs={[
            { value: 'info', label: 'Thông tin', content: <Info cp={cp} c={connector} /> },
            {
              value: 'status',
              label: 'Lịch sử trạng thái',
              content: <ConnectorStatusHistory scope={scope} id={id} />,
            },
            {
              value: 'sessions',
              label: 'Phiên sạc',
              content: <ChargePointSessions scope={scope} chargePointId={cp.id} connectorId={id} />,
            },
            {
              value: 'reports',
              label: 'Báo lỗi',
              content: <ConnectorFaultReports scope={scope} id={id} />,
            },
            {
              value: 'operations',
              label: 'Lịch sử vận hành',
              content: <ConnectorAdminHistory scope={scope} id={id} />,
            },
          ]}
        />
      </Stack>
      {operating && (
        <OperationDialog
          connector={connector}
          offline={offline}
          onClose={() => setOperating(false)}
          onDone={setNote}
        />
      )}
      {editing && (
        <SpecsDialog cp={cp} only={connector.connector_no} onClose={() => setEditing(false)} />
      )}
    </Drawer>
  );
}
