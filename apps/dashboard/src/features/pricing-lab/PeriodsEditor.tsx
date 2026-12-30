/**
 * T257 the band rows of a Pricing Lab draft: band, from, to, price and the weekdays it applies on
 * (every day, Mon–Sat, Sunday, or picked one by one). Errors show on the row that causes them; a
 * coverage problem names the day. Only props, no API call: the Operator simulation (part E) can use
 * it with the same form type.
 */
import { Button, Checkbox, Group } from '@mantine/core';
import { useState } from 'react';
import { Controller, useFieldArray, type UseFormReturn } from 'react-hook-form';
import type { TariffBand } from '@powerme/shared';
import { Field, FieldError } from '../../components/Field';
import { ALL_DAYS, BAND, DAY_SHORT, everyDay } from '../pricing/format';
import { BANDS } from '../pricing/schema';
import type { LabDraftForm, LabDraftValues } from './schema';

type Preset = 'all' | 'mon_sat' | 'sun' | 'custom';
const PRESET_DAYS: Record<Exclude<Preset, 'custom'>, number[]> = {
  all: [...ALL_DAYS],
  mon_sat: [1, 2, 3, 4, 5, 6],
  sun: [7],
};
const presetOf = (days: readonly number[]): Preset =>
  everyDay(days)
    ? 'all'
    : days.length === 1 && days[0] === 7
      ? 'sun'
      : days.length === 6 && !days.includes(7)
        ? 'mon_sat'
        : 'custom';

export function PeriodsEditor({
  form,
  disabled = false,
}: {
  form: UseFormReturn<LabDraftForm, unknown, LabDraftValues>;
  disabled?: boolean;
}) {
  const {
    register,
    control,
    formState: { errors },
  } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'periods' });
  // Rows switched to "Chọn thứ" keep showing the seven boxes even when all are ticked.
  const [custom, setCustom] = useState<Set<string>>(new Set());

  return (
    <fieldset className="tariff-rows lab-rows" disabled={disabled}>
      <legend>Khung giờ</legend>
      {fields.map((f, i) => {
        const e = errors.periods?.[i];
        const n = i + 1;
        return (
          <div key={f.id} className="tariff-row lab-row">
            <Field label={`Loại khung ${n}`}>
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
            <Field label={`Từ (khung ${n})`} error={e?.time_start?.message}>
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
            <Field label={`Đến (khung ${n})`} error={e?.time_end?.message}>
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
            <Field label={`Giá khung ${n} (₫/kWh)`} error={e?.price_per_kwh_vnd?.message}>
              {(a11y) => (
                <input
                  {...a11y}
                  {...register(`periods.${i}.price_per_kwh_vnd`)}
                  className="input"
                  inputMode="numeric"
                />
              )}
            </Field>
            <Controller
              control={control}
              name={`periods.${i}.days`}
              render={({ field }) => {
                const preset = custom.has(f.id) ? 'custom' : presetOf(field.value);
                return (
                  <div className="lab-days">
                    <Field label={`Thứ áp dụng (khung ${n})`} error={e?.days?.message}>
                      {(a11y) => (
                        <select
                          {...a11y}
                          className="input"
                          value={preset}
                          onBlur={field.onBlur}
                          onChange={(ev) => {
                            const v = ev.currentTarget.value as Preset;
                            setCustom((s) => {
                              const next = new Set(s);
                              if (v === 'custom') next.add(f.id);
                              else next.delete(f.id);
                              return next;
                            });
                            if (v !== 'custom') field.onChange(PRESET_DAYS[v]);
                          }}
                        >
                          <option value="all">Cả tuần</option>
                          <option value="mon_sat">T2–T7</option>
                          <option value="sun">Chủ nhật</option>
                          <option value="custom">Chọn thứ</option>
                        </select>
                      )}
                    </Field>
                    {preset === 'custom' && (
                      <Group gap={6} role="group" aria-label={`Các thứ của khung ${n}`}>
                        {ALL_DAYS.map((d) => (
                          <Checkbox
                            key={d}
                            size="xs"
                            radius={4}
                            label={DAY_SHORT[d]}
                            checked={field.value.includes(d)}
                            onChange={(ev) =>
                              field.onChange(
                                ev.currentTarget.checked
                                  ? [...field.value, d].sort((a, b) => a - b)
                                  : field.value.filter((x) => x !== d),
                              )
                            }
                          />
                        ))}
                      </Group>
                    )}
                  </div>
                );
              }}
            />
            <Button
              type="button"
              size="compact-sm"
              variant="default"
              aria-label={`Xoá khung ${n}`}
              disabled={disabled || fields.length === 1}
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
        disabled={disabled || fields.length >= 24}
        onClick={() =>
          append({
            band: 'normal',
            time_start: '',
            time_end: '',
            price_per_kwh_vnd: '',
            days: [...ALL_DAYS],
          })
        }
      >
        Thêm khung
      </Button>
      <FieldError message={errors.periods?.root?.message ?? errors.periods?.message} />
    </fieldset>
  );
}
