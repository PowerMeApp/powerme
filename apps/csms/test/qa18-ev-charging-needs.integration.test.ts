/**
 * QA-18 / ADR-0022 — thông số pin xe qua DataTransfer `vn.powerme.evinfo` / `NotifyEVChargingNeeds`:
 * migration 0035, OcppHandlers lưu theo phiên (chỉ phiên của chính trụ gửi), bản sau ghi đè, payload sai
 * → Rejected, messageId lạ → UnknownMessageId, vendor khác giữ hành vi cũ (Accepted, chỉ log); Driver API
 * GET tiến trình phiên trả `ev_info` + `ev_fit`.
 *
 * Use case: tài xế VF 8 cắm trụ YJ-EU 120 kW (trạm FPT); trụ báo xe 450 V / 300 A / 150 kW, pin 75 kWh,
 * SoC 30 % → app hiện "xe nhận tối đa 120 kW (súng giới hạn), ~19 phút tới 80 %".
 *
 * Needs DATABASE_URL (own test DB — the schema is dropped); otherwise skipped.
 */
import { Logger } from '@nestjs/common';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppHandlers } from '../src/ocpp-gateway/ocpp-handlers.js';
import type { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { EvChargingNeedsService } from '../src/sessions/ev-charging-needs.js';
import type { SessionsService } from '../src/sessions/sessions.service.js';
import type { CsmsConfig } from '../src/config.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const policy: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};

describeDb('QA-18 EV charging needs over DataTransfer', () => {
  let db: Db;
  let handlers: OcppHandlers;
  const ids: Record<string, number> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const ctx = (cp: number): InboundContext =>
    ({
      identity: `CP-${cp}`,
      chargePointId: cp,
      epoch: 1,
      epochOpenedAt: new Date(),
      receivedAt: new Date(),
      cpTimestamp: null,
      messageId: 'm1',
      messageLogId: 1,
      replay: 'live',
    }) as unknown as InboundContext;
  const payload = (transactionId: number, over: Record<string, unknown> = {}) => ({
    vendorId: 'vn.powerme.evinfo',
    messageId: 'NotifyEVChargingNeeds',
    data: JSON.stringify({
      connectorId: 1,
      transactionId,
      timestamp: '2026-11-29T08:00:00Z',
      chargingNeeds: {
        requestedEnergyTransfer: 'DC',
        dcChargingParameters: {
          evMaxVoltage: 450,
          evMaxCurrent: 300,
          evMaxPower: 150000,
          evEnergyCapacity: 75000,
          energyAmount: 52500,
          stateOfCharge: 30,
          fullSoC: 100,
          bulkSoC: 80,
          ...over,
        },
      },
    }),
  });

  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ids['op'] = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0400000018','Operator QA18') RETURNING id`,
      )
    )[0].id;
    ids['site'] = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name,address,latitude,longitude)
         VALUES('HCM-QA18',$1,'Tram QA18','x',10.84,106.81) RETURNING id`,
        [ids['op']],
      )
    )[0].id;
    for (const [key, serial] of [
      ['cp', 'QA18-YJ'],
      ['other', 'QA18-OTHER'],
    ] as const) {
      ids[key] = (
        await q(
          `INSERT INTO charge_points(serial_number,display_code,site_id,model,model_id,rated_power_kw,lifecycle)
           SELECT $1,$2,$3,m.code,m.id,m.rated_power_kw,'in_service' FROM charge_point_models m
            WHERE m.code='RHDC120K-YJ-EU' RETURNING id`,
          [serial, `PM-YJ-HCM-${key === 'cp' ? '0181' : '0182'}`, ids['site']],
        )
      )[0].id;
      ids[`${key}Conn`] = (
        await q(
          `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status)
           VALUES($1,1,'ccs2',120,'Charging') RETURNING id`,
          [ids[key]],
        )
      )[0].id;
    }
    ids['driver'] = (
      await q(
        `INSERT INTO users(email,full_name,role) VALUES('d@qa18.test','Tai xe QA18','driver') RETURNING id`,
      )
    )[0].id;
    await q(
      `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'qa18',now())`,
      [ids['driver']],
    );
    const sess = await q(
      `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,driver_id,origin,payment_mode,status,
         cp_started_at,meter_start_wh)
       VALUES($1,$2,1,'QA18TAG',$3,'app_qr','csms_billed','active',now()-interval '5 minutes',0)
       RETURNING id,transaction_no`,
      [ids['cpConn'], ids['cp'], ids['driver']],
    );
    ids['session'] = Number(sess[0].id);
    ids['tx'] = Number(sess[0].transaction_no);
    handlers = new OcppHandlers(
      {} as SessionsService,
      {} as CsmsConfig,
      undefined,
      undefined,
      undefined,
      undefined,
      new EvChargingNeedsService(db),
    );
  });

  afterAll(async () => {
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('Accepted: stores one row for the session of the sending charge point', async () => {
    expect(await handlers.dispatch('DataTransfer', payload(ids['tx']!), ctx(ids['cp']!))).toEqual({
      status: 'Accepted',
    });
    const rows = await q(
      `SELECT ev_max_voltage_v,ev_max_current_a,ev_max_power_w,ev_energy_capacity_wh,energy_amount_wh,
         state_of_charge,full_soc,bulk_soc,cp_timestamp FROM session_ev_charging_needs WHERE session_id=$1`,
      [ids['session']],
    );
    expect(rows).toEqual([
      {
        ev_max_voltage_v: 450,
        ev_max_current_a: 300,
        ev_max_power_w: 150000,
        ev_energy_capacity_wh: 75000,
        energy_amount_wh: 52500,
        state_of_charge: 30,
        full_soc: 100,
        bulk_soc: 80,
        cp_timestamp: new Date('2026-11-29T08:00:00Z'),
      },
    ]);
  });

  it('a later report overwrites; a session of another charge point is Rejected', async () => {
    expect(
      await handlers.dispatch(
        'DataTransfer',
        payload(ids['tx']!, { stateOfCharge: 35 }),
        ctx(ids['cp']!),
      ),
    ).toEqual({ status: 'Accepted' });
    expect(
      await handlers.dispatch(
        'DataTransfer',
        payload(ids['tx']!, { stateOfCharge: 99 }),
        ctx(ids['other']!),
      ),
    ).toEqual({ status: 'Rejected' });
    const rows = await q(`SELECT session_id,state_of_charge FROM session_ev_charging_needs`);
    expect(rows).toEqual([{ session_id: String(ids['session']), state_of_charge: 35 }]);
  });

  it('bad payloads are Rejected, unknown messageId is UnknownMessageId, other vendors unchanged', async () => {
    const bad = [
      { ...payload(ids['tx']!), data: 'not json' },
      { ...payload(ids['tx']!), data: undefined },
      payload(ids['tx']!, { evMaxVoltage: undefined }),
      payload(ids['tx']!, { evMaxCurrent: 0 }),
      payload(ids['tx']!, { stateOfCharge: 101 }),
      payload(ids['tx']!, { evMaxPower: 12.5 }),
      payload(999999),
    ];
    for (const p of bad)
      expect(await handlers.dispatch('DataTransfer', p, ctx(ids['cp']!))).toEqual({
        status: 'Rejected',
      });
    expect(
      await handlers.dispatch(
        'DataTransfer',
        { ...payload(ids['tx']!), messageId: 'Other' },
        ctx(ids['cp']!),
      ),
    ).toEqual({ status: 'UnknownMessageId' });
    expect(
      await handlers.dispatch(
        'DataTransfer',
        { vendorId: 'com.ruihua', messageId: 'x' },
        ctx(ids['cp']!),
      ),
    ).toEqual({ status: 'Accepted' });
    expect(
      (await q(`SELECT state_of_charge FROM session_ev_charging_needs`))[0].state_of_charge,
    ).toBe(35);
  });

  it('Driver API progress: ev_info and ev_fit (live SoC from MeterValues wins)', async () => {
    const charging = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      { meteredProgress: async () => null } as unknown as ChargeSettlementService,
      policy,
    );
    let p = (await charging.progress(Number(ids['driver']), ids['session']!)) as Record<
      string,
      any
    >;
    expect(p['ev_info']).toMatchObject({
      max_voltage_v: 450,
      max_current_a: 300,
      max_power_kw: 150,
      battery_capacity_kwh: 75,
      soc_at_report: 35,
      soc_now: 35,
      full_soc: 100,
      bulk_soc: 80,
    });
    // Xe: min(150 kW, 450 V × 300 A = 135 kW) = 135. Trụ: min(súng 120 kW, 450 V × 200 A = 90 kW) = 90
    // → trụ (dòng 200 A của YJ-EU) giới hạn ở 90 kW.
    expect(p['ev_fit']).toEqual({
      voltage_ok: true,
      effective_kw: 90,
      limited_by: 'charger',
      est_minutes_to_bulk: 23, // (80−35) % × 75 kWh = 33,75 kWh / 90 kW = 22,5 → 23
      est_minutes_to_full: 33,
    });
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit)
       VALUES($1,now(),now(),'SoC',79.6,'Percent')`,
      [ids['session']],
    );
    p = (await charging.progress(Number(ids['driver']), ids['session']!)) as Record<string, any>;
    expect(p['ev_info'].soc_now).toBe(80);
    expect(p['ev_fit'].est_minutes_to_bulk).toBe(0);

    // Phiên chưa có báo cáo → null.
    await q(`DELETE FROM session_ev_charging_needs`);
    p = (await charging.progress(Number(ids['driver']), ids['session']!)) as Record<string, any>;
    expect(p['ev_info']).toBeNull();
    expect(p['ev_fit']).toBeNull();
  });
});
