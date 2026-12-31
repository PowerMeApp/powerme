/**
 * Create or edit one charge point model (T173). React Hook Form + Zod (D43): errors in red under each
 * field. Guns are 1–8 rows of type + current; each row has its own delete button (not on the last
 * one left), "Thêm súng" sits under the list, and the labels A, B, C… follow the position. A model that charge points already use only changes
 * "Hiện khi đăng ký trụ" and the extras; the other fields are read-only, as the CSMS enforces.
 * Editing sends only the fields that changed; nothing changed = just close.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { ActionIcon, Button, Group, SimpleGrid } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useFieldArray, useForm } from 'react-hook-form';
import type { AdminChargePointModel } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError, type FieldA11y } from '../../components/Field';
import {
  useCreateChargePointModelMutation,
  useUpdateChargePointModelMutation,
  type ApiError,
} from '../../core/api/api';
import { gunLabel, MAX_CONNECTORS_PER_CP } from '../chargePoints/connectorPolicy';
import { CONNECTOR_TYPES } from '../chargePoints/onboardSchema';
import { CONNECTOR_LABEL } from '../vehicleModels/format';
import { modelError } from './format';
import {
  changedModelFields,
  EMPTY_MODEL,
  MAX_SPECS,
  modelFormOf,
  modelInputOf,
  modelSchema,
  type ModelForm,
  type ModelValues,
} from './schema';

export function ModelDialog({
  model,
  onDone,
  onCancel,
  onStale,
}: {
  /** Edit this one; undefined = create. */
  model?: AdminChargePointModel;
  onDone: (text: string | null) => void;
  onCancel: () => void;
  /** The model is gone (404): reload the list. */
  onStale?: () => void;
}) {
  const [create, c] = useCreateChargePointModelMutation();
  const [update, u] = useUpdateChargePointModelMutation();
  const locked = !!model && model.in_use > 0;
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ModelForm, unknown, ModelValues>({
    resolver: zodResolver(modelSchema),
    mode: 'onTouched',
    defaultValues: model ? modelFormOf(model) : EMPTY_MODEL,
  });
  const guns = useFieldArray({ control, name: 'guns' });

  async function onValid(v: ModelValues) {
    const body = modelInputOf(v);
    let res;
    if (model) {
      const patch = changedModelFields(model, body);
      if (Object.keys(patch).length === 0) return onDone(null);
      res = await update({ id: model.id, ...patch });
    } else res = await create(body);
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      if (code === 'model_not_found') onStale?.();
      return setError(code === 'model_code_taken' ? 'code' : 'root.server', {
        type: 'server',
        message: modelError(res.error),
      });
    }
    onDone(model ? `Đã cập nhật model ${body.code}` : `Đã thêm model ${body.code}`);
  }

  const text =
    (name: 'code' | 'vendor' | 'series' | 'display_prefix', max: number, ph: string) =>
    (a11y: FieldA11y) => (
      <input
        {...a11y}
        {...register(name)}
        className="input"
        maxLength={max}
        placeholder={ph}
        readOnly={locked}
      />
    );

  return (
    <ConfirmDialog
      title={model ? `Sửa model ${model.code}` : 'Thêm model trụ'}
      confirmLabel={model ? 'Lưu' : 'Thêm'}
      size={640}
      busy={c.isLoading || u.isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      {locked && (
        <p className="muted small">
          {model.in_use} trụ đang dùng model này, nên chỉ đổi được ẩn/hiện và thông số thêm.
        </p>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Field label="Mã model" error={errors.code?.message}>
          {text('code', 20, 'VD: RHDC120K-YJ-EU')}
        </Field>
        <Field label="Hãng" error={errors.vendor?.message}>
          {text('vendor', 20, 'Ruihua')}
        </Field>
        <Field label="Dòng máy" error={errors.series?.message}>
          {text('series', 10, 'VD: YJ-EU')}
        </Field>
        <Field
          label="Tiền tố mã in"
          error={errors.display_prefix?.message}
          hint="Mã in trên trụ: PM-{tiền tố}-{tỉnh}-0001"
        >
          {text('display_prefix', 6, 'VD: YJ')}
        </Field>
        <Field label="Công suất (kW)" error={errors.rated_power_kw?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('rated_power_kw')}
              className="input"
              inputMode="decimal"
              readOnly={locked}
            />
          )}
        </Field>
        <div />
        <Field label="Điện áp thấp nhất (V)" error={errors.min_voltage_v?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('min_voltage_v')}
              className="input"
              inputMode="numeric"
              readOnly={locked}
            />
          )}
        </Field>
        <Field label="Điện áp cao nhất (V)" error={errors.max_voltage_v?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('max_voltage_v')}
              className="input"
              inputMode="numeric"
              readOnly={locked}
            />
          )}
        </Field>
      </SimpleGrid>
      <fieldset className="gun-list" disabled={locked}>
        <legend>Súng sạc</legend>
        {guns.fields.map((g, i) => (
          <Group key={g.id} align="flex-start" gap="sm" wrap="nowrap" className="gun-row">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" style={{ flex: 1 }}>
              <Field label={`Súng ${gunLabel(i + 1)}: loại đầu nối`}>
                {(a11y) => (
                  <select {...a11y} {...register(`guns.${i}.type`)} className="input">
                    {CONNECTOR_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {CONNECTOR_LABEL[t]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label={`Súng ${gunLabel(i + 1)}: dòng tối đa (A)`}
                error={errors.guns?.[i]?.max_current_a?.message}
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    {...register(`guns.${i}.max_current_a`)}
                    className="input"
                    inputMode="numeric"
                  />
                )}
              </Field>
            </SimpleGrid>
            {!locked && guns.fields.length > 1 && (
              <ActionIcon
                variant="subtle"
                color="red"
                className="gun-remove"
                aria-label={`Xóa súng ${gunLabel(i + 1)}`}
                onClick={() => guns.remove(i)}
              >
                <IconTrash size={18} aria-hidden="true" />
              </ActionIcon>
            )}
          </Group>
        ))}
        {!locked && guns.fields.length < MAX_CONNECTORS_PER_CP && (
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            leftSection={<IconPlus size={14} aria-hidden="true" />}
            onClick={() => guns.append({ type: 'ccs2', max_current_a: '' })}
          >
            Thêm súng
          </Button>
        )}
        <FieldError message={errors.guns?.root?.message ?? errors.guns?.message} />
      </fieldset>
      <Field
        label="Thông số thêm (tuỳ chọn)"
        error={errors.specs?.message}
        hint={`Mỗi dòng "Tên: giá trị", tối đa ${MAX_SPECS} dòng. Chỉ để hiển thị.`}
      >
        {(a11y) => (
          <textarea
            {...a11y}
            {...register('specs')}
            className="input"
            rows={3}
            placeholder={'Cấp bảo vệ: IP55\nDây sạc: 5 m'}
          />
        )}
      </Field>
      <label className="field-check">
        <input type="checkbox" {...register('is_active')} /> Hiện khi đăng ký trụ
      </label>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}
