import { createServer } from 'node:http';
import type { PoolClient } from 'pg';
import { createDb, type Db } from '../src/db/db.module.js';
import { createDriverListener } from '../src/driver/driver.http.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import type { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { searchStations, type StationSearchInput } from '../src/sessions/station-search.js';
import { currentTariffPriceSql, driverTariffPreviews } from '../src/sessions/tariff-preview.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;
describeDb('T238 current unit price and physical ultra-fast gun discovery', () => {
  let db: Db;
  let c: PoolClient;
  let op: string;
  let driver: string;
  let vehicle: string;
  let today: string;
  let seq = 0;
  const q = async (sql: string, values: unknown[] = []) => (await c.query(sql, values)).rows;
  const one = async (sql: string, values: unknown[] = []) => String((await q(sql, values))[0].id);
  async function site(
    name: string,
    power: number | null = 150,
    type = 'ccs2',
    rated: number | null = 160,
  ) {
    const id = await one(
      `INSERT INTO sites(site_code,site_name,operator_id,latitude,longitude)
      VALUES($1,$2,$3,10.77,106.7) RETURNING id`,
      ['T238-' + ++seq, name, op],
    );
    const cp = await one(
      `INSERT INTO charge_points(serial_number,site_id,lifecycle,rated_power_kw,is_online,last_message_at)
      VALUES($1,$2,'in_service',$3,true,now()) RETURNING id`,
      ['T238-CP-' + seq, id, rated],
    );
    const gun = await one(
      `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at)
      VALUES($1,1,$2,$3,'Available',now()) RETURNING id`,
      [cp, type, power],
    );
    return { id, cp, gun };
  }
  async function tariff(
    siteId: string | null,
    price: number,
    from = '2020-01-01',
    start = '00:00',
    end = '24:00',
    band = 'normal',
    to: string | null = null,
  ) {
    await q(
      `INSERT INTO tariff_periods(operator_id,site_id,price_per_kwh_vnd,effective_from,effective_to,time_start,time_end,band)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [op, siteId, price, from, to, start, end, band],
    );
  }
  // Freeze only the tariff clock; freshness checks still use the actual server time.
  function clock(time: string, day = today): PoolClient {
    return {
      query: (sql: string, values?: unknown[]) =>
        c.query(
          sql.replaceAll("now() AT TIME ZONE 'Asia/Ho_Chi_Minh'", `TIMESTAMP '${day} ${time}'`),
          values,
        ),
    } as unknown as PoolClient;
  }
  const search = (input: StationSearchInput = {}, client = c) =>
    searchStations(client, driver, vehicle, input, 600000, 900000);
  beforeAll(async () => {
    db = createDb(url!);
    await resetAndMigrate(db.$client);
    c = await db.$client.connect();
    today = (
      await q(`SELECT to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD') AS day`)
    )[0].day;
    op = await one(
      `INSERT INTO operators(tax_code,legal_name) VALUES('T238-search','T238 Search') RETURNING id`,
    );
    driver = await one(
      `INSERT INTO users(email,full_name,role) VALUES('search@t238.test','Search','driver') RETURNING id`,
    );
    await q(
      `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t238',now())`,
      [driver],
    );
    const model =
      await one(`INSERT INTO vehicle_models(brand,model_name,connector_type,max_dc_kw,battery_capacity_kwh,rated_range_km)
      VALUES('T238','50 kW car','ccs2',50,60,350) RETURNING id`);
    vehicle = await one(
      `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number) VALUES($1,$2,'T238-01') RETURNING id`,
      [driver, model],
    );
  });
  beforeEach(async () => {
    await q('DELETE FROM tariff_periods');
    await q('DELETE FROM connectors');
    await q('DELETE FROM charge_points');
    await q('DELETE FROM sites');
  });
  afterAll(async () => {
    c?.release();
    await db?.$client.end();
  });

  it('orders the entire result by current unit price before slicing; numeric ID breaks ties and unknowns are last', async () => {
    const expensive = await site('A expensive');
    await q("SELECT setval(pg_get_serial_sequence('sites','id'),99,false)");
    const tie1 = await site('B tie');
    const tie2 = await site('C tie');
    const missing = await site('D missing');
    const cheapest = await site('Z cheapest');
    await tariff(expensive.id, 6000);
    await tariff(tie1.id, 3000);
    await tariff(tie2.id, 3000);
    await tariff(cheapest.id, 0);
    await tariff(cheapest.id, 20000, '2019-01-01');
    expect(
      (await search({ sort: 'name', page: 3, pageSize: 2 })).items.map((s) => s.site_id),
    ).toEqual([cheapest.id]);
    const pages = [];
    for (const page of [1, 2, 3]) pages.push(await search({ sort: 'price', page, pageSize: 2 }));
    expect(pages.map((p) => p.total)).toEqual([5, 5, 5]);
    expect(pages.flatMap((p) => p.items.map((s) => s.site_id))).toEqual([
      cheapest.id,
      tie1.id,
      tie2.id,
      expensive.id,
      missing.id,
    ]);
    expect(pages[0]!.items[0]!.tariff).toMatchObject({
      current: { price_per_kwh_vnd: 0 },
      max_price_per_kwh_vnd: 20000,
    });
  });

  it.each(['16:59:59', '17:00:00', '23:59:59', '00:00:00'])(
    'uses half-open ICT slots, newest effective site override and expired-site fallback at %s',
    async (time) => {
      const local = await site('Local');
      const fallback = await site('Fallback');
      const gap = await site('Gap');
      await tariff(null, 4000);
      await tariff(local.id, 1000, '2021-01-01', '00:00', '17:00');
      await tariff(local.id, 6000, '2021-01-01', '17:00', '24:00', 'peak');
      await tariff(local.id, 9000, '2020-01-01');
      await tariff(local.id, 100, '2100-01-01');
      await tariff(fallback.id, 100, '2020-01-01', '00:00', '24:00', 'normal', '2020-12-31');
      await tariff(gap.id, 500, '2021-01-01', '08:00', '09:00');
      const client = clock(time);
      const result = await search({ sort: 'price' }, client);
      expect(result.items.map((s) => s.site_id)).toEqual(
        time >= '17:00' ? [fallback.id, local.id, gap.id] : [local.id, fallback.id, gap.id],
      );
      const localPreview = result.items.find((s) => s.site_id === local.id)!.tariff!;
      expect(localPreview.current!.price_per_kwh_vnd).toBe(time >= '17:00' ? 6000 : 1000);
      expect(result.items.find((s) => s.site_id === gap.id)!.tariff!.current).toBeNull();
      const sqlPrice = (
        await client.query(`SELECT ${currentTariffPriceSql('$1', '$2')} AS price`, [local.id, op])
      ).rows[0].price;
      expect(Number(sqlPrice)).toBe(localPreview.current!.price_per_kwh_vnd);
    },
  );

  it('retains the captured ICT day and slot when preview is read across midnight', async () => {
    const s = await site('Midnight');
    const tomorrow = (await q("SELECT to_char($1::date+1,'YYYY-MM-DD') AS day", [today]))[0].day;
    await tariff(s.id, 1000, '2020-01-01', '00:00', '24:00', 'normal', today);
    await tariff(s.id, 9000, tomorrow);
    const previews = await driverTariffPreviews(clock('00:00:01', tomorrow), [s.id], {
      today,
      now_time: '23:59:59',
    });
    expect(previews.get(s.id)).toMatchObject({
      effective_date: today,
      current: { price_per_kwh_vnd: 1000 },
    });
  });

  it('requires compatible physical DC >=150; excludes AC, 149.9, incompatible and 160 kW CP with two 80 kW guns', async () => {
    await site('149.9', 149.9);
    const exact = await site('150', 150);
    const above = await site('160', 160);
    await site('AC', 160, 'type2');
    await site('Incompatible', 160, 'chademo');
    const shared = await site('Shared 160', 80);
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at)
      VALUES($1,2,'ccs2',80,'Available',now())`,
      [shared.cp],
    );
    await site('CP cap', 160, 'ccs2', 120);
    await site('Unknown gun cap', null);
    const gunOnly = await site('Gun only', 150, 'ccs2', null);
    const result = await search({
      chargingSpeed: 'ultra_fast',
      sort: 'price',
    } as StationSearchInput);
    expect(result.items.map((s) => s.site_id)).toEqual([exact.id, above.id, gunOnly.id]);
    expect(result.items[0]!.connectors[0]!.vehicle_fit.effective_kw).toBe(50);
  });

  it('requires speed and availability on the same gun, and returns only qualifying guns', async () => {
    const busy = await site('Fast busy', 150);
    await q(`UPDATE connectors SET status='Charging' WHERE id=$1`, [busy.gun]);
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at)
      VALUES($1,2,'type2',22,'Available',now())`,
      [busy.cp],
    );
    const ready = await site('Fast ready', 150);
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at)
      VALUES($1,2,'ccs2',75,'Available',now())`,
      [ready.cp],
    );
    const result = await search({
      chargingSpeed: 'ultra_fast',
      availability: 'available',
    } as StationSearchInput);
    expect(result.total).toBe(1);
    expect(result.items[0]!.site_id).toBe(ready.id);
    expect(result.items[0]!.connectors.map((x) => x.connector_id)).toEqual([ready.gun]);
    expect(
      (
        await search({ chargingSpeed: 'ultra_fast', availability: 'in_use' } as StationSearchInput)
      ).items[0]!.connectors.map((x) => x.connector_id),
    ).toEqual([busy.gun]);
    expect((await search()).items.find((s) => s.site_id === busy.id)!.connectors).toHaveLength(2);
  });

  it('combines text, radius, vehicle, availability, speed, price and smart selection', async () => {
    const s = await site('Combined fast', 160);
    await site('Slow', 80);
    const far = await site('Combined far', 160);
    await q(`UPDATE sites SET latitude=20 WHERE id=$1`, [far.id]);
    await tariff(s.id, 2000);
    const input = {
      chargingSpeed: 'ultra_fast',
      availability: 'available',
      query: 'Combined',
      latitude: 10.77,
      longitude: 106.7,
      radiusKm: 1,
      pageSize: 1,
    } as StationSearchInput;
    expect((await search({ ...input, sort: 'price' })).items.map((x) => x.site_id)).toEqual([s.id]);
    const result = await searchStations(
      c,
      driver,
      vehicle,
      { ...input, sort: 'smart' },
      600000,
      900000,
      undefined,
      true,
    );
    expect(result).toMatchObject({ total: 1, selection_mode: 'road_nearest' });
    expect(result.items[0]!.connectors.map((x) => x.connector_id)).toEqual([s.gun]);
    const smart = await searchStations(
      c,
      driver,
      vehicle,
      { ...input, sort: 'smart', socPercent: 50 },
      600000,
      900000,
      undefined,
      true,
    );
    expect(smart).toMatchObject({ total: 1, selection_mode: 'smart' });
    expect(smart.items[0]!.connectors.map((x) => x.connector_id)).toEqual([s.gun]);
  });

  it('keeps price ordering and preview on one snapshot during a concurrent tariff edit', async () => {
    const first = await site('First', 150);
    const second = await site('Second', 150);
    await tariff(first.id, 1000);
    await tariff(second.id, 2000);
    let edited = false;
    const raceDb = {
      $client: {
        connect: async () => {
          const real = await db.$client.connect();
          return {
            release: () => real.release(),
            query: async (sql: string, values?: unknown[]) => {
              const result = await real.query(sql, values);
              if (!edited && sql.includes('AS tariff_clock')) {
                edited = true;
                await db.$client.query(
                  'UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE site_id=$1',
                  [first.id],
                );
              }
              return result;
            },
          };
        },
      },
    } as unknown as Db;
    const service = new DriverChargingService(
      raceDb,
      new ConnectionRegistry(db),
      {} as ChargeSettlementService,
      {
        minimumStartVnd: 50000,
        cutoffReserveVnd: 10000,
        pointsExpiryMonths: 12,
        commandTimeoutMs: 150,
        stationStaleAfterMs: 600000,
      },
    );
    const result = await service.findStations(driver, vehicle, { sort: 'price' });
    expect(edited).toBe(true);
    expect(result.items.map((s) => [s.site_id, s.tariff?.current?.price_per_kwh_vnd])).toEqual([
      [first.id, 1000],
      [second.id, 2000],
    ]);
    expect(
      Number(
        (
          await q('SELECT price_per_kwh_vnd AS price FROM tariff_periods WHERE site_id=$1', [
            first.id,
          ])
        )[0].price,
      ),
    ).toBe(3000);
  });

  it('accepts the exact HTTP wire, rejects invalid or duplicate filters, and calls no route provider for price', async () => {
    const s = await site('HTTP', 150);
    await tariff(s.id, 3000);
    const service = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      {} as ChargeSettlementService,
      {
        minimumStartVnd: 50000,
        cutoffReserveVnd: 10000,
        pointsExpiryMonths: 12,
        commandTimeoutMs: 150,
        stationStaleAfterMs: 600000,
      },
    );
    const route = jest.fn();
    const http = createServer(
      createDriverListener(db, service, { devAuth: true }, { estimateStationRoads: route } as any),
    );
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(http.address() as { port: number }).port}/api/driver/v1/stations?vehicle_id=${vehicle}`;
    const headers = { 'X-Driver-Id': driver };
    try {
      const response = await fetch(
        base + '&sort=price&charging_speed=ultra_fast&availability=available&location_consent=true',
        { headers },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ total: 1, items: [{ site_id: s.id }] });
      expect(route).not.toHaveBeenCalled();
      for (const suffix of [
        '&charging_speed=fast',
        '&charging_speed=all',
        '&charging_speed=',
        '&charging_speed=ultra_fast&charging_speed=ultra_fast',
      ])
        expect((await fetch(base + suffix, { headers })).status).toBe(400);
      expect((await fetch(base + '&sort=price', { headers })).status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) =>
        http.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
