jest.mock('jose', () => ({}));
import { Pool } from 'pg';
import type { Db } from '../src/db/db.module.js';
import { listReservations } from '../src/operator-api/reservations.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;
describeDb('dashboard historical driver name filtering', () => {
  let db: Db;
  const q = async (sql: string, values: unknown[] = []) =>
    (await db.$client.query(sql, values)).rows;
  const one = async (sql: string, values: unknown[] = []) => String((await q(sql, values))[0].id);
  beforeAll(async () => {
    const target = url ? new URL(url) : null;
    if (
      !target ||
      !['127.0.0.1', 'localhost'].includes(target.hostname) ||
      target.pathname !== '/powerme_test'
    )
      throw Error('Requires isolated loopback powerme_test');
    db = { $client: new Pool({ connectionString: url }) } as unknown as Db;
    await resetAndMigrate(db.$client);
  });
  afterAll(async () => {
    await db?.$client.end();
  });
  it('matches closed drivers, isolates sites, escapes literal wildcards, pages and masks names', async () => {
    const operator = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('NAME-FILTER','Filter') RETURNING id",
    );
    const driver = await one(
      "INSERT INTO users(email,full_name,role,account_status) VALUES('filter@test.local','Nguyễn An%_','driver','closed') RETURNING id",
    );
    await q(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'test',now())",
      [driver],
    );
    const siteIds: string[] = [];
    for (const code of ['ONE', 'TWO']) {
      const site = await one(
        'INSERT INTO sites(site_code,site_name,operator_id) VALUES($1::text,$1::text,$2) RETURNING id',
        [code, operator],
      );
      siteIds.push(site);
      const cp = await one(
        'INSERT INTO charge_points(serial_number,site_id) VALUES($1,$2) RETURNING id',
        [code, site],
      );
      const gun = await one(
        'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id',
        [cp],
      );
      await q(
        "INSERT INTO reservations(driver_id,connector_id,status,hold_mode,created_at,expires_at) VALUES($1,$2,'expired_no_show','reserve_now',now()-interval '1 hour',now()-interval '30 minutes')",
        [driver, gun],
      );
    }
    const principal = {
      userId: '1',
      role: 'operator_staff' as const,
      operatorId: operator,
      siteId: siteIds[0],
    };
    const search = (name: string, page = 1) =>
      listReservations(
        db,
        principal,
        new URLSearchParams({ driver_q: name, page: String(page), page_size: '1' }),
      );
    const result = await search('nguyễn');
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      driver_id: driver,
      site_id: siteIds[0],
      driver_name: 'N*** A***',
    });
    expect(JSON.stringify(result)).not.toContain('Nguyễn An');
    expect((await search('An%_')).total).toBe(1);
    expect((await search('An__')).total).toBe(0);
    expect((await search('nguyễn', 2)).items).toEqual([]);
    const admin = await listReservations(
      db,
      { userId: '1', role: 'admin' },
      new URLSearchParams({ driver_q: 'nguyễn' }),
    );
    expect(admin.total).toBe(2);
    await expect(
      listReservations(
        db,
        principal,
        new URLSearchParams({ driver_q: 'nguyễn', site_id: siteIds[1]! }),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});
