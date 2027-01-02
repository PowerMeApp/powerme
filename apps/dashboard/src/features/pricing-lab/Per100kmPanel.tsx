/**
 * T257 cost of 100 km: kWh per 100 km from a vehicle model (battery ÷ published range × 100) or
 * typed by hand, times the average draft price (VAT included, from the API). Petrol for comparison
 * only once the user types a petrol price and a consumption (no preset: the price changes often).
 * Only props.
 */
import { NativeSelect, SimpleGrid, TextInput } from '@mantine/core';
import type { PricingLabVehicleModel } from '@powerme/shared';
import { vnd } from '../pricing/format';
import { cost100km, kwhPer100km, petrolCost100km } from './model';

export interface Per100kmState {
  modelId: string;
  /** Typed kWh/100 km; overrides the model when set. */
  manual: string;
  petrolPrice: string;
  petrolUse: string;
}
export const EMPTY_100KM: Per100kmState = {
  modelId: '',
  manual: '',
  petrolPrice: '',
  petrolUse: '',
};

const num = (v: string) => {
  const n = Number(v.trim().replace(',', '.'));
  return v.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

/** kWh per 100 km in use: the typed one, else the chosen model's. */
export function chosenKwh(s: Per100kmState, models: readonly PricingLabVehicleModel[]) {
  const typed = num(s.manual);
  if (typed !== null) return typed;
  const m = models.find((x) => x.vehicle_model_id === s.modelId);
  return m ? kwhPer100km(m) : null;
}

const kwhText = (n: number) =>
  `${n.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} kWh/100 km`;

export function Per100kmPanel({
  value,
  onChange,
  models,
  avgPrice,
}: {
  value: Per100kmState;
  onChange: (v: Per100kmState) => void;
  models: readonly PricingLabVehicleModel[];
  /** Average draft price per kWh (VAT included) of the whole simulation; null = no energy. */
  avgPrice: number | null;
}) {
  const set = (patch: Partial<Per100kmState>) => onChange({ ...value, ...patch });
  const kwh = chosenKwh(value, models);
  const ev = cost100km(kwh, avgPrice);
  const petrol = petrolCost100km(num(value.petrolPrice), num(value.petrolUse));
  const model = models.find((x) => x.vehicle_model_id === value.modelId);
  return (
    <div className="lab-100km">
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
        <NativeSelect
          label="Mẫu xe"
          // Right under the select, at every width.
          description={
            model && model.spec_confidence.level === 'low' && !num(value.manual)
              ? 'Thông số của mẫu xe này có độ tin cậy thấp.'
              : undefined
          }
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          value={value.modelId}
          onChange={(e) => set({ modelId: e.currentTarget.value })}
          data={[
            { value: '', label: 'Chọn mẫu xe' },
            ...models.map((m) => {
              const k = kwhPer100km(m);
              return {
                value: m.vehicle_model_id,
                label: `${m.brand} ${m.model_name}${
                  k === null
                    ? ' (thiếu pin hoặc quãng đường)'
                    : ` · ${kwhText(k)}${m.spec_confidence.level === 'low' ? ' · độ tin cậy thấp' : ''}`
                }`,
                disabled: k === null,
              };
            }),
          ]}
        />
        <TextInput
          label="Hoặc nhập kWh/100 km"
          inputMode="decimal"
          value={value.manual}
          onChange={(e) => set({ manual: e.currentTarget.value })}
        />
        <TextInput
          label="Giá xăng (₫/lít)"
          inputMode="numeric"
          value={value.petrolPrice}
          onChange={(e) => set({ petrolPrice: e.currentTarget.value })}
        />
        <TextInput
          label="Xe xăng tiêu hao (lít/100 km)"
          inputMode="decimal"
          value={value.petrolUse}
          onChange={(e) => set({ petrolUse: e.currentTarget.value })}
        />
      </SimpleGrid>
      <dl className="info-list" aria-label="Chi phí 100 km">
        <div>
          <dt>Xe điện, theo giá nháp</dt>
          <dd>{ev === null ? '—' : `${vnd(ev)}/100 km`}</dd>
        </div>
        {petrol !== null && (
          <div>
            <dt>Xe xăng</dt>
            <dd>
              {vnd(petrol)}/100 km
              {ev !== null &&
                ` · xe điện ${ev <= petrol ? 'rẻ hơn' : 'đắt hơn'} ${vnd(Math.abs(petrol - ev))}`}
            </dd>
          </div>
        )}
      </dl>
      <p className="muted small">
        Tính trên quãng đường theo nhà sản xuất, thực tế thường tốn điện hơn. Chỉ gồm tiền điện,
        chưa gồm phí chiếm chỗ.
      </p>
    </div>
  );
}
