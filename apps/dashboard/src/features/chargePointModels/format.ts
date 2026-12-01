/** T173 "Model trụ": labels of the charge point model catalog and Vietnamese text for its errors. */
import type { CatalogConnector } from '@powerme/shared';
import { errorMessage, type ApiError, type ChargePointModel } from '../../core/api/api';
import { CONNECTOR_LABEL } from '../vehicleModels/format';

/** "2 súng CCS2" when the guns match, else "CCS2 + GB/T". */
export function gunsShort(guns: readonly Pick<CatalogConnector, 'type'>[]): string {
  const types = guns.map((g) => CONNECTOR_LABEL[g.type] ?? g.type);
  return new Set(types).size === 1 ? `${types.length} súng ${types[0]}` : types.join(' + ');
}

/** "CCS2 200 A + GB/T 250 A" (each gun with its current). */
export const gunsLong = (guns: readonly CatalogConnector[]) =>
  guns.map((g) => `${CONNECTOR_LABEL[g.type] ?? g.type} ${g.max_current_a} A`).join(' + ');

/** Guns of a model, falling back to the flat columns of an older response. */
export const gunsOf = (m: ChargePointModel): CatalogConnector[] =>
  m.connectors?.length
    ? m.connectors
    : Array.from({ length: m.connector_count }, (_, i) => ({
        no: i + 1,
        type: m.connector_type,
        max_current_a: m.max_current_a,
      }));

/** "120 kW · 2 súng CCS2" or "200 kW · CCS2 + GB/T". */
export const modelSpec = (m: ChargePointModel) =>
  `${m.rated_power_kw} kW · ${gunsShort(gunsOf(m))}`;

/** Vietnamese text for each refusal of the model routes; never the raw code. */
export function modelError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'model_code_taken':
      return 'Đã có model cùng mã';
    case 'model_in_use':
      return 'Model đã có trụ dùng, chỉ đổi được ẩn/hiện và thông số thêm';
    case 'model_not_found':
      return 'Không tìm thấy model này, danh sách đã được làm mới';
    case 'invalid_input':
      return (err as Partial<ApiError>).detail ?? 'Dữ liệu không hợp lệ, kiểm tra lại các trường';
  }
  return errorMessage(err);
}
