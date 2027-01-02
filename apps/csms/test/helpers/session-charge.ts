/**
 * Dựng một phiên sạc thật cho test tiền phiên (T259): trạm một giá ba khung (giá bán thấp điểm 2.400,
 * bình thường 3.800, cao điểm 5.500 đ/kWh), trụ, rồi StartTransaction → MeterValues → StopTransaction qua
 * `SessionsService` với mốc giờ cố định. Giờ trụ trùng giờ CSMS nhận. Quyết toán do test gọi.
 */
import type { Db } from '../../src/db/db.module.js';
import type { InboundContext } from '../../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../../src/ocpp-gateway/ocpp-message-logger.js';
import { DEFAULT_IDLE_FEE } from '../../src/sessions/idle-fee.js';
import type { SessionsService } from '../../src/sessions/sessions.service.js';

const OPENED = new Date('2026-12-01T00:00:00+07:00');
const PERIODS = [
  ['off_peak', '00:00', '06:00', 2400],
  ['normal', '06:00', '17:30', 3800],
  ['peak', '17:30', '22:30', 5500],
  ['normal', '22:30', '24:00', 3800],
] as const;

export interface ChargeOptions {
  /** Lúc cắm và lúc dừng. */
  from: Date;
  to: Date;
  wh: number;
  /** Mẫu công tơ giữa phiên: [lúc đo, Wh luỹ kế]. */
  samples?: [Date, number][];
}

export interface ChargedSession {
  sid: number;
  cp: number;
  connector: number;
}

export function sessionChargeFixture(db: Db, sessions: () => SessionsService) {
  let seq = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0]!.id);

  /** Công ty + trạm, giá ba khung có phiên bản (biểu phí chiếm chỗ mặc định) từ 01/01/2026. */
  async function site(code: string, taxCode: string) {
    const op = await one('INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id', [
      taxCode,
      `Công ty ${code}`,
    ]);
    const id = await one(
      'INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id',
      [code, op, `Trạm ${code}`],
    );
    const version = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no,idle_grace_min,idle_cap_vnd)
       VALUES($1,$2::jsonb,'2026-01-01',1,$3,$4) RETURNING id`,
      [
        op,
        JSON.stringify(
          PERIODS.map(([band, time_start, time_end, price_per_kwh_vnd]) => ({
            band,
            time_start,
            time_end,
            price_per_kwh_vnd,
          })),
        ),
        DEFAULT_IDLE_FEE.graceMin,
        DEFAULT_IDLE_FEE.capVnd,
      ],
    );
    for (const s of DEFAULT_IDLE_FEE.steps)
      await q(
        `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
         VALUES($1,$2,$3,$4)`,
        [version, s.fromMinute, s.toMinute, s.vndPerMinute],
      );
    await q(
      "UPDATE tariff_versions SET status='published',published_at=now(),updated_at=now() WHERE id=$1",
      [version],
    );
    for (const [band, start, end, price] of PERIODS)
      await q(
        `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,
           days,tariff_version_id) VALUES($1,$2,$3,$4,$5,'2026-01-01','{1,2,3,4,5,6,7}',$6)`,
        [op, band, start, end, price, version],
      );
    return { op: Number(op), id: Number(id) };
  }

  async function station(siteId: number) {
    seq += 1;
    const cp = Number(
      await one(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle,is_online,current_epoch,
           last_message_at) VALUES($1,$2,$3,'in_service',true,1,$4) RETURNING id`,
        [`T259B-CP-${seq}`, `PM-T259B-${String(seq).padStart(3, '0')}`, siteId, OPENED],
      ),
    );
    await q(
      'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,$2)',
      [cp, OPENED],
    );
    const connector = Number(
      await one('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id', [
        cp,
      ]),
    );
    return { cp, connector };
  }

  async function frame(cp: number, ts: Date, action: string, params: object) {
    const messageId = `t259b-${++seq}`;
    const messageLogId = await new OcppMessageLogger(db).log({
      chargePointId: cp,
      epoch: 1,
      direction: 'in',
      messageType: 2,
      uniqueId: messageId,
      action,
      cpTimestamp: ts,
      receivedAt: ts,
      raw: [2, messageId, action, params],
      replayed: false,
    });
    return {
      identity: `T259B-${cp}`,
      chargePointId: cp,
      epoch: 1,
      epochOpenedAt: OPENED,
      receivedAt: ts,
      cpTimestamp: ts,
      messageId,
      messageLogId,
      replay: { replayed: false, reason: null, skewS: 0 },
    } satisfies InboundContext;
  }

  async function status(cp: number, ts: Date, value: string) {
    const req = {
      connectorId: 1,
      status: value,
      errorCode: 'NoError',
      timestamp: ts.toISOString(),
    };
    await sessions().onStatusNotification(
      req as never,
      await frame(cp, ts, 'StatusNotification', req),
    );
  }

  /** Cắm súng; trả hàm dừng phiên. */
  async function begin(idTag: string, st: { cp: number; connector: number }, from: Date) {
    const req = { connectorId: 1, idTag, meterStart: 0, timestamp: from.toISOString() };
    await status(st.cp, new Date(from.getTime() - 60_000), 'Preparing');
    const { transactionId } = await sessions().onStartTransaction(
      req,
      await frame(st.cp, from, 'StartTransaction', req),
    );
    await status(st.cp, new Date(from.getTime() + 1000), 'Charging');
    const sid = Number(
      await one('SELECT id FROM sessions WHERE transaction_no=$1', [transactionId]),
    );
    const stop = async (to: Date, wh: number, samples: [Date, number][] = []) => {
      for (const [ts, value] of samples) {
        const sample = {
          connectorId: 1,
          transactionId,
          meterValue: [
            {
              timestamp: ts.toISOString(),
              sampledValue: [
                {
                  value: String(value),
                  measurand: 'Energy.Active.Import.Register',
                  unit: 'Wh',
                  context: 'Sample.Periodic',
                },
              ],
            },
          ],
        };
        await sessions().onMeterValues(
          sample as never,
          await frame(st.cp, ts, 'MeterValues', sample),
        );
      }
      const end = { transactionId, meterStop: wh, timestamp: to.toISOString(), reason: 'Local' };
      await sessions().onStopTransaction(
        end as never,
        await frame(st.cp, to, 'StopTransaction', end),
      );
      await status(st.cp, new Date(to.getTime() + 1000), 'Finishing');
    };
    return { sid, ...st, stop };
  }

  /** Cả phiên bằng thẻ (hoặc idTag lạ). */
  async function charge(idTag: string, siteId: number, o: ChargeOptions): Promise<ChargedSession> {
    const s = await begin(idTag, await station(siteId), o.from);
    await s.stop(o.to, o.wh, o.samples);
    return { sid: s.sid, cp: s.cp, connector: s.connector };
  }

  async function card(driverId: number) {
    const tag = `T259B-CARD-${++seq}`;
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,status,driver_id) VALUES($1,'online','active',$2)",
      [tag, driverId],
    );
    return tag;
  }

  /** Lệnh bắt đầu từ app, giữ `reserved` đồng; trả trụ và idTag của lệnh. */
  async function appIntent(driverId: number, siteId: number, reserved: number) {
    const st = await station(siteId);
    seq += 1;
    const model = await one(
      "INSERT INTO vehicle_models(brand,model_name) VALUES('B',$1) RETURNING id",
      [`T259B-M${seq}`],
    );
    const vehicle = await one(
      'INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number) VALUES($1,$2,$3) RETURNING id',
      [driverId, model, `51K-${25_900 + seq}`],
    );
    const command = await one(
      `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status)
       VALUES($1,1,'RemoteStartTransaction','{}'::jsonb,'sent') RETURNING id`,
      [st.cp],
    );
    const tag = `T259BAPP${seq}`;
    await q(
      `INSERT INTO driver_charge_intents(driver_id,vehicle_id,connector_id,command_id,id_tag,
         idempotency_key,request_hash,mode,reserved_vnd,state)
       VALUES($1,$2,$3,$4,$5,$6,'h','full',$7,'accepted')`,
      [driverId, vehicle, st.connector, command, tag, `t259b-app-${seq}`, reserved],
    );
    return { st, tag };
  }

  /** Số tiền đã chốt của phiên, để so từng đồng. */
  async function money(sid: number) {
    const [m] = await q(
      `SELECT cs.energy_wh::int AS wh, cs.amount_vnd::int AS amount, t.amount_vnd::int AS debit,
         cs.earned_points::int AS earned, l.points::int AS points, s.total_cost_vnd::int AS total_cost,
         (SELECT json_agg(sts.amount_vnd ORDER BY sts.segment_start) FROM session_tariff_segments sts
          WHERE sts.session_id=s.id) AS segments
       FROM charging_statements cs JOIN credit_transactions t ON t.id=cs.debit_id
       JOIN loyalty_transactions l ON l.id=cs.loyalty_entry_id JOIN sessions s ON s.id=cs.session_id
       WHERE cs.session_id=$1`,
      [sid],
    );
    return m;
  }

  return { q, one, site, station, status, begin, charge, card, appIntent, money };
}
