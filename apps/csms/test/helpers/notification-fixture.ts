/**
 * Fixture dùng chung cho test T271 (thiết bị push, hàng đợi thông báo): tài xế, trạm, phiên.
 * Mọi email dùng tên miền `.test` (tên miền dành riêng). Không gửi gì ra ngoài.
 */
import type { Queryable } from './apply-migrations.js';

export interface NotificationFixture {
  driver(label?: string): Promise<number>;
  session(driverId: number): Promise<number>;
  device(
    driverId: number,
    o?: { sid?: string | null; code?: string; kind?: 'fid' | 'token'; ver?: number },
  ): Promise<number>;
}

export function notificationFixture(db: Queryable, prefix: string): NotificationFixture {
  let seq = 0;
  let site: number | null = null;
  const num = async (sql: string, params: unknown[] = []) =>
    Number((await db.query(sql, params)).rows[0]!['id']);

  async function ensureSite(): Promise<number> {
    if (site !== null) return site;
    const op = await num(`INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id`, [
      prefix.slice(0, 14),
      `${prefix} Op`,
    ]);
    site = await num(
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id`,
      [prefix.slice(0, 20), op, `${prefix} Site`],
    );
    return site;
  }

  return {
    async driver(label = 'd') {
      seq += 1;
      const id = await num(
        `INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id`,
        [`${prefix.toLowerCase()}-${label}-${seq}@notify.test`],
      );
      await db.query(
        `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())`,
        [id],
      );
      return id;
    },
    async session(driverId) {
      seq += 1;
      const s = await ensureSite();
      const cp = await num(
        `INSERT INTO charge_points(serial_number,display_code,site_id) VALUES($1,$2,$3) RETURNING id`,
        [`${prefix}-CP-${seq}`.slice(0, 25), `${prefix}-${String(seq).padStart(4, '0')}`, s],
      );
      const conn = await num(
        `INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id`,
        [cp],
      );
      return num(
        `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,
           status,cp_started_at,received_started_at,meter_start_wh,driver_id)
         VALUES($1,$2,1,$3,'app_qr','csms_billed','active',now(),now(),0,$4) RETURNING id`,
        [conn, cp, `N${seq}`, driverId],
      );
    },
    async device(driverId, o = {}) {
      seq += 1;
      return num(
        `INSERT INTO driver_push_devices(driver_id,login_session_id,token_version,registration_kind,
           registration_id,platform)
         VALUES($1,$2,$3,$4,$5,'android') RETURNING id`,
        [
          driverId,
          o.sid === undefined ? null : o.sid,
          o.ver ?? 0,
          o.kind ?? 'fid',
          o.code ?? `fixture-code-${prefix}-${seq}-xxxxxxxx`,
        ],
      );
    },
  };
}
