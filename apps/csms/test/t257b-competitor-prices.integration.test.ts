/**
 * T257 — bảng giá đối thủ (migration 0062) và `GET /api/admin/v1/competitor-prices` qua HTTP thật.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { MIGRATIONS_DIR, resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t257-2';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't257c', audience: 'dashboard' };
const PATH = '/api/admin/v1/competitor-prices';
const MIGRATION = path.join(MIGRATIONS_DIR, '0062_competitor-price-refs.sql');

type Body = Record<string, any>;

describeDb('T257 giá đối thủ (migration 0062 + HTTP)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];
  async function get(query = '', token: string | undefined = tokens['admin']) {
    const r = await fetch(`${base}${PATH}${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    const op = Number(
      (
        await q("INSERT INTO operators(tax_code,legal_name) VALUES('0400257002','Op') RETURNING id")
      )[0]!.id,
    );
    const site = Number(
      (
        await q(
          "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T257C',$1,'S') RETURNING id",
          [op],
        )
      )[0]!.id,
    );
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
    ] as const) {
      const id = Number(
        (
          await q(
            'INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id',
            [`${key}@t257c.test`, key, role, hash],
          )
        )[0]!.id,
      );
      if (key === 'admin') await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
      else
        await q(
          "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
          [id, op, site],
        );
    }
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t257c.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('migration nạp đúng 24 dòng T258; chạy lại file trên DB vừa dựng không lỗi, không nhân đôi', async () => {
    expect((await q('SELECT count(*)::int AS n FROM competitor_price_refs'))[0]!.n).toBe(24);
    await db.$client.query(readFileSync(MIGRATION, 'utf8'));
    expect((await q('SELECT count(*)::int AS n FROM competitor_price_refs'))[0]!.n).toBe(24);
    // Số chép nguyên: vài dòng tiêu biểu (giá lẻ, VAT không rõ, ngày nguồn chỉ có tháng).
    expect(
      await q(
        `SELECT operator, tier, price::text, currency, price_vnd::text, vat_included, source_date,
           check_date::text, confidence FROM competitor_price_refs
         WHERE (operator, tier) IN (('IONITY','direct (no account)'), ('Charge+','standard'),
           ('EverCharge','standard')) ORDER BY operator, price`,
      ),
    ).toEqual([
      {
        operator: 'Charge+',
        tier: 'standard',
        price: '6000.0000',
        currency: 'VND',
        price_vnd: '6000',
        vat_included: null,
        source_date: '2025-06',
        check_date: '2026-12-23',
        confidence: 'low',
      },
      {
        operator: 'Charge+',
        tier: 'standard',
        price: '8000.0000',
        currency: 'VND',
        price_vnd: '8000',
        vat_included: true,
        source_date: '2026-11-01',
        check_date: '2026-12-23',
        confidence: 'high',
      },
      expect.objectContaining({ operator: 'EverCharge', price: '2950.0000' }),
      expect.objectContaining({ operator: 'EverCharge', price: '3489.0000' }),
      {
        operator: 'IONITY',
        tier: 'direct (no account)',
        price: '0.7200',
        currency: 'EUR',
        price_vnd: '20660',
        vat_included: true,
        source_date: '2026-12-14',
        check_date: '2026-12-23',
        confidence: 'medium',
      },
    ]);
    await expect(
      q(
        `INSERT INTO competitor_price_refs(operator,country,tier,charger_type,item,time_band,price,
           currency,unit,price_vnd,source_url,source_date,check_date,confidence)
         VALUES('X','VN','t','DC','parking','all',1,'VND','per_kwh',1,'https://x','2026-12','2026-12-01','high')`,
      ),
    ).rejects.toThrow(/competitor_price_refs_item_check/);
  });

  it('GET: 24 dòng, Việt Nam trước, thứ tự ổn định; dòng low không làm mặc định; lọc country / item', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const items: Body[] = r.body.items;
    expect(items).toHaveLength(24);
    expect(items.slice(0, 14).every((x) => x.country === 'VN')).toBe(true);
    expect(items.slice(14).map((x) => x.country)).toEqual([
      ...Array(4).fill('DE'),
      ...Array(6).fill('US'),
    ]);
    expect(items[0]).toMatchObject({ operator: 'Charge+', item: 'energy' });
    expect((await get()).body.items.map((x: Body) => x.id)).toEqual(items.map((x) => x.id));
    const ionity = items.find((x) => x.tier === 'direct (no account)')!;
    expect(ionity).toEqual({
      id: expect.any(Number),
      operator: 'IONITY',
      country: 'DE',
      tier: 'direct (no account)',
      charger_type: 'DC',
      item: 'energy',
      time_band: 'all day',
      price: 0.72,
      currency: 'EUR',
      unit: 'per_kwh',
      price_vnd: 20660,
      vat_included: true,
      source_url: 'https://ladechef.de/tarife/ionity/',
      source_date: '2026-12-14',
      check_date: '2026-12-23',
      confidence: 'medium',
      note: 'Minimum price, some sites higher',
      stale: expect.any(Boolean),
      usable_as_default: true,
    });
    expect(items.filter((x) => !x.usable_as_default).map((x) => x.confidence)).toEqual([
      'low',
      'low',
      'low',
    ]);
    const vn = await get('?country=VN&item=idle');
    expect(vn.body.items.map((x: Body) => x.time_band)).toEqual([
      'minute 1-10',
      'minute 11-60',
      'minute 121+',
      'minute 61-120',
    ]);
    expect((await get('?item=energy')).body.items).toHaveLength(18);
    expect((await get('?country=JP')).body.items).toEqual([]);
  });

  it('stale: đúng 90 ngày chưa cũ, 91 ngày là cũ (ngày Việt Nam)', async () => {
    await q(
      `UPDATE competitor_price_refs SET check_date=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 90,
         updated_at=now() WHERE operator='V-Green' AND item='energy'`,
    );
    await q(
      `UPDATE competitor_price_refs SET check_date=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 91,
         updated_at=now() WHERE operator='EBOOST' AND tier='standard'`,
    );
    await q(
      `UPDATE competitor_price_refs SET check_date=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
         updated_at=now() WHERE operator NOT IN ('V-Green','EBOOST') OR item<>'energy'
           OR (operator='EBOOST' AND tier<>'standard')`,
    );
    const items: Body[] = (await get()).body.items;
    const pick = (operator: string, tier: string) =>
      items.find((x) => x.operator === operator && x.tier === tier && x.item === 'energy')!;
    expect(pick('V-Green', 'standard').stale).toBe(false);
    expect(pick('EBOOST', 'standard').stale).toBe(true);
    expect(items.filter((x) => x.stale)).toHaveLength(1);
  });

  it('400 query sai; 401; Operator 403; 405', async () => {
    for (const query of [
      '?country=vn',
      '?country=VNM',
      '?item=parking',
      '?x=1',
      '?item=energy&item=idle',
    ]) {
      const r = await get(query);
      expect([query, r.status, r.body.error]).toEqual([query, 400, 'invalid_input']);
    }
    expect((await get('', '')).status).toBe(401);
    expect((await get('', tokens['staff'])).status).toBe(403);
    const post = await fetch(`${base}${PATH}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens['admin']}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(post.status).toBe(405);
  });
});
