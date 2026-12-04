/**
 * QA-23 — "Sửa thông số" trên màn chi tiết trụ (màn 20), chỉ cho quản lý của đơn vị vận hành:
 * công suất trụ, loại đầu nối và công suất từng súng. Chỉ đổi dữ liệu trong CSMS (app tài xế lọc
 * cổng và ước tính theo số này), không gửi lệnh nào xuống trụ.
 *
 * Trụ theo danh mục model: công suất trụ và loại đầu nối khoá theo model, chỉ hạ được kW từng súng.
 * Trụ đang có phiên sạc: không lưu được (CSMS trả 409), nút Lưu tắt sẵn.
 * T227: lý do bắt buộc (ghi vào lịch sử vận hành của súng); mở từ drawer súng thì chỉ hiện súng đó
 * (`only`), các súng khác giữ nguyên giá trị.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, Modal, Stack } from '@mantine/core';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import type { ConnectorType, OperatorChargePointDetail } from '@powerme/shared';
import { Field, FieldError } from '../../components/Field';
import { errorMessage, useUpdateChargePointSpecsMutation, type ApiError } from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { CONNECTOR_LABEL, CONNECTOR_TYPES, optionalKw } from './onboardSchema';

/** Tiếng Việt cho từng lỗi của CSMS; không bao giờ hiện mã lỗi thô. */
export function specsError(err: unknown): string {
  const e = err as Partial<ApiError> | undefined;
  switch (e?.code) {
    case 'manager_only':
      return 'Chỉ quản lý của đơn vị được sửa thông số trụ';
    case 'session_in_progress':
      return 'Trụ đang có phiên sạc chưa kết thúc. Chờ phiên xong rồi sửa.';
    case 'model_mismatch':
      return 'Trụ theo model: không đổi được công suất trụ hay loại đầu nối';
    case 'invalid_lifecycle':
      return 'Trụ ở trạng thái này không sửa được thông số';
    case 'charge_point_not_found':
      return 'Không tìm thấy trụ sạc này';
  }
  return errorMessage(err);
}

const schema = z
  .object({
    reason: z.string().trim().min(1, 'Nhập lý do thay đổi').max(500, 'Lý do tối đa 500 ký tự'),
    rated_power_kw: optionalKw('Công suất phải lớn hơn 0 kW'),
    connectors: z.array(
      z.object({
        connector_no: z.union([z.literal(1), z.literal(2)]),
        connector_type: z.enum(CONNECTOR_TYPES),
        max_power_kw: optionalKw('Công suất phải lớn hơn 0 kW'),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    const rated = v.rated_power_kw.trim() === '' ? null : Number(v.rated_power_kw);
    v.connectors.forEach((c, i) => {
      const kw = c.max_power_kw.trim() === '' ? null : Number(c.max_power_kw);
      if (rated !== null && kw !== null && kw > rated)
        ctx.addIssue({
          code: 'custom',
          path: ['connectors', i, 'max_power_kw'],
          message: `Không vượt công suất trụ (${rated} kW)`,
        });
    });
  });
type Form = z.input<typeof schema>;
type Values = z.output<typeof schema>;

const toKw = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 100) / 100);

export function SpecsDialog({
  cp,
  only,
  onClose,
}: {
  cp: OperatorChargePointDetail;
  /** connector_no: show only this connector's fields (opened from the connector drawer). */
  only?: number;
  onClose: () => void;
}) {
  const [save, { error, isLoading }] = useUpdateChargePointSpecsMutation();
  const catalog = cp.catalog_model_code ?? null;
  const busy = cp.connectors.some((c) => c.active_session_id);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Form, unknown, Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      reason: '',
      rated_power_kw: cp.rated_power_kw == null ? '' : String(cp.rated_power_kw),
      connectors: cp.connectors.map((c) => ({
        connector_no: c.connector_no as 1 | 2,
        connector_type: (c.connector_type ?? 'ccs2') as ConnectorType,
        max_power_kw: c.max_power_kw == null ? '' : String(c.max_power_kw),
      })),
    },
  });

  const submit = handleSubmit(async (v) => {
    const r = await save({
      id: cp.id,
      body: {
        reason: v.reason,
        // Trụ theo model: không gửi kW trụ (model quyết định).
        ...(catalog ? {} : { rated_power_kw: toKw(v.rated_power_kw) }),
        connectors: v.connectors.map((c) => ({
          connector_no: c.connector_no,
          connector_type: c.connector_type,
          max_power_kw: toKw(c.max_power_kw),
        })),
      },
    });
    if (!('error' in r)) onClose();
  });

  return (
    <Modal
      opened
      onClose={onClose}
      title={`Sửa thông số trụ ${cp.display_code ?? cp.serial_number}`}
      size={560}
      closeOnEscape={!isLoading}
      closeOnClickOutside={!isLoading}
      classNames={{ title: 'dialog-title', body: 'dialog-body' }}
    >
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Stack gap="md">
          <p className="muted small">
            Chỉ đổi thông số trong hệ thống: app tài xế lọc cổng hợp xe và ước tính thời gian, chi
            phí theo các số này. Không gửi lệnh nào xuống trụ.
          </p>
          {catalog && (
            <Notice tone="info" role="note">
              Trụ theo model {catalog}: công suất trụ và loại đầu nối cố định theo model, chỉ hạ
              được công suất từng súng.
            </Notice>
          )}
          {busy && (
            <Notice tone="warn" role="note">
              Trụ đang có phiên sạc. Chờ phiên kết thúc rồi sửa.
            </Notice>
          )}
          {only === undefined && (
            <Field label="Công suất trụ (kW)" error={errors.rated_power_kw?.message}>
              {(a11y) => (
                <input
                  {...a11y}
                  {...register('rated_power_kw')}
                  className="input"
                  inputMode="decimal"
                  disabled={!!catalog}
                />
              )}
            </Field>
          )}
          <fieldset className="connectors">
            <legend>Súng</legend>
            {cp.connectors.map((c, i) =>
              only !== undefined && c.connector_no !== only ? null : (
                <div key={c.connector_no} className="connector-row">
                  <span>Súng {c.connector_no}</span>
                  <Field label={`Loại súng ${c.connector_no}`}>
                    {(a11y) => (
                      <select
                        {...a11y}
                        {...register(`connectors.${i}.connector_type`)}
                        className="input"
                        disabled={!!catalog}
                      >
                        {CONNECTOR_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {CONNECTOR_LABEL[t]}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field
                    label={`Công suất súng ${c.connector_no} (kW)`}
                    error={errors.connectors?.[i]?.max_power_kw?.message}
                  >
                    {(a11y) => (
                      <input
                        {...a11y}
                        {...register(`connectors.${i}.max_power_kw`)}
                        className="input"
                        inputMode="decimal"
                      />
                    )}
                  </Field>
                </div>
              ),
            )}
          </fieldset>
          <Field label="Lý do thay đổi (bắt buộc)" error={errors.reason?.message}>
            {(a11y) => (
              <textarea {...a11y} {...register('reason')} className="input" rows={3} required />
            )}
          </Field>
          {error && <FieldError message={specsError(error)} />}
          <Group justify="flex-end" gap="sm">
            <Button variant="subtle" color="slate" disabled={isLoading} onClick={onClose}>
              Huỷ
            </Button>
            <Button type="submit" disabled={isLoading || busy}>
              {isLoading ? 'Đang lưu…' : 'Lưu thông số'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
