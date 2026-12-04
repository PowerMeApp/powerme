/**
 * Create or edit one vehicle model (QA-24). React Hook Form + Zod (D43): errors in red under each
 * field; a missing source link goes under the link, a duplicate brand + name under the name. Editing
 * sends only the fields that changed; nothing changed = just close.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { SimpleGrid } from '@mantine/core';
import { useForm } from 'react-hook-form';
import type { AdminVehicleModel, SpecSource } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useCreateVehicleModelMutation,
  useUpdateVehicleModelMutation,
  type ApiError,
} from '../../core/api/api';
import { CONNECTOR_TYPES } from '../chargePoints/onboardSchema';
import { CONNECTOR_LABEL, SOURCE_LABEL, SOURCE_NEEDS_URL, vehicleModelError } from './format';
import {
  changedFields,
  EMPTY_FORM,
  formOf,
  inputOf,
  MAX_NOTE,
  MAX_URL,
  SPEC_SOURCES,
  vehicleModelSchema,
  type VehicleModelForm,
  type VehicleModelValues,
} from './schema';

export function VehicleModelDialog({
  model,
  onDone,
  onCancel,
  onStale,
}: {
  /** Edit this one; undefined = create. */
  model?: AdminVehicleModel;
  onDone: (text: string | null) => void;
  onCancel: () => void;
  /** The model is gone (404): reload the list. */
  onStale?: () => void;
}) {
  const [create, c] = useCreateVehicleModelMutation();
  const [update, u] = useUpdateVehicleModelMutation();
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<VehicleModelForm, unknown, VehicleModelValues>({
    resolver: zodResolver(vehicleModelSchema),
    mode: 'onTouched',
    defaultValues: model ? formOf(model) : EMPTY_FORM,
  });
  const needsUrl = SOURCE_NEEDS_URL.has(watch('spec_source') as SpecSource);

  async function onValid(v: VehicleModelValues) {
    const body = inputOf(v);
    const name = `${body.brand} ${body.model_name}`;
    let res;
    if (model) {
      const patch = changedFields(model, body);
      if (Object.keys(patch).length === 0) return onDone(null);
      res = await update({ id: model.vehicle_model_id, ...patch });
    } else res = await create(body);
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      if (code === 'vehicle_model_not_found') onStale?.();
      return setError(
        code === 'source_url_required'
          ? 'spec_source_url'
          : code === 'vehicle_model_exists'
            ? 'model_name'
            : 'root.server',
        { type: 'server', message: vehicleModelError(res.error) },
      );
    }
    onDone(model ? `Đã cập nhật mẫu xe ${name}` : `Đã thêm mẫu xe ${name}`);
  }

  return (
    <ConfirmDialog
      title={model ? `Sửa mẫu xe ${model.brand} ${model.model_name}` : 'Thêm mẫu xe'}
      confirmLabel={model ? 'Lưu' : 'Thêm'}
      size={600}
      busy={c.isLoading || u.isLoading || isSubmitting}
      onCancel={onCancel}
      onConfirm={() => void handleSubmit(onValid)()}
    >
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Field label="Hãng xe" error={errors.brand?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('brand')}
              className="input"
              maxLength={70}
              placeholder="VD: VinFast"
            />
          )}
        </Field>
        <Field label="Tên mẫu xe" error={errors.model_name?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('model_name')}
              className="input"
              maxLength={90}
              placeholder="VD: VF 8 Plus"
            />
          )}
        </Field>
        <Field label="Đầu nối" error={errors.connector_type?.message}>
          {(a11y) => (
            <select {...a11y} {...register('connector_type')} className="input">
              {CONNECTOR_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CONNECTOR_LABEL[t]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Dung lượng pin (kWh)" error={errors.battery_capacity_kwh?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('battery_capacity_kwh')}
              className="input"
              inputMode="decimal"
            />
          )}
        </Field>
        <Field label="Tầm đi (km)" error={errors.rated_range_km?.message}>
          {(a11y) => (
            <input
              {...a11y}
              {...register('rated_range_km')}
              className="input"
              inputMode="numeric"
            />
          )}
        </Field>
        <Field label="Công suất DC tối đa (kW)" error={errors.max_dc_kw?.message}>
          {(a11y) => (
            <input {...a11y} {...register('max_dc_kw')} className="input" inputMode="decimal" />
          )}
        </Field>
        <Field label="Công suất AC tối đa (kW)" error={errors.max_ac_kw?.message}>
          {(a11y) => (
            <input {...a11y} {...register('max_ac_kw')} className="input" inputMode="decimal" />
          )}
        </Field>
      </SimpleGrid>
      <Field label="Nguồn thông số" error={errors.spec_source?.message}>
        {(a11y) => (
          <select {...a11y} {...register('spec_source')} className="input">
            {SPEC_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label={needsUrl ? 'Link nguồn' : 'Link nguồn (tuỳ chọn)'}
        error={errors.spec_source_url?.message}
      >
        {(a11y) => (
          <input
            {...a11y}
            {...register('spec_source_url')}
            className="input"
            type="url"
            maxLength={MAX_URL + 10}
            placeholder="https://"
          />
        )}
      </Field>
      <Field label="Ghi chú nguồn (tuỳ chọn)" error={errors.spec_source_note?.message}>
        {(a11y) => (
          <textarea
            {...a11y}
            {...register('spec_source_note')}
            className="input"
            rows={2}
            maxLength={MAX_NOTE + 10}
          />
        )}
      </Field>

      <label className="field-check">
        <input type="checkbox" {...register('is_active')} /> Hiện trong danh sách chọn xe
      </label>
      <FieldError message={errors.root?.server?.message} />
    </ConfirmDialog>
  );
}
