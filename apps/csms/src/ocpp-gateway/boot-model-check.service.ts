/**
 * BootModelCheckService — QA-17: đối chiếu `BootNotification.chargePointModel` với model admin đã đăng
 * ký cho trụ (charge_points.model; với trụ đăng ký theo danh mục thì là mã model, vd. RHDC120K-YJ-EU).
 *
 * Vì sao: trụ là nguồn "tôi là model gì"; danh mục là nguồn thông số (điện áp, dòng, số súng) mà app
 * dùng để nói xe nào phù hợp. Lệch nhau = lắp nhầm trụ hoặc khai nhầm model → người vận hành cần biết.
 * Không chặn Boot (OCPP không có mã từ chối hợp lý cho trường hợp này, và chặn là mất trụ khỏi bản đồ);
 * chỉ ghi cảnh báo vào log. Chỉ kiểm trụ có `model_id` (đăng ký theo danh mục) vì model tự do trước
 * QA-17 ("D1-120", "DC-120") vốn không trùng chuỗi trụ gửi.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DB, Db } from '../db/db.module.js';

export type BootModelVerdict = 'match' | 'mismatch' | 'not_catalogued';

@Injectable()
export class BootModelCheckService {
  private readonly logger = new Logger(BootModelCheckService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /** Không ném lỗi: Boot đã được trả lời, đây chỉ là kiểm sau. */
  async check(identity: string, reportedModel: string): Promise<BootModelVerdict> {
    try {
      const row = (
        await this.db.$client.query<{ code: string }>(
          `SELECT m.code FROM charge_points cp JOIN charge_point_models m ON m.id=cp.model_id
           WHERE cp.serial_number=$1`,
          [identity],
        )
      ).rows[0];
      if (!row) return 'not_catalogued';
      if (row.code === reportedModel) return 'match';
      this.logger.warn(
        `BootNotification ${identity}: trụ báo model "${reportedModel}" nhưng đã đăng ký ${row.code}`,
      );
      return 'mismatch';
    } catch (e) {
      this.logger.error(`kiểm model Boot của ${identity} lỗi: ${(e as Error).message}`);
      return 'not_catalogued';
    }
  }
}
