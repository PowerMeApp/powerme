/**
 * T210c confirmations on a tariff plan, shared by the list and the detail page:
 * - "Đặt làm đang dùng" / "Đặt làm giá chung": a start date (00:00 Vietnam time; a site from
 *   tomorrow, the company default from today), then the CSMS applies it with the PUT /tariffs rules;
 * - "Xoá": only a draft or an upcoming plan (one that never priced a day);
 * - "Dùng giá chung cho trạm": the site's own price ends the day before a date (≥ tomorrow).
 * `zIndex` lets one open above the create / edit sheet ("Lưu và áp dụng…").
 */
import { Text } from '@mantine/core';
import { useState } from 'react';
import type { TariffPlan } from '@powerme/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Field } from '../../components/Field';
import {
  useActivateTariffPlanMutation,
  useDeleteTariffPlanMutation,
  useUseDefaultTariffMutation,
} from '../../core/api/api';
import { Notice } from '../../ui/Notice';
import { dayLabel, localDate, pricingError } from './format';
import type { PricingScope } from './usePricingScope';

const op = (scope: PricingScope) => (scope.operatorId ? { operatorId: scope.operatorId } : {});

/** "Đặt làm giá chung" for the Admin's company default, "Đặt làm đang dùng" otherwise. */
export const activateLabel = (plan: Pick<TariffPlan, 'scope'>) =>
  plan.scope === 'default' ? 'Đặt làm giá chung' : 'Đặt làm đang dùng';

export function ActivatePlanDialog({
  scope,
  plan,
  zIndex,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  plan: TariffPlan;
  zIndex?: number;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const site = plan.scope === 'site';
  const min = localDate(site ? 1 : 0);
  const [date, setDate] = useState(localDate(1));
  const [error, setError] = useState<string | null>(null);
  const [activate, { isLoading }] = useActivateTariffPlanMutation();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= min;
  return (
    <ConfirmDialog
      title={`${activateLabel(plan)}: ${plan.name}`}
      confirmLabel="Áp dụng"
      busy={isLoading}
      disabled={!valid}
      {...(zIndex === undefined ? {} : { zIndex })}
      onCancel={onCancel}
      onConfirm={() =>
        void activate({ ...op(scope), id: plan.id, effective_from: date }).then((res) => {
          if ('error' in res) return setError(pricingError(res.error));
          onDone(`Biểu giá "${plan.name}" áp dụng từ 00:00 ngày ${dayLabel(date)}`);
        })
      }
    >
      <Field label="Áp dụng từ ngày" error={valid ? undefined : `Chọn từ ${dayLabel(min)} trở đi`}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            type="date"
            min={min}
            value={date}
            onChange={(e) => {
              setError(null);
              setDate(e.currentTarget.value);
            }}
          />
        )}
      </Field>
      <Text size="sm">
        {site
          ? 'Trạm dùng biểu giá này từ 00:00 ngày đã chọn. Giá riêng đang dùng kết thúc vào ngày trước đó; giá riêng bắt đầu từ ngày đó trở đi bị thay.'
          : 'Mọi trạm không có giá riêng dùng biểu giá này từ 00:00 ngày đã chọn. Giá chung đang dùng kết thúc vào ngày trước đó.'}{' '}
        Phiên đã quyết toán không đổi.
      </Text>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmDialog>
  );
}

export function DeletePlanDialog({
  scope,
  plan,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  plan: TariffPlan;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [remove, { isLoading }] = useDeleteTariffPlanMutation();
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={`Xoá biểu giá "${plan.name}"?`}
      confirmLabel="Xoá biểu giá"
      danger
      busy={isLoading}
      onCancel={onCancel}
      onConfirm={() =>
        void remove({ ...op(scope), id: plan.id }).then((res) => {
          if ('error' in res) return setError(pricingError(res.error));
          onDone(`Đã xoá biểu giá "${plan.name}"`);
        })
      }
    >
      <Text size="sm">
        {plan.state === 'upcoming'
          ? 'Biểu giá chưa được áp dụng sẽ bị bỏ; biểu giá đang dùng tiếp tục được dùng như trước khi đặt lịch.'
          : 'Biểu giá nháp bị xoá hẳn, không khôi phục được.'}
      </Text>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmDialog>
  );
}

export function UseDefaultDialog({
  scope,
  siteId,
  siteLabel,
  onDone,
  onCancel,
}: {
  scope: PricingScope;
  siteId: string;
  siteLabel: string;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const min = localDate(1);
  const [date, setDate] = useState(min);
  const [error, setError] = useState<string | null>(null);
  const [useDefault, { isLoading }] = useUseDefaultTariffMutation();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= min;
  return (
    <ConfirmDialog
      title={`Dùng giá chung cho ${siteLabel}?`}
      confirmLabel="Dùng giá chung"
      busy={isLoading}
      disabled={!valid}
      onCancel={onCancel}
      onConfirm={() =>
        void useDefault({ ...op(scope), siteId, effective_from: date }).then((res) => {
          if ('error' in res) return setError(pricingError(res.error));
          onDone(`${siteLabel} dùng giá chung từ 00:00 ngày ${dayLabel(date)}`);
        })
      }
    >
      <Field label="Dùng giá chung từ ngày" error={valid ? undefined : `Chọn từ ${dayLabel(min)}`}>
        {(a11y) => (
          <input
            {...a11y}
            className="input"
            type="date"
            min={min}
            value={date}
            onChange={(e) => {
              setError(null);
              setDate(e.currentTarget.value);
            }}
          />
        )}
      </Field>
      <Text size="sm">
        Giá riêng của trạm kết thúc vào ngày trước đó; giá riêng đã đặt lịch từ ngày đó trở đi bị bỏ
        (trở về nháp). Biểu giá riêng vẫn còn trong danh sách để dùng lại.
      </Text>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmDialog>
  );
}
