import { readTimeLeftBatch } from '../src/sessions/time-left-batch.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { readTimeLeft } from '../src/sessions/time-left-query.js';
const url = process.env['DATABASE_URL'];
(url ? describe : describe.skip)('time-left read model on PostgreSQL', () => {
  let db: Db;
  let cp: string;
  let connector: string;
  let session: string;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const settlement = {
    meteredProgress: async () => ({
      consumedMilliWh: 2000000n,
      fresh: true,
      bounds: null,
      estimateVnd: null,
      costQuality: 'unknown',
      pricingClock: 'cp',
    }),
  } as unknown as ChargeSettlementService;
  beforeAll(async () => {
    db = createDb(url!);
    db.$client.options.max = 1;
    await resetAndMigrate(db.$client);
    const op = (
      await q("INSERT INTO operators(tax_code,legal_name) VALUES('TL1','TL') RETURNING id")
    )[0].id;
    const site = (
      await q(
        "INSERT INTO sites(site_code,operator_id,site_name,address) VALUES('TL',$1,'TL','TL') RETURNING id",
        [op],
      )
    )[0].id;
    cp = (
      await q(
        "INSERT INTO charge_points(serial_number,site_id,model,lifecycle,is_online,current_epoch,last_message_at,online_changed_at) VALUES('TL',$1,'TL','in_service',true,1,now(),now()-interval '1 hour') RETURNING id",
        [site],
      )
    )[0].id;
    connector = (
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at) VALUES($1,1,'Charging',now()) RETURNING id",
        [cp],
      )
    )[0].id;
    await q(
      "INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,now()-interval '1 hour')",
      [cp],
    );
    session = (
      await q(
        "INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,billing_mode,limit_value,cp_started_at,received_started_at,meter_start_wh) VALUES($1,$2,1,'TL','free_vend','unattributed','active','timed',32,now()+interval '1 day',now()-interval '10 minutes',0) RETURNING id",
        [connector, cp],
      )
    )[0].id;
  });
  afterAll(async () => {
    await db?.$client.end();
  });
  const read = async () => {
    const c = await db.$client.connect();
    try {
      return await readTimeLeft(c, connector, settlement, 600000);
    } finally {
      c.release();
    }
  };
  it('uses received start clock and omits private identifiers', async () => {
    const e = await read();
    expect(e).toMatchObject({ kind: 'limit', min_minutes: 20, max_minutes: 25 });
    expect(JSON.stringify(e)).not.toMatch(/driver_id|session_id|id_tag/);
  });
  it('reads current epoch aggregate power, excluding replay/wrong phase/unit', async () => {
    await q("UPDATE sessions SET billing_mode='energy_kwh',limit_value=23000 WHERE id=$1", [
      session,
    ]);
    const anchor = (await q('SELECT now() AS at'))[0].at;
    for (const minutes of [5, 3, 1, 0])
      await q(
        "INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,epoch) VALUES($1,$3::timestamptz-$2*interval '1 minute',$3::timestamptz-$2*interval '1 minute','Power.Active.Import',60,'kW',1)",
        [session, minutes, anchor],
      );
    for (const [unit, phase, replayed, epoch] of [
      ['A', null, false, 1],
      ['W', 'L1', false, 1],
      ['W', null, true, 1],
      ['W', null, false, 0],
    ])
      await q(
        "INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,phase,replayed,epoch) VALUES($1,now(),now(),'Power.Active.Import',0,$2,$3,$4,$5)",
        [session, unit, phase, replayed, epoch],
      );
    expect(await read()).toMatchObject({ kind: 'limit', min_minutes: 20, max_minutes: 25 });
    await q("UPDATE sessions SET billing_mode='full' WHERE id=$1", [session]);
  });
  it('uses only completed valid charge-point history survivors', async () => {
    for (const duration of [5, 20, 30, 40])
      await q(
        "INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,billing_mode,cp_started_at,received_started_at,received_stopped_at,meter_start_wh,meter_stop_wh,energy_wh) VALUES($1,$2,1,'H','free_vend','unattributed','reconciled','full',now()-interval '1 day',now()-interval '1 day',now()-interval '1 day'+$3*interval '1 minute',0,1000,1000)",
        [connector, cp, duration],
      );
    expect(await read()).toMatchObject({
      kind: 'history',
      sample_count: 3,
      min_minutes: 5,
      max_minutes: 30,
    });
  });
  it('does not predict unplug time for Finishing or offline', async () => {
    await q("UPDATE connectors SET status='Finishing' WHERE id=$1", [connector]);
    expect(await read()).toMatchObject({ kind: 'unknown', reason: 'finishing' });
    await q('UPDATE charge_points SET is_online=false WHERE id=$1', [cp]);
    expect(await read()).toMatchObject({ kind: 'unknown', reason: 'charge_point_offline' });
  });
  it('shares progress client with a one-connection pool and enforces ownership', async () => {
    await q('UPDATE charge_points SET is_online=true,last_message_at=now() WHERE id=$1', [cp]);
    await q("UPDATE connectors SET status='Charging' WHERE id=$1", [connector]);
    await q("UPDATE sessions SET billing_mode='timed',limit_value=32 WHERE id=$1", [session]);
    const driver = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('tl@test.test','TL','driver') RETURNING id",
      )
    )[0].id;
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'TL',now())", [
      driver,
    ]);
    await q('UPDATE sessions SET driver_id=$1 WHERE id=$2', [driver, session]);
    const service = new DriverChargingService(db, new ConnectionRegistry(db), settlement, {
      minimumStartVnd: 50000,
      cutoffReserveVnd: 10000,
      pointsExpiryMonths: 12,
      commandTimeoutMs: 30000,
      stationStaleAfterMs: 600000,
    });
    expect(await service.connectorTimeLeft(Number(driver), Number(connector))).toMatchObject({
      kind: 'limit',
    });
    for (const status of ['suspended', 'closed']) {
      await q('UPDATE users SET account_status=$1 WHERE id=$2', [status, driver]);
      await expect(service.connectorTimeLeft(Number(driver), Number(connector))).rejects.toThrow(
        'forbidden',
      );
    }
    await q("UPDATE users SET account_status='active' WHERE id=$1", [driver]);
    await expect(
      service.connectorTimeLeft(Number(driver) + 99999, Number(connector)),
    ).rejects.toThrow('forbidden');
    const progress = await service.progress(Number(driver), Number(session));
    expect(progress.time_left).toMatchObject({ kind: 'limit', min_minutes: 20, max_minutes: 25 });
    await expect(service.progress(Number(driver), Number(session) + 99999)).rejects.toThrow(
      'not_found',
    );
  });
  it('uses fresh observed SoC as a bulk milestone, not charging end', async () => {
    await q("UPDATE sessions SET billing_mode='full',limit_value=NULL WHERE id=$1", [session]);
    await q(
      "UPDATE charge_points SET model_id=(SELECT id FROM charge_point_models WHERE code='RHDC120K-YJ-EU') WHERE id=$1",
      [cp],
    );
    await q('UPDATE connectors SET max_power_kw=60 WHERE id=$1', [connector]);
    await q(
      'INSERT INTO session_ev_charging_needs(session_id,ev_max_voltage_v,ev_max_current_a,ev_max_power_w,ev_energy_capacity_wh,state_of_charge,cp_timestamp) VALUES($1,450,200,60000,60000,40,now())',
      [session],
    );
    expect(await read()).toMatchObject({ kind: 'soc_curve', target: 'bulk_soc', target_soc: 80 });
    await q(
      "UPDATE session_ev_charging_needs SET cp_timestamp=now()-interval '1 hour' WHERE session_id=$1",
      [session],
    );
    expect(await read()).toMatchObject({ kind: 'history', target: 'charging_end' });
  });

  it('projects amount limits from canonical metered cost and CSMS fallback tariff', async () => {
    await q("UPDATE sessions SET billing_mode='amount_vnd',limit_value=60000 WHERE id=$1", [
      session,
    ]);
    await q(
      "INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from) SELECT st.operator_id,'normal','00:00','24:00',3000,current_date-1 FROM charge_points cp JOIN sites st ON st.id=cp.site_id WHERE cp.id=$1",
      [cp],
    );
    const anchor = (await q('SELECT now() AS at'))[0].at;
    for (const m of [5, 3, 1, 0])
      await q(
        "INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,epoch) VALUES($1,$3::timestamptz-$2*interval '1 minute',$3::timestamptz-$2*interval '1 minute','Energy.Active.Import.Register',2000-$2*200,'Wh',1)",
        [session, m, anchor],
      );
    const policy = {
      minimumStartVnd: 50000,
      cutoffReserveVnd: 10000,
      pointsExpiryMonths: 12,
      commandTimeoutMs: 30000,
      stationStaleAfterMs: 600000,
    };
    const real = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
    );
    const c = await db.$client.connect();
    try {
      expect(await readTimeLeft(c, connector, real, 600000)).toMatchObject({
        kind: 'limit',
        basis: 'canonical_tariff_remaining_budget',
        min_minutes: 15,
        max_minutes: 20,
        target: 'charging_end',
      });
    } finally {
      c.release();
    }
  });
  it('batch reads every candidate using bounded queries and no billing-service calls', async () => {
    await q("UPDATE sessions SET billing_mode='timed',limit_value=32 WHERE id=$1", [session]);
    const second = (
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at) VALUES($1,2,'Charging',now()) RETURNING id",
        [cp],
      )
    )[0].id;
    const c = await db.$client.connect();
    const spy = jest.spyOn(c, 'query');
    try {
      const estimates = await readTimeLeftBatch(c, [connector, second], 600000);
      expect(estimates.get(String(connector))).toMatchObject({
        kind: 'limit',
        target: 'charging_end',
        min_minutes: 20,
        max_minutes: 25,
      });
      expect(spy.mock.calls.length).toBe(4);
      expect(estimates.size).toBe(2);
      expect(estimates.get(String(second))).toMatchObject({
        kind: 'unknown',
        reason: 'not_in_use',
      });
      expect(JSON.stringify([...estimates.values()])).not.toMatch(/driver_id|session_id|id_tag/);
    } finally {
      spy.mockRestore();
      c.release();
    }
  });

  it.each([
    [null, 'now()', 'limit'],
    ["now()-interval '1 hour'", 'now()', 'limit'],
    ['now()', "now()-interval '1 minute'", 'unknown'],
    [null, 'NULL', 'unknown'],
    [null, "now()+interval '1 minute'", 'unknown'],
  ])(
    'batch and connector agree on online boundary %s / status %s',
    async (online, status, kind) => {
      await q("UPDATE sessions SET billing_mode='timed',limit_value=32 WHERE id=$1", [session]);
      await q(
        `UPDATE charge_points SET is_online=true,last_message_at=now(),online_changed_at=${online ?? 'NULL'} WHERE id=$1`,
        [cp],
      );
      await q(`UPDATE connectors SET status='Charging',status_changed_at=${status} WHERE id=$1`, [
        connector,
      ]);
      const c = await db.$client.connect();
      try {
        const one = await readTimeLeft(c, connector, settlement, 600000);
        const batch = (await readTimeLeftBatch(c, [connector], 600000)).get(String(connector));
        expect(one.kind).toBe(kind);
        expect(batch).toMatchObject({ kind: one.kind, reason: one.reason });
      } finally {
        c.release();
        await q("UPDATE charge_points SET online_changed_at=now()-interval '1 hour' WHERE id=$1", [
          cp,
        ]);
        await q('UPDATE connectors SET status_changed_at=now() WHERE id=$1', [connector]);
      }
    },
  );

  it('batch energy rejects resets and stale/offline forecasts', async () => {
    await q(
      "UPDATE sessions SET billing_mode='energy_kwh',limit_value=23000,cp_started_at=received_started_at WHERE id=$1",
      [session],
    );
    const readBatch = async () => {
      const c = await db.$client.connect();
      try {
        return (await readTimeLeftBatch(c, [connector], 600000)).get(String(connector));
      } finally {
        c.release();
      }
    };
    expect(await readBatch()).toMatchObject({ kind: 'limit', target: 'charging_end' });
    await q(
      "UPDATE meter_values SET value=5000 WHERE session_id=$1 AND measurand='Energy.Active.Import.Register' AND value=1000",
      [session],
    );
    expect(await readBatch()).toMatchObject({
      kind: 'history',
      fallback_reasons: expect.arrayContaining(['limit_evidence_unavailable']),
    });
    await q("UPDATE charge_points SET last_message_at=now()-interval '1 hour' WHERE id=$1", [cp]);
    expect(await readBatch()).toMatchObject({ kind: 'unknown', reason: 'stale_status' });
    await q('UPDATE charge_points SET is_online=false WHERE id=$1', [cp]);
    expect(await readBatch()).toMatchObject({ kind: 'unknown', reason: 'charge_point_offline' });
  });

  it('keeps single and batch source semantics equal for supported evidence', async () => {
    await q('UPDATE charge_points SET is_online=true,last_message_at=now() WHERE id=$1', [cp]);
    await q(
      "UPDATE meter_values SET value=1000 WHERE session_id=$1 AND measurand='Energy.Active.Import.Register' AND value=5000",
      [session],
    );
    const policy = {
      minimumStartVnd: 50000,
      cutoffReserveVnd: 10000,
      pointsExpiryMonths: 12,
      commandTimeoutMs: 30000,
      stationStaleAfterMs: 600000,
    };
    const real = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
    );
    for (const mode of ['timed', 'energy_kwh', 'full', 'soc']) {
      await q('UPDATE sessions SET billing_mode=$2,limit_value=$3 WHERE id=$1', [
        session,
        mode === 'soc' ? 'full' : mode,
        mode === 'timed' ? 32 : mode === 'energy_kwh' ? 23000 : null,
      ]);
      await q(
        "UPDATE session_ev_charging_needs SET received_at=now(),cp_timestamp=CASE WHEN $2 THEN now() ELSE now()-interval '1 hour' END WHERE session_id=$1",
        [session, mode === 'soc'],
      );
      const c = await db.$client.connect();
      try {
        const single = await readTimeLeft(c, connector, real, 600000);
        const batch = (await readTimeLeftBatch(c, [connector], 600000)).get(String(connector))!;
        expect(batch).toMatchObject({
          kind: single.kind,
          target: single.target,
          min_minutes: single.min_minutes,
          max_minutes: single.max_minutes,
          sample_count: single.sample_count,
        });
        expect(batch.kind).toBe(
          mode === 'soc' ? 'soc_curve' : mode === 'full' ? 'history' : 'limit',
        );
      } finally {
        c.release();
      }
    }
  });
  it('uses exactly four set queries for fifty candidate connectors and exposes query plans', async () => {
    const added = await q(
      "WITH cp AS (INSERT INTO charge_points(serial_number,site_id,model,lifecycle,is_online,current_epoch,last_message_at,online_changed_at) SELECT 'BATCH-'||g,site_id,'TL','in_service',true,1,now(),now()-interval '1 hour' FROM charge_points CROSS JOIN generate_series(1,25) g WHERE id=$1 RETURNING id), cn AS (INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at) SELECT cp.id,n,'Charging',now() FROM cp CROSS JOIN generate_series(1,2) n RETURNING id,charge_point_id,connector_no) INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,billing_mode,limit_value,cp_started_at,received_started_at,meter_start_wh) SELECT id,charge_point_id,connector_no,'BT','free_vend','unattributed','active','timed',10,now()-interval '2 minutes',now()-interval '2 minutes',0 FROM cn RETURNING connector_id::text",
      [cp],
    );
    const ids = added.map((r) => r.connector_id);
    expect(ids).toHaveLength(50);
    const c = await db.$client.connect();
    const spy = jest.spyOn(c, 'query');
    try {
      const estimates = await readTimeLeftBatch(c, ids, 600000);
      expect(estimates.size).toBe(50);
      expect(spy.mock.calls).toHaveLength(4);
      for (const estimate of estimates.values())
        expect(estimate).toMatchObject({ kind: 'limit', min_minutes: 5, max_minutes: 10 });
      const queries = spy.mock.calls.map((args) => ({
        sql: args[0] as unknown as string,
        params: args[1],
      }));
      spy.mockRestore();
      const plans = [];
      for (const query of queries) {
        const plan = (
          await c.query('EXPLAIN (FORMAT JSON) ' + query.sql, query.params as unknown[])
        ).rows[0]['QUERY PLAN'][0].Plan;
        plans.push({ node: plan['Node Type'], cost: plan['Total Cost'], rows: plan['Plan Rows'] });
      }
      console.info('time-left batch EXPLAIN (synthetic 50 connectors)', plans);
    } finally {
      spy.mockRestore();
      c.release();
    }
  });
});
