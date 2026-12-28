/**
 * T257 — dữ liệu cho test Pricing Lab: phiên ĐÃ QUYẾT TOÁN chèn thẳng bằng SQL (sessions,
 * session_tariff_segments, charging_statements, dòng sổ cái và điểm mà charging_statements trỏ tới),
 * để đặt được trục giờ, đồng hồ và biên giá tuỳ ý ở ngày bất kỳ. Pricing Lab chỉ đọc số đã chốt nên
 * không cần đi qua luồng quyết toán; đối chiếu với quyết toán thật nằm ở wf01 (khối T257).
 */
import type { Db } from '../../src/db/db.module.js';

export interface LabBase {
  operator: number;
  sites: Record<'S1' | 'S2', number>;
  cps: Record<'S1' | 'S2', { cp: number; connector: number }>;
  driver: number;
  creditAccount: number;
  loyaltyAccount: number;
  /** Ba khung `tariff_periods` để gắn vào các phần cũ (PK theo phiên × khung). */
  periods: [number, number, number];
}

const one = async (db: Db, sql: string, params: unknown[] = []) =>
  Number(Object.values((await db.$client.query(sql, params)).rows[0]!)[0]);

/** Operator, hai trạm (mỗi trạm một trụ), một tài xế có ví, ba khung giá. */
export async function seedLabBase(db: Db, tag: string): Promise<LabBase> {
  const operator = await one(
    db,
    "INSERT INTO operators(tax_code,legal_name) VALUES($1,'Lab Op') RETURNING id",
    [`04${tag.padStart(8, '0').slice(-8)}`],
  );
  const sites = {} as LabBase['sites'];
  const cps = {} as LabBase['cps'];
  for (const [i, key] of (['S1', 'S2'] as const).entries()) {
    sites[key] = await one(
      db,
      'INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id',
      [`${tag}-${key}`, operator, `Trạm ${key}`],
    );
    const cp = await one(
      db,
      'INSERT INTO charge_points(serial_number,display_code,site_id) VALUES($1,$2,$3) RETURNING id',
      [`${tag}-CP${i}`, `PM-${tag}-${i}`, sites[key]],
    );
    const connector = await one(
      db,
      'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id',
      [cp],
    );
    cps[key] = { cp, connector };
  }
  const driver = await one(
    db,
    "INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id",
    [`driver@${tag}.test`],
  );
  await db.$client.query(
    "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())",
    [driver],
  );
  const creditAccount = await one(
    db,
    'INSERT INTO credit_accounts(driver_id,balance_vnd) VALUES($1,0) RETURNING id',
    [driver],
  );
  const loyaltyAccount = await one(
    db,
    'INSERT INTO loyalty_accounts(driver_id) VALUES($1) RETURNING id',
    [driver],
  );
  const periods = [] as unknown as [number, number, number];
  for (const [start, end, band] of [
    ['00:00', '08:00', 'off_peak'],
    ['08:00', '16:00', 'normal'],
    ['16:00', '24:00', 'peak'],
  ])
    periods.push(
      await one(
        db,
        `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
         VALUES($1,$2,$3,$4,1000,'2026-01-01') RETURNING id`,
        [operator, band, start, end],
      ),
    );
  return { operator, sites, cps, driver, creditAccount, loyaltyAccount, periods };
}

export interface SettledSpec {
  site: 'S1' | 'S2';
  /** Trục giờ tính giá (ISO có múi giờ). Giờ CSMS: là mốc nhận start / stop. */
  start: string;
  end: string;
  clock: 'cp' | 'cp_offset' | 'csms' | null;
  /** Độ lệch đồng hồ trụ (giây): giờ trụ = giờ tính giá − độ lệch. */
  offsetS?: number;
  /** Giờ CSMS nhận start / stop (mặc định = trục giờ). */
  received?: [string, string];
  /** Các phần đã quyết toán liên tiếp: [mốc kết thúc, Wh, giá đ/kWh]; `legacy` = không có exact. */
  parts: [string, number, number, 'legacy'?][];
  /** Mẫu công tơ [giờ tính giá, Wh tuyệt đối, đơn vị?]. */
  samples?: [string, number, ('Wh' | 'kWh')?][];
  /** Số đã trừ (mặc định = tiền phiên, không kẹp). */
  charged?: number;
  meterStartWh?: number;
}

let seq = 0;

/** Chèn một phiên đã quyết toán; trả id phiên và tiền phiên (round(Σ milli / 1000)). */
export async function insertSettled(db: Db, base: LabBase, spec: SettledSpec) {
  seq += 1;
  const c = db.$client;
  const offsetMs = (spec.offsetS ?? 0) * 1000;
  const start = new Date(spec.start);
  const end = new Date(spec.end);
  const shift = (d: Date) => new Date(d.getTime() - offsetMs);
  const [rs, re] = spec.received ? spec.received.map((r) => new Date(r)) : [start, end];
  const meterStart = spec.meterStartWh ?? 1000;
  const energy = spec.parts.reduce((s, p) => s + p[1], 0);
  const { cp, connector } = base.cps[spec.site];
  const sessionId = await one(
    db,
    `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,
       cp_started_at,received_started_at,meter_start_wh,driver_id,received_stopped_at,cp_stopped_at,
       meter_stop_wh,energy_wh,stop_reason,priced_clock,priced_ended_at)
     VALUES($1,$2,1,$3,'rfid','csms_billed','reconciled',$4,$5,$6,$7,$8,$9,$10,$11,'EVDisconnected',$12,$13)
     RETURNING id`,
    [
      connector,
      cp,
      `LAB${seq}`,
      shift(spec.clock === 'csms' ? new Date(rs!.getTime() - 7_200_000) : start),
      rs,
      meterStart,
      base.driver,
      re,
      shift(spec.clock === 'csms' ? new Date(re!.getTime() - 7_200_000) : end),
      meterStart + energy,
      energy,
      spec.clock,
      spec.clock === null ? null : end,
    ],
  );
  let cursor = start;
  let milli = 0n;
  for (const [i, [partEnd, wh, price, legacy]] of spec.parts.entries()) {
    const to = new Date(partEnd);
    const exact = BigInt(wh) * BigInt(price);
    milli += legacy ? 0n : exact;
    const amount = (exact + 500n) / 1000n;
    if (legacy) milli += amount * 1000n;
    await c.query(
      `INSERT INTO session_tariff_segments(session_id,tariff_period_id,segment_start,segment_end,
         energy_wh,amount_vnd,exact_amount_milli_vnd) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [sessionId, base.periods[i]!, cursor, to, wh, amount, legacy ? null : exact],
    );
    cursor = to;
  }
  for (const [t, wh, unit = 'Wh'] of spec.samples ?? []) {
    const at = new Date(t);
    await c.query(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,epoch)
       VALUES($1,$2,$3,'Energy.Active.Import.Register',$4,$5,1)`,
      [sessionId, shift(at), at, unit === 'kWh' ? wh / 1000 : wh, unit],
    );
  }
  const gross = (milli + 500n) / 1000n;
  const charged = BigInt(spec.charged ?? gross);
  const debit = await one(
    db,
    `INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,
       balance_after_vnd,session_id) VALUES($1,$2,'session_debit',$3,0,$4) RETURNING id`,
    [base.creditAccount, 1_000_000 + seq, -charged, sessionId],
  );
  const earn = await one(
    db,
    `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,session_id)
     VALUES($1,$2,'earn',$3,$4) RETURNING id`,
    [base.loyaltyAccount, 1_000_000 + seq, charged / 1000n, sessionId],
  );
  await c.query(
    `INSERT INTO charging_statements(session_id,driver_id,energy_wh,amount_vnd,earned_points,debit_id,loyalty_entry_id)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [sessionId, base.driver, energy, charged, charged / 1000n, debit, earn],
  );
  return { sessionId, gross };
}
