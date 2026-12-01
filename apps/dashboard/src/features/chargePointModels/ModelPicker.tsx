/**
 * Choose a charge point model (T173, "Đăng ký trụ"): a searchable dropdown over the models new
 * charge points may use (GET …/charge-point-models?active=true), matched on code, series or
 * vendor. The chosen model's specs show under the label.
 */
import { useListChargePointModelsQuery } from '../../core/api/api';
import { SearchSelect } from '../../ui/SearchSelect';
import { modelSpec } from './format';

export function ModelPicker({
  value,
  onChange,
  label = 'Model Ruihua',
  error,
}: {
  /** The chosen model code; '' = none. */
  value: string;
  onChange: (code: string) => void;
  label?: string;
  error?: string | undefined;
}) {
  const models = useListChargePointModelsQuery({ active: true });
  const items = models.data?.items ?? [];
  const picked = items.find((m) => m.code === value);
  return (
    <SearchSelect
      label={label}
      value={value}
      onChange={onChange}
      options={items.map((m) => ({
        value: m.code,
        label: m.code,
        detail: modelSpec(m),
        search: [m.series, m.vendor],
      }))}
      description={picked ? modelSpec(picked) : undefined}
      placeholder="Gõ mã model, dòng máy hoặc hãng"
      nothingFound="Không có model đang dùng được nào khớp"
      loading={models.isLoading}
      error={error}
    />
  );
}
