import { useState } from 'react';
import {
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useOperatorCommandMutation, useOperatorDriverLookupMutation } from '../../core/api/api';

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
export function StationControls({
  id,
  online,
  guns,
}: {
  id: string;
  online: boolean;
  guns: Gun[];
}) {
  const [email, setEmail] = useState('');
  const [lookup, found] = useOperatorDriverLookupMutation();
  const [vehicleId, selectVehicle] = useState<string | null>(null);
  const [gunId, selectGun] = useState<string | null>(null);
  const [energy, setEnergy] = useState<number | string>(1);
  const [command, request] = useOperatorCommandMutation();
  const [notice, setNotice] = useState('');
  const vehicle = found.data?.vehicles.find((v) => v.vehicle_id === vehicleId);
  const gun = guns.find((c) => c.connector_id === gunId);
  const [pending, setPending] = useState<{
    action: 'reset' | 'stop' | 'start';
    body: Record<string, unknown>;
    label: string;
  } | null>(null);
  const prepare = (
    action: 'reset' | 'stop' | 'start',
    body: Record<string, unknown>,
    label: string,
  ) => {
    setNotice('');
    setPending({ action, body: { ...body, request_id: crypto.randomUUID() }, label });
  };
  const send = async () => {
    if (!pending) return;
    try {
      const result = await command({ id, action: pending.action, body: pending.body }).unwrap();
      const status = result.outcome ?? result.status ?? 'unknown';
      setNotice(commandLabels[status] ?? 'Kết quả từ trụ: ' + status);
      setPending(null);
    } catch {
      setNotice(
        'Gửi lệnh chưa thành công. Kiểm tra kết nối, tín dụng và trạng thái trụ trước khi thử lại.',
      );
    }
  };
  return (
    <Card component="section">
      <Stack gap="md">
        <Title order={2} className="section-title">
          Điều khiển từ xa
        </Title>
        {pending ? (
          <Stack gap="sm">
            <Text>{pending.label}</Text>
            <Group gap="sm">
              <Button disabled={!online} loading={request.isLoading} onClick={send}>
                Xác nhận
              </Button>
              <Button
                disabled={request.isLoading}
                variant="default"
                onClick={() => setPending(null)}
              >
                Hủy
              </Button>
            </Group>
          </Stack>
        ) : (
          <>
            <Stack gap="xs">
              <Group gap="sm" align="flex-end" wrap="wrap">
                <TextInput
                  label="Email tài xế"
                  value={email}
                  style={{ flex: '1 1 260px', maxWidth: 420 }}
                  onChange={(e) => {
                    setEmail(e.currentTarget.value);
                    found.reset();
                    selectVehicle(null);
                  }}
                />
                <Button
                  disabled={!email.trim()}
                  loading={found.isLoading}
                  onClick={() => {
                    selectVehicle(null);
                    void lookup({ id, email: email.trim() });
                  }}
                >
                  Tìm tài xế
                </Button>
              </Group>
              {found.isError && (
                <Text size="sm" c="dimmed">
                  Chưa tra cứu được tài xế.
                </Text>
              )}
              {found.data && !found.data.vehicles.length && (
                <Text size="sm" c="dimmed">
                  Không tìm thấy tài xế có xe đang sử dụng.
                </Text>
              )}
            </Stack>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md" verticalSpacing="md">
              <Select
                label="Tài xế và xe"
                value={vehicleId}
                onChange={selectVehicle}
                data={(found.data?.vehicles ?? []).map((v) => ({
                  value: v.vehicle_id,
                  label: v.full_name + ' · ' + v.model_name + ' · ' + v.plate_number,
                }))}
              />
              <Select
                label="Chọn súng"
                value={gunId}
                onChange={selectGun}
                data={guns.map((c) => ({ value: c.connector_id, label: 'Súng ' + c.connector_no }))}
              />
              <NumberInput
                label="Điện năng mục tiêu (kWh)"
                value={energy}
                onChange={setEnergy}
                min={0.001}
                decimalScale={3}
              />
            </SimpleGrid>
            <Divider />
            <Group gap="sm" wrap="wrap">
              <Button
                disabled={
                  !online || !vehicle || !gun || gun.status !== 'Available' || Number(energy) <= 0
                }
                onClick={() => {
                  if (vehicle && gun)
                    prepare(
                      'start',
                      {
                        driver_id: Number(vehicle.driver_id),
                        vehicle_id: Number(vehicle.vehicle_id),
                        connector_id: Number(gun.connector_id),
                        energy_limit_wh: Math.round(Number(energy) * 1000),
                      },
                      `Bắt đầu sạc ${energy} kWh ở súng ${gun.connector_no} cho ${vehicle.full_name} · ${vehicle.plate_number}? Hệ thống sẽ giữ tín dụng của tài xế.`,
                    );
                }}
              >
                Bắt đầu sạc hộ
              </Button>
              <Button
                disabled={!online || !gun?.active_session_id}
                onClick={() =>
                  gun &&
                  prepare(
                    'stop',
                    { session_id: gun.active_session_id },
                    'Dừng phiên ' + gun.active_session_id + ' ở súng ' + gun.connector_no + '?',
                  )
                }
              >
                Dừng sạc
              </Button>
              <Button
                variant="default"
                disabled={!online || guns.some((c) => c.active_session_id)}
                onClick={() => prepare('reset', {}, 'Khởi động lại toàn bộ trụ?')}
              >
                Khởi động lại trụ
              </Button>
            </Group>
          </>
        )}
        <Text role="status">{notice}</Text>
      </Stack>
    </Card>
  );
}
