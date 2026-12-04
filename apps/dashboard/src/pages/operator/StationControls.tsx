/**
 * "Lệnh" tab of the charge point page (FR-10, Operator only). Three command buttons; each opens a
 * popup: "Bắt đầu sạc hộ" a form (driver autosuggest, vehicle, connector, energy), "Dừng sạc" the
 * connector to stop. Their "Tiếp tục" opens the confirmation as a second layer above the form, which
 * stays open with its values; "Khởi động lại trụ" has no form, only the confirmation. A button that
 * cannot be used now is disabled and says why.
 */
import { gunLabel } from '../../features/chargePoints/connectorPolicy';
import { Button, Group, Modal, NumberInput, Select, Stack, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState, type ReactNode } from 'react';
import type { RemoteStartDriver } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FieldError } from '../../components/Field';
import {
  errorMessage,
  useOperatorCommandMutation,
  useRemoteStartDriversQuery,
} from '../../core/api/api';
import { Notice, type Note } from '../../ui/Notice';
import { SearchPicker } from '../../ui/SearchPicker';

const commandLabels: Record<string, string> = {
  sent: 'Đã gửi yêu cầu',
  accepted: 'Trụ đã nhận lệnh',
  rejected: 'Trụ từ chối lệnh',
  timeout: 'Chưa có phản hồi từ trụ',
  failed: 'Gửi lệnh thất bại',
  unknown: 'Chưa xác định kết quả',
  pending: 'Đang chờ trụ',
  active: 'Phiên đã bắt đầu',
  effect: 'Phiên đã bắt đầu',
  accepted_waiting: 'Trụ đã nhận yêu cầu, đang chờ phiên bắt đầu',
  credit_unavailable: 'Tín dụng tài xế chưa sẵn sàng',
  topup_required: 'Tài xế cần nạp thêm tín dụng',
  connector_unavailable: 'Súng chưa sẵn sàng',
};

type Gun = {
  connector_id: string;
  connector_no: number;
  active_session_id: string | null;
  status: string | null;
};
type Action = 'start' | 'stop' | 'reset';
/** A command ready to send: what the confirmation says and the request body. */
type Pending = { action: Action; body: Record<string, unknown>; title: string; text: string };

/** Above the form modal (Mantine's default is 200). */
const CONFIRM_Z = 300;

export function StationControls({
  id,
  online,
  guns,
}: {
  id: string;
  online: boolean;
  guns: Gun[];
}) {
  const [form, setForm] = useState<'start' | 'stop' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState<Note>(null);
  const free = guns.filter((g) => g.status === 'Available' && !g.active_session_id);
  const charging = guns.filter((g) => g.active_session_id);
  const why = {
    start: !online
      ? 'Trụ đang mất kết nối'
      : free.length === 0
        ? 'Không có súng nào đang rảnh'
        : undefined,
    stop: !online
      ? 'Trụ đang mất kết nối'
      : charging.length === 0
        ? 'Không có súng nào đang sạc'
        : undefined,
    reset: !online
      ? 'Trụ đang mất kết nối'
      : charging.length > 0
        ? 'Trụ đang có phiên sạc, dừng phiên trước khi khởi động lại'
        : undefined,
  };
  const open = (f: 'start' | 'stop') => {
    setNote(null);
    setForm(f);
  };
  const done = (text: string) => {
    setPending(null);
    setForm(null);
    setNote({ tone: 'ok', text });
  };

  return (
    <Stack gap="md">
      <Group gap="sm" wrap="wrap">
        <Button disabled={!!why.start} title={why.start} onClick={() => open('start')}>
          Bắt đầu sạc hộ
        </Button>
        <Button
          color="danger"
          variant="light"
          disabled={!!why.stop}
          title={why.stop}
          onClick={() => open('stop')}
        >
          Dừng sạc
        </Button>
        <Button
          variant="default"
          disabled={!!why.reset}
          title={why.reset}
          onClick={() => {
            setNote(null);
            setPending({
              action: 'reset',
              body: {},
              title: 'Khởi động lại trụ?',
              text: 'Gửi lệnh khởi động lại phần mềm trụ từ xa. Để theo dõi kết quả xử lý một sự cố, gửi lệnh từ mục Cảnh báo sự cố.',
            });
          }}
        >
          Khởi động lại trụ
        </Button>
      </Group>
      {note && (
        <Notice tone={note.tone} role="status">
          {note.text}
        </Notice>
      )}
      {form === 'start' && (
        <StartForm
          id={id}
          guns={free}
          confirming={!!pending}
          onCancel={() => setForm(null)}
          onNext={setPending}
        />
      )}
      {form === 'stop' && (
        <StopForm
          guns={charging}
          confirming={!!pending}
          onCancel={() => setForm(null)}
          onNext={setPending}
        />
      )}
      {pending && (
        <SendCommand
          key={pending.action + pending.title}
          id={id}
          pending={pending}
          onCancel={() => setPending(null)}
          onDone={done}
        />
      )}
    </Stack>
  );
}

/** The popup of a command form; quiet (no Escape, no focus trap) while its confirmation is open. */
function FormModal({
  title,
  confirming,
  onCancel,
  children,
}: {
  title: string;
  confirming: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <Modal
      opened
      onClose={onCancel}
      title={title}
      size={520}
      closeOnEscape={!confirming}
      closeOnClickOutside={!confirming}
      trapFocus={!confirming}
      classNames={{ title: 'dialog-title', body: 'dialog-body' }}
    >
      {children}
    </Modal>
  );
}

function Footer({ onCancel, next }: { onCancel: () => void; next: (() => void) | null }) {
  return (
    <Group justify="flex-end" gap="sm" mt="xs">
      <Button variant="subtle" color="slate" onClick={onCancel}>
        Huỷ
      </Button>
      <Button disabled={!next} onClick={() => next?.()}>
        Tiếp tục
      </Button>
    </Group>
  );
}

function StartForm({
  id,
  guns,
  confirming,
  onCancel,
  onNext,
}: {
  id: string;
  guns: Gun[];
  confirming: boolean;
  onCancel: () => void;
  onNext: (p: Pending) => void;
}) {
  const [driver, setDriver] = useState<RemoteStartDriver | null>(null);
  const [search, setSearch] = useState('');
  const [query] = useDebouncedValue(search.trim(), 300);
  const skip = query.length < 2 || query !== search.trim();
  const found = useRemoteStartDriversQuery(
    { id, query },
    { skip, refetchOnMountOrArgChange: true },
  );
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [gunId, setGunId] = useState<string | null>(
    guns.length === 1 ? guns[0]!.connector_id : null,
  );
  const [energy, setEnergy] = useState<number | string>(10);
  const vehicle = driver?.vehicles.find((v) => v.vehicle_id === vehicleId);
  const gun = guns.find((g) => g.connector_id === gunId);
  const kwh = Number(energy);
  const ready = driver && vehicle && gun && kwh > 0;

  return (
    <FormModal title="Bắt đầu sạc hộ" confirming={confirming} onCancel={onCancel}>
      <Stack gap="md">
        <SearchPicker
          label="Tài xế"
          value={driver}
          onChange={(d) => {
            setDriver(d);
            // Default vehicle first in the answer.
            setVehicleId(d?.vehicles[0]?.vehicle_id ?? null);
          }}
          query={search}
          onQuery={setSearch}
          results={{
            items: skip || found.isFetching ? undefined : found.currentData?.items,
            loading: !skip && found.isFetching,
            error: found.isError ? errorMessage(found.error) : undefined,
          }}
          itemKey={(d) => d.driver_id}
          renderItem={(d) => (
            <>
              <b>{d.full_name}</b> · {d.email}
            </>
          )}
          placeholder="Email / SĐT / biển số / UID đầy đủ, hoặc một phần họ tên (ít nhất 2 ký tự)"
          emptyText="Không tìm thấy tài xế đang hoạt động có xe. Email / SĐT phải nhập chính xác."
          resultsLabel="Kết quả tìm tài xế"
          maxLength={254}
        />
        {driver &&
          (driver.vehicles.length > 1 ? (
            <Select
              label="Xe"
              value={vehicleId}
              onChange={setVehicleId}
              allowDeselect={false}
              data={driver.vehicles.map((v) => ({
                value: v.vehicle_id,
                label: `${v.model_name} · ${v.plate_number}${v.is_default ? ' (mặc định)' : ''}`,
              }))}
            />
          ) : (
            vehicle && (
              <Text size="sm">
                Xe: {vehicle.model_name} · {vehicle.plate_number}
              </Text>
            )
          ))}
        <Select
          label="Súng"
          value={gunId}
          onChange={setGunId}
          allowDeselect={false}
          placeholder="Chọn súng đang rảnh"
          data={guns.map((g) => ({
            value: g.connector_id,
            label: `Súng ${gunLabel(g.connector_no)}`,
          }))}
        />
        <NumberInput
          label="Điện năng mục tiêu (kWh)"
          value={energy}
          onChange={setEnergy}
          min={0.001}
          decimalScale={3}
        />
        <Footer
          onCancel={onCancel}
          next={
            ready
              ? () =>
                  onNext({
                    action: 'start',
                    body: {
                      driver_id: Number(driver.driver_id),
                      vehicle_id: Number(vehicle.vehicle_id),
                      connector_id: Number(gun.connector_id),
                      energy_limit_wh: Math.round(kwh * 1000),
                    },
                    title: 'Bắt đầu sạc hộ?',
                    text: `Sạc ${kwh} kWh ở súng ${gunLabel(gun.connector_no)} cho ${driver.full_name} · ${vehicle.plate_number}. Hệ thống sẽ giữ tín dụng của tài xế.`,
                  })
              : null
          }
        />
      </Stack>
    </FormModal>
  );
}

function StopForm({
  guns,
  confirming,
  onCancel,
  onNext,
}: {
  guns: Gun[];
  confirming: boolean;
  onCancel: () => void;
  onNext: (p: Pending) => void;
}) {
  const [gunId, setGunId] = useState<string | null>(
    guns.length === 1 ? guns[0]!.connector_id : null,
  );
  const gun = guns.find((g) => g.connector_id === gunId);
  return (
    <FormModal title="Dừng sạc" confirming={confirming} onCancel={onCancel}>
      <Stack gap="md">
        <Select
          label="Súng đang sạc"
          value={gunId}
          onChange={setGunId}
          allowDeselect={false}
          data={guns.map((g) => ({
            value: g.connector_id,
            label: `Súng ${gunLabel(g.connector_no)} · phiên #${g.active_session_id}`,
          }))}
        />
        <Footer
          onCancel={onCancel}
          next={
            gun
              ? () =>
                  onNext({
                    action: 'stop',
                    body: { session_id: gun.active_session_id },
                    title: `Dừng phiên #${gun.active_session_id}?`,
                    text: `Gửi lệnh dừng tới súng ${gunLabel(gun.connector_no)}. Phiên chỉ kết thúc khi trụ báo kết thúc.`,
                  })
              : null
          }
        />
      </Stack>
    </FormModal>
  );
}

/** The confirmation layer: sends once per opening (same request_id on a retry). */
function SendCommand({
  id,
  pending,
  onCancel,
  onDone,
}: {
  id: string;
  pending: Pending;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const [command, { isLoading }] = useOperatorCommandMutation();
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string>();
  async function send() {
    setError(undefined);
    const res = await command({
      id,
      action: pending.action,
      body: { ...pending.body, request_id: requestId },
    });
    if ('error' in res)
      return setError(
        'Gửi lệnh chưa thành công. Kiểm tra kết nối, tín dụng và trạng thái trụ trước khi thử lại.',
      );
    const status = res.data.outcome ?? res.data.status ?? 'unknown';
    onDone(commandLabels[status] ?? 'Kết quả từ trụ: ' + status);
  }
  return (
    <ConfirmDialog
      title={pending.title}
      confirmLabel={
        pending.action === 'start'
          ? 'Bắt đầu sạc'
          : pending.action === 'stop'
            ? 'Dừng sạc'
            : 'Khởi động lại'
      }
      danger={pending.action !== 'start'}
      busy={isLoading}
      zIndex={CONFIRM_Z}
      onCancel={onCancel}
      onConfirm={() => void send()}
    >
      <p>{pending.text}</p>
      <FieldError message={error} />
    </ConfirmDialog>
  );
}
