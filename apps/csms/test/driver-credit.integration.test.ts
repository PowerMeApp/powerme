import { createDb, type Db } from '../src/db/db.module.js';
import { creditTransactions } from '../src/driver/driver-credit.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

// Local fixtures require an explicit disposable DB; CI may use its loopback service DB.
const explicitUrl = process.env['CREDIT_BOOKING_TEST_DATABASE_URL'];
const url =
  explicitUrl ??
  (process.env['GITHUB_ACTIONS'] === 'true' ? process.env['DATABASE_URL'] : undefined);
if (url) {
  const target = new URL(url);
  const safeDatabase =
    explicitUrl !== undefined
      ? /^\/credit_booking_test_[a-z0-9_]+$/.test(target.pathname)
      : target.pathname === '/powerme_test';
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !safeDatabase) {
    throw new Error('credit_booking_requires_disposable_loopback_database');
  }
}
const describeDb = url ? describe : describe.skip;

describeDb('driver/admin shared credit booking projection', () => {
  let db: Db;
  let driver: string;
  let other: string;
  let ownReservation: string;
  let foreignReservation: string;
  const id = async (sql: string, params: unknown[] = []) =>
    String((await db.$client.query(sql, params)).rows[0].id);

  beforeAll(async () => {
    db = createDb(url!);
    await resetAndMigrate(db.$client);
    const newDriver = async (name: string) => {
      const user = await id(
        "INSERT INTO users(email,full_name,role) VALUES($1,$2,'driver') RETURNING id",
        [name + '@credit.test', name],
      );
      await db.$client.query(
        "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'test',now())",
        [user],
      );
      return user;
    };
    driver = await newDriver('owner');
    other = await newDriver('other');
    const account = await id('INSERT INTO credit_accounts(driver_id) VALUES($1) RETURNING id', [
      driver,
    ]);
    const otherAccount = await id(
      'INSERT INTO credit_accounts(driver_id) VALUES($1) RETURNING id',
      [other],
    );
    const cp = await id(
      "INSERT INTO charge_points(serial_number) VALUES('CREDIT-LINK') RETURNING id",
    );
    const connector = await id(
      'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id',
      [cp],
    );
    const booking = (owner: string, number: number) =>
      id(
        `INSERT INTO reservations(driver_id,connector_id,reservation_no,status,hold_mode,expires_at)
       VALUES($1,$2,$3,'cancelled_late','csms_only',now()+interval '5 minutes') RETURNING id`,
        [owner, connector, number],
      );
    ownReservation = await booking(driver, 42);
    foreignReservation = await booking(other, 99);
    await db.$client.query(
      `INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,balance_after_vnd,reservation_id,adjustment_reason,created_at)
       VALUES($1,1,'adjustment',50000,50000,NULL,'manual','2026-12-04T03:00:00Z'),
             ($1,2,'reservation_fee',-10000,40000,$2,NULL,'2026-12-04T03:00:00Z'),
             ($1,3,'reservation_fee',-10000,30000,$3,NULL,'2026-12-04T03:00:00Z'),
             ($4,1,'adjustment',1000,1000,NULL,'manual','2026-12-04T03:00:00Z')`,
      [account, ownReservation, foreignReservation, otherAccount],
    );
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('projects the public number, leaves unlinked/foreign rows visible with null, and preserves order/amounts', async () => {
    const page = await creditTransactions(db, driver, new URLSearchParams());
    expect(page.total).toBe(3);
    expect(
      page.items.map((r) => [r.entry_no, r.amount_vnd, r.reservation_id, r.reservation_no]),
    ).toEqual([
      [3, -10000, foreignReservation, null],
      [2, -10000, ownReservation, 42],
      [1, 50000, null, null],
    ]);
    expect(Number(ownReservation)).not.toBe(42);
    expect(page.items[1]).toMatchObject({
      session_id: null,
      top_up_id: null,
      adjustment_reason: null,
      balance_after_vnd: 40000,
    });
  });

  it('keeps filtered pagination and beyond-end totals under the shared join', async () => {
    const filters = {
      transaction_type: 'reservation_fee',
      from: '2026-12-04',
      to: '2026-12-04',
      page_size: '1',
    };
    const page = await creditTransactions(
      db,
      driver,
      new URLSearchParams({ ...filters, page: '2' }),
    );
    expect(page).toMatchObject({
      total: 2,
      page: 2,
      page_size: 1,
      items: [{ reservation_id: ownReservation, reservation_no: 42 }],
    });
    const end = await creditTransactions(
      db,
      driver,
      new URLSearchParams({ ...filters, page: '3' }),
    );
    expect(end).toEqual({ items: [], total: 2, page: 3, page_size: 1 });
  });

  it('does not leak the linked reservation into its actual owner ledger', async () => {
    const page = await creditTransactions(db, other, new URLSearchParams());
    expect(page.total).toBe(1);
    expect(page.items).toMatchObject([
      { transaction_type: 'adjustment', reservation_id: null, reservation_no: null },
    ]);
    expect(await creditTransactions(db, '9223372036854775807', new URLSearchParams())).toEqual({
      items: [],
      total: 0,
      page: 1,
      page_size: 20,
    });
  });
});
