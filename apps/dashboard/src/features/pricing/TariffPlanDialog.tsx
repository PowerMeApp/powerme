/**
 * T210c "Tạo biểu giá": a new price from a date, applied at once (prices are never edited, deleted
 * or reused; the list is their history). Fields: the scope (Admin: the company default or a site;
 * an Operator account: always its own site), the start date (00:00 Vietnam time; a site from
 * tomorrow, the default from today) and the bands. React Hook Form + Zod (D43): each problem shows
 * under its own field; a gap or overlap on the row that causes it. "Tạo biểu giá" asks to confirm,
 * saying which upcoming price of the same scope and day it replaces.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, NativeSelect, Text } from '@mantine/core';
import { useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import type { TariffBand, TariffPeriod, TariffPlanDetail } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useCreateTariffPlanMutation,
  useListAdminSitesQuery,
  useTariffBoardQuery,
  type ApiError,
} from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { Sheet } from '../../ui/Sheet';
import { BAND, dayLabel, localDate, planCode, pricingError } from './format';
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

export function TariffPlanDialog({
  scope,
  siteId: initialSite,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  /** Admin: preselected scope (a site id, or null / undefined for the company default). */
  siteId?: string | null;
  onDone: (plan: TariffPlanDetail, text: string) => void;
  onCancel: () => void;
}) {
  const admin = scope.role === 'admin';
  const op = scope.operatorId ? { operatorId: scope.operatorId } : {};
  const sites = useListAdminSitesQuery(
    { operator_id: scope.operatorId, page_size: 500 },
    { skip: !admin },
  );
  const [create, created] = useCreateTariffPlanMutation();
  const [siteId, setSiteId] = useState(admin ? (initialSite ?? DEFAULT) : DEFAULT);
  const target = admin ? (siteId === DEFAULT ? null : siteId) : (scope.ownSite?.id ?? null);
  // What already starts on the chosen day in this scope (to say it will be replaced).
  const board = useTariffBoardQuery({ ...op, ...(target ? { siteId: target } : {}) });
  const min = localDate(target ? 1 : 0);
  const [confirm, setConfirm] = useState<TariffPlanValues | null>(null);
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
      effective_from: localDate(1),
      periods: EMPTY.map((p) => ({ ...p, price_per_kwh_vnd: String(p.price_per_kwh_vnd) })),
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'periods' });
  const day = useWatch({ control, name: 'effective_from' });
  const upcoming = (target ? board.data?.site?.upcoming : board.data?.default.upcoming) ?? [];
  const current = target ? board.data?.site?.current : board.data?.default.current;
  const replaced = [...upcoming, ...(current ? [current] : [])].find(
    (p) => p.effective_from === day,
  );
  const scopeText = target
    ? `Giá riêng · ${
        admin
          ? (() => {
              const s = sites.data?.items.find((x) => x.site_id === target);
              return s ? `${s.site_code} · ${s.site_name}` : '';
            })()
          : (scope.ownSite?.label ?? '')
      }`
    : 'Giá chung công ty';

  function check(v: TariffPlanValues) {
    if (v.effective_from < min)
      return setError('effective_from', {
        type: 'min',
        message: target
          ? `Giá riêng của trạm áp dụng sớm nhất từ ngày mai (${dayLabel(min)})`
          : `Chọn từ hôm nay (${dayLabel(min)})`,
      });
    setConfirm(v);
  }

  async function save(v: TariffPlanValues) {
    const periods = [...v.periods]
      .sort((a, b) => minutes(a.time_start) - minutes(b.time_start))
      .map((p) => ({ ...p, price_per_kwh_vnd: Number(p.price_per_kwh_vnd) }));
    const res = await create({
      ...op,
      effective_from: v.effective_from,
      periods,
      ...(admin ? { site_id: target } : {}),
    });
    setConfirm(null);
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      return setError(
        code === 'effective_from_in_past' || code === 'schedule_in_use'
          ? 'effective_from'
          : 'root.server',
        { type: 'server', message: pricingError(res.error) },
      );
    }
    onDone(
      res.data,
      `Đã tạo ${planCode(res.data)}, áp dụng từ 00:00 ngày ${dayLabel(res.data.effective_from)}`,
    );
  }

  return (
    <Sheet title="Tạo biểu giá" onClose={onCancel} closeOnEscape={!created.isLoading} size={860}>
      {admin ? (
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
          Phạm vi: <b>{scopeText}</b>
        </Text>
      )}
      <Field
        label="Áp dụng từ ngày"
        error={errors.effective_from?.message}
        hint="Từ 00:00 giờ Việt Nam. Giá đang dùng kết thúc vào ngày trước đó."
      >
        {(a11y) => (
          <input
            {...a11y}
            {...register('effective_from')}
            className="input"
            type="date"
            min={min}
            data-autofocus
          />
        )}
      </Field>
      {replaced && (
        <Notice tone="warn" role="note">
          {planCode(replaced)} cũng bắt đầu ngày {dayLabel(day)} và sẽ bị thay bằng biểu giá này
          (vẫn giữ trong lịch sử).
        </Notice>
      )}
      <p className="muted small">
        Các khung phải phủ kín 00:00–24:00, không chồng nhau. Một loại khung có thể lặp lại trong
        ngày (ví dụ hai khung cao điểm). Biểu giá đã tạo không sửa, không xoá được.
      </p>
      <fieldset className="tariff-rows">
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
                disabled={fields.length === 1}
                onClick={() => remove(i)}
              >
                Xoá
              </Button>
            </div>
          );
        })}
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
        <FieldError message={errors.periods?.root?.message ?? errors.periods?.message} />
      </fieldset>
      <FieldError message={errors.root?.server?.message} />
      <Group justify="flex-end" gap="sm">
        <Button
          type="button"
          variant="subtle"
          color="slate"
          disabled={created.isLoading}
          onClick={onCancel}
        >
          Huỷ
        </Button>
        <Button
          type="button"
          disabled={created.isLoading}
          onClick={() => void handleSubmit(check)()}
        >
          Tạo biểu giá
        </Button>
      </Group>
      {confirm && (
        <ConfirmDialog
          title="Tạo biểu giá mới?"
          confirmLabel="Tạo và áp dụng"
          busy={created.isLoading}
          zIndex={300}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void save(confirm)}
        >
          <Text size="sm">
            {scopeText}, áp dụng từ 00:00 ngày {dayLabel(confirm.effective_from)}.
            {replaced ? ` ${planCode(replaced)} bắt đầu cùng ngày sẽ bị thay.` : ''} Sau khi tạo,
            biểu giá không sửa hay xoá được.
          </Text>
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
