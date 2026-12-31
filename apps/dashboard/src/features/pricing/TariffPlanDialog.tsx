/**
 * T210c "Tạo biểu giá": a new price from a date, applied at once (prices are never edited, deleted
 * or reused; the list is their history). Fields: the scope (Admin: the company default or a site;
 * an Operator account: always its own site), the start date (00:00 Vietnam time; a site from
 * tomorrow, the default from today) and the bands with their weekdays (`PeriodsEditor`). React Hook
 * Form + Zod (D43): each problem shows under its own field; a gap or overlap on the row that causes
 * it. "Tạo biểu giá" asks to confirm, saying which upcoming price of the same scope and day it
 * replaces. T257: opened from Pricing Lab (`prefill`) it starts with the simulated bands and stays
 * on the simulated site, even if the working site changes while it is open.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Group, NativeSelect, Text } from '@mantine/core';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { TariffPlanDetail } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field, FieldError } from '../../components/Field';
import {
  useCreateTariffPlanMutation,
  useListAdminSitesQuery,
  useTariffBoardQuery,
  type ApiError,
} from '../../core/api/api';
import { toApiPeriods } from '../pricing-lab/model';
import { PeriodsEditor } from '../pricing-lab/PeriodsEditor';
import { Notice } from '../../ui/Notice';
import { Sheet } from '../../ui/Sheet';
import { ALL_DAYS, dayLabel, localDate, planCode, pricingError, vnDate } from './format';
import { tariffPlanSchema, type TariffPlanForm, type TariffPlanValues } from './schema';
import type { PricingScope } from './usePricingScope';

const DEFAULT = 'default';
const EMPTY: TariffPlanForm['periods'] = [
  {
    band: 'normal',
    time_start: '00:00',
    time_end: '24:00',
    price_per_kwh_vnd: '0',
    days: [...ALL_DAYS],
  },
];

/** Bands simulated in the Operator's Pricing Lab, and the one site they were simulated on. */
export interface TariffPrefill {
  site: { id: string; label: string };
  periods: TariffPlanForm['periods'];
}

export function TariffPlanDialog({
  scope,
  siteId: initialSite,
  prefill = null,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  /** Admin: preselected scope (a site id, or null / undefined for the company default). */
  siteId?: string | null;
  prefill?: TariffPrefill | null;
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
  const ownSite = prefill?.site ?? scope.ownSite;
  const target = admin ? (siteId === DEFAULT ? null : siteId) : (ownSite?.id ?? null);
  // What already starts on the chosen day in this scope (to say it will be replaced).
  const board = useTariffBoardQuery({ ...op, ...(target ? { siteId: target } : {}) });
  const min = prefill ? vnDate(1) : localDate(target ? 1 : 0);
  const [confirm, setConfirm] = useState<TariffPlanValues | null>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  /** The confirmation unmounts, so nothing else puts the focus back inside the form. */
  const closeConfirm = () => {
    setConfirm(null);
    setTimeout(() => submitRef.current?.focus(), 0);
  };
  const form = useForm<TariffPlanForm, unknown, TariffPlanValues>({
    resolver: zodResolver(tariffPlanSchema),
    mode: 'onTouched',
    defaultValues: {
      effective_from: prefill ? vnDate(1) : localDate(1),
      periods: prefill?.periods ?? EMPTY,
    },
  });
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = form;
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
          : (ownSite?.label ?? '')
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
    const res = await create({
      ...op,
      effective_from: v.effective_from,
      periods: toApiPeriods(v.periods),
      ...(admin || prefill ? { site_id: target } : {}),
    });
    closeConfirm();
    if ('error' in res) {
      const code = (res.error as ApiError).code;
      return setError(
        code === 'effective_from_in_past' || code === 'schedule_in_use'
          ? 'effective_from'
          : 'root.server',
        {
          type: 'server',
          message:
            prefill && code === 'not_found'
              ? `Trạm đang làm việc không còn là ${prefill.site.label} nên chưa tạo biểu giá. Hãy chuyển về trạm đó, hoặc mô phỏng lại cho trạm đang làm việc.`
              : pricingError(res.error),
        },
      );
    }
    onDone(
      res.data,
      `Đã tạo ${planCode(res.data)}, áp dụng từ 00:00 ngày ${dayLabel(res.data.effective_from)}`,
    );
  }

  return (
    <Sheet
      title="Tạo biểu giá"
      onClose={onCancel}
      // Escape on the confirmation closes only the confirmation, not the filled-in form.
      closeOnEscape={!created.isLoading && !confirm}
      size={860}
    >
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
      {prefill && <Notice tone="info">Lấy từ Pricing Lab, kiểm lại trước khi tạo.</Notice>}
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
        Mỗi thứ trong tuần phải được các khung phủ kín 00:00–24:00, không chồng nhau. Một loại khung
        có thể lặp lại trong ngày (ví dụ hai khung cao điểm). Biểu giá đã tạo không sửa, không xoá
        được.
      </p>
      <PeriodsEditor form={form} disabled={created.isLoading} />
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
          ref={submitRef}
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
          onCancel={closeConfirm}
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
