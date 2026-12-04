/**
 * T210c "Tạo biểu giá" / "Sửa biểu giá" / "Nhân bản": a name, the scope (Admin creating: the
 * company default or a site; an Operator account: always its own site) and the bands. React Hook
 * Form + Zod (D43): each problem shows under its own field; a gap or overlap on the row that causes
 * it. A plan that has priced a day keeps its bands (billing history): only its name changes.
 * "Lưu nháp" stores it without touching billing; "Lưu và áp dụng…" stores it, then the page opens
 * the "Đặt làm đang dùng" dialog for it.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, NativeSelect, Text } from '@mantine/core';
import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import type { TariffBand, TariffPeriod, TariffPlanDetail } from '@powerme/shared';
import { Field, FieldError } from '../../components/Field';
import {
  useCreateTariffPlanMutation,
  useListAdminSitesQuery,
  useUpdateTariffPlanMutation,
  type ApiError,
} from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { Sheet } from '../../ui/Sheet';
import { BAND, pricingError } from './format';
import {
  BANDS,
  minutes,
  tariffPlanSchema,
  type TariffPlanForm,
  type TariffPlanValues,
} from './schema';
import type { PricingScope } from './usePricingScope';

const DEFAULT = 'default';
const EMPTY: TariffPeriod[] = [
  { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 0 },
];

export type PlanDialogMode =
  | { kind: 'create'; siteId?: string | null; from?: TariffPlanDetail | null }
  | { kind: 'edit'; plan: TariffPlanDetail };

export function TariffPlanDialog({
  scope,
  mode,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  mode: PlanDialogMode;
  /** `apply`: the user chose "Lưu và áp dụng…". */
  onDone: (plan: TariffPlanDetail, apply: boolean, text: string) => void;
  onCancel: () => void;
}) {
  const editing = mode.kind === 'edit' ? mode.plan : null;
  const source = editing ?? (mode.kind === 'create' ? mode.from : null) ?? null;
  const locked = !!editing?.locked;
  const admin = scope.role === 'admin';
  const sites = useListAdminSitesQuery(
    { ...(scope.operatorId ? { operatorId: scope.operatorId } : {}) },
    { skip: !admin || !!editing },
  );
  const [create, created] = useCreateTariffPlanMutation();
  const [update, updated] = useUpdateTariffPlanMutation();
  const busy = created.isLoading || updated.isLoading;
  const [siteId, setSiteId] = useState(
    mode.kind === 'create' ? (mode.siteId ?? source?.site_id ?? DEFAULT) : DEFAULT,
  );
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<TariffPlanForm, unknown, TariffPlanValues>({
    resolver: zodResolver(tariffPlanSchema),
    mode: 'onTouched',
    defaultValues: {
      name: editing ? editing.name : source ? `${source.name} (bản sao)` : '',
      periods: (source?.periods ?? EMPTY).map((p) => ({
        ...p,
        price_per_kwh_vnd: String(p.price_per_kwh_vnd),
      })),
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'periods' });

  async function save(v: TariffPlanValues, apply: boolean) {
    const periods = [...v.periods]
      .sort((a, b) => minutes(a.time_start) - minutes(b.time_start))
      .map((p) => ({ ...p, price_per_kwh_vnd: Number(p.price_per_kwh_vnd) }));
    const op = scope.operatorId ? { operatorId: scope.operatorId } : {};
    const res = editing
      ? await update({
          ...op,
          id: editing.id,
          name: v.name,
          ...(locked ? {} : { periods }),
        })
      : await create({
          ...op,
          name: v.name,
          periods,
          ...(admin ? { site_id: siteId === DEFAULT ? null : siteId } : {}),
        });
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      return setError(code === 'tariff_plan_name_taken' ? 'name' : 'root.server', {
        type: 'server',
        message: pricingError(res.error),
      });
    }
    onDone(
      res.data,
      apply,
      editing ? `Đã lưu biểu giá "${res.data.name}"` : `Đã tạo biểu giá nháp "${res.data.name}"`,
    );
  }

  const canApply = !locked && (!editing || editing.state !== 'in_use');
  const title = editing ? `Sửa biểu giá · ${editing.name}` : 'Tạo biểu giá';

  return (
    <Sheet title={title} onClose={onCancel} closeOnEscape={!busy} size={860}>
      <Field label="Tên biểu giá" error={errors.name?.message}>
        {(a11y) => (
          <input
            {...a11y}
            {...register('name')}
            className="input"
            maxLength={80}
            placeholder="VD: Giá điện chung 2027"
            data-autofocus
          />
        )}
      </Field>
      {admin && !editing ? (
        <NativeSelect
          label="Phạm vi"
          value={siteId}
          onChange={(e) => setSiteId(e.currentTarget.value)}
          data={[
            { value: DEFAULT, label: 'Giá chung công ty (mọi trạm không có giá riêng)' },
            ...(sites.data?.items ?? []).map((s) => ({
              value: s.site_id,
              label: `Giá riêng · ${s.site_code} · ${s.site_name}`,
            })),
          ]}
        />
      ) : (
        <Text size="sm">
          Phạm vi:{' '}
          <b>
            {editing
              ? editing.site_id
                ? `Giá riêng · ${editing.site_code} · ${editing.site_name}`
                : 'Giá chung công ty'
              : `Giá riêng · ${scope.ownSite?.label ?? ''}`}
          </b>
        </Text>
      )}
      {locked ? (
        <Notice tone="info">
          Biểu giá đã được dùng để tính tiền nên chỉ đổi được tên. Muốn đổi giá, hãy nhân bản thành
          biểu giá mới.
        </Notice>
      ) : (
        <p className="muted small">
          Các khung phải phủ kín 00:00–24:00, không chồng nhau. Một loại khung có thể lặp lại trong
          ngày (ví dụ hai khung cao điểm).
        </p>
      )}
      <fieldset className="tariff-rows" disabled={locked}>
        <legend>Khung giờ</legend>
        {fields.map((f, i) => {
          const e = errors.periods?.[i];
          return (
            <div key={f.id} className="tariff-row">
              <Field label={`Loại khung ${i + 1}`}>
                {(a11y) => (
                  <select {...a11y} {...register(`periods.${i}.band`)} className="input">
                    {BANDS.map((b: TariffBand) => (
                      <option key={b} value={b}>
                        {BAND[b][0]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label={`Từ (khung ${i + 1})`} error={e?.time_start?.message}>
                {(a11y) => (
                  <input
                    {...a11y}
                    {...register(`periods.${i}.time_start`)}
                    className="input"
                    placeholder="HH:MM"
                    maxLength={5}
                  />
                )}
              </Field>
              <Field label={`Đến (khung ${i + 1})`} error={e?.time_end?.message}>
                {(a11y) => (
                  <input
                    {...a11y}
                    {...register(`periods.${i}.time_end`)}
                    className="input"
                    placeholder="HH:MM"
                    maxLength={5}
                  />
                )}
              </Field>
              <Field label={`Giá khung ${i + 1} (₫/kWh)`} error={e?.price_per_kwh_vnd?.message}>
                {(a11y) => (
                  <input
                    {...a11y}
                    {...register(`periods.${i}.price_per_kwh_vnd`)}
                    className="input"
                    inputMode="numeric"
                  />
                )}
              </Field>
              <Button
                type="button"
                size="compact-sm"
                variant="default"
                aria-label={`Xoá khung ${i + 1}`}
                disabled={locked || fields.length === 1}
                onClick={() => remove(i)}
              >
                Xoá
              </Button>
            </div>
          );
        })}
        {!locked && (
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            disabled={fields.length >= 24}
            onClick={() =>
              append({ band: 'normal', time_start: '', time_end: '', price_per_kwh_vnd: '' })
            }
          >
            Thêm khung
          </Button>
        )}
        <FieldError message={errors.periods?.root?.message ?? errors.periods?.message} />
      </fieldset>
      <FieldError message={errors.root?.server?.message} />
      <Group justify="flex-end" gap="sm">
        <Button type="button" variant="subtle" color="slate" disabled={busy} onClick={onCancel}>
          Huỷ
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={busy}
          onClick={() => void handleSubmit((v) => save(v, false))()}
        >
          {editing ? 'Lưu' : 'Lưu nháp'}
        </Button>
        {canApply && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmit((v) => save(v, true))()}
          >
            Lưu và áp dụng…
          </Button>
        )}
      </Group>
    </Sheet>
  );
}
