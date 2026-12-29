import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { applyMigration } from './db-embedded.mjs';
import { anchorTime, buildHistory, extraModels, periods } from './history-90d-model.mjs';
import { records } from './history-90d-records.mjs';
import { checkDriverPassword, checkStaffPassword, checkPassword } from '../scripts/seed-demo.mjs';

const loadSql = (file) => readFile(new URL(file, import.meta.url), 'utf8');

export function validateTarget(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Thiếu T248_DATABASE_URL của database local riêng.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/powerme_t248_[a-z0-9_]{1,38}$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'T248 cần database loopback có tên powerme_t248_*, URL không có tùy chọn kết nối.',
    );
  }
  return url.pathname.slice(1);
}

const tables = {
  model: 'code text,kw int,types text[],amps int',
  site: 'code text,operator int,name text,lat numeric,lon numeric,opens int',
  point: 'key int,site text,code text,types text[],kw int',
  period:
    'i int,start_time text,end_time text,days smallint[],band text,first_rate int,second_rate int',
  driver: 'n int,name text,rfid boolean,brand text,model text,second_brand text,second_model text',
  session:
    'n int,point int,gun int,driver int,second boolean,origin text,start bigint,stop bigint,meter bigint,wh bigint,fault boolean,offline boolean,promo boolean,cost bigint,review boolean,failed boolean,dense boolean,version int',
  segment:
    'n int,period int,version int,start bigint,stop bigint,wh bigint,amount bigint,exact bigint',
  booking:
    'n int,session int,driver int,second boolean,point int,gun int,state text,created bigint,expires bigint,ended bigint,band text',
  topup: 'n int,driver int,at bigint,amount bigint,status text,used int',
  refund: 'topup int,status text,at bigint',
  ledger: 'driver int,at bigint,type text,amount bigint,ref int,entry int,balance bigint',
  loyalty: 'driver int,at bigint,type text,points bigint,ref int,entry int',
  adjustment: 'n int,driver int,at bigint,amount bigint',
};

async function stageRows(client, name, rows) {
  await client.query(`CREATE TEMP TABLE h90_${name} (${tables[name]}) ON COMMIT DROP`);
  for (let offset = 0; offset < rows.length; offset += 5000) {
    await client.query(
      `INSERT INTO h90_${name} SELECT * FROM jsonb_populate_recordset(NULL::h90_${name},$1::jsonb)`,
      [JSON.stringify(rows.slice(offset, offset + 5000))],
    );
  }
}

async function writeSamples(client, samples) {
  for (let i = 0; i < samples.length; i += 5000) {
    await client.query(
      `
      INSERT INTO meter_values (session_id,cp_timestamp,received_at,measurand,value,unit,context)
      SELECT s.id,to_timestamp((j->>1)::bigint),
        to_timestamp(CASE WHEN s.offline AND (j->>1)::bigint>=s.stop-15 THEN s.stop+60 ELSE (j->>1)::bigint END),
        x.measure,round(x.value,3),x.unit,CASE WHEN (j->>1)::bigint=s.stop THEN 'Transaction.End' ELSE 'Sample.Periodic' END
      FROM jsonb_array_elements($1::jsonb) j JOIN h90_sessions s ON s.n=(j->>0)::int
      CROSS JOIN LATERAL (VALUES ('Energy.Active.Import.Register',(j->>2)::numeric,'Wh'),
        ('Power.Active.Import',(j->>3)::numeric,'kW'),('Voltage',(j->>4)::numeric,'V'),
        ('Current.Import',(j->>5)::numeric,'A'),('SoC',(j->>6)::numeric,'Percent'),
        ('Power.Offered',(j->>7)::numeric,'kW')) x(measure,value,unit)
      WHERE x.value IS NOT NULL`,
      [JSON.stringify(samples.slice(i, i + 5000))],
    );
  }
}

export async function seedHistory90d({
  url,
  anchor,
  seed = 247,
  prepare = false,
  staffPassword,
  driverPassword,
  chargePointPassword,
}) {
  const target = validateTarget(url);
  const anchorSeconds = anchorTime(anchor);
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Seed phải là số nguyên không dấu 32 bit.');
  const passwordError =
    checkStaffPassword(staffPassword) ??
    checkDriverPassword(driverPassword) ??
    (chargePointPassword ? checkPassword(chargePointPassword) : null);
  if (passwordError) throw new Error(passwordError);
  const hash =
    staffPassword || driverPassword || chargePointPassword
      ? (await import('../dist/stations/charge-point-credential.js')).hashChargePointPassword
      : null;
  const staffHash = staffPassword ? await hash(staffPassword) : null;
  const driverHash = driverPassword ? await hash(driverPassword) : null;
  const chargePointHash = chargePointPassword ? await hash(chargePointPassword) : null;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const {
      rows: [db],
    } = await client.query('SELECT current_database() AS db, inet_server_addr()::text AS ip');
    if (db.db !== target || !['127.0.0.1/32', '::1/128', '127.0.0.1', '::1'].includes(db.ip))
      throw new Error('Database đích không phải PostgreSQL loopback dành riêng cho T248.');
    await client.query('SELECT pg_advisory_lock(248)');
    if (prepare) {
      const {
        rows: [entry],
      } = await client.query("SELECT to_regclass('public._migrations') IS NOT NULL AS initialized");
      if (!entry.initialized) {
        const {
          rows: [shape],
        } = await client.query(
          "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'",
        );
        if (shape.n) throw new Error('Cần database rỗng để chạy --prepare.');
        await applyMigration(client);
      }
    }
    // Các seed nền tự quản lý giao dịch. Dữ liệu T248 được ghi và kiểm tra bên dưới trong một giao dịch riêng.
    if (prepare) {
      const { rowCount } = await client.query(
        "SELECT 1 FROM sites WHERE site_code='HCM-APP-TD-04'",
      );
      if (!rowCount) {
        await client.query(await loadSql('seed.sql'));
        await client.query(await loadSql('seed-app.sql'));
      }
    }
    await client.query('BEGIN');
    await client.query("SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'");
    await client.query(`CREATE TABLE IF NOT EXISTS demo_history_90d_run (
      singleton boolean PRIMARY KEY CHECK(singleton), anchor date NOT NULL, seed bigint NOT NULL, summary jsonb NOT NULL)`);
    const previous = (
      await client.query('SELECT anchor::text,seed::text,summary FROM demo_history_90d_run')
    ).rows[0];
    if (previous) {
      if (previous.anchor !== anchor || Number(previous.seed) !== seed)
        throw new Error('DB đã có bộ T248 khác. Tạo database riêng mới để đổi ngày neo hoặc seed.');
      await client.query('COMMIT');
      return { reused: true, ...previous.summary };
    }
    if (staffHash)
      await client.query(
        "UPDATE users SET password_hash=$1,updated_at=now() WHERE email='admin.demo@powerme.test' AND password_hash IS NULL",
        [staffHash],
      );

    const h = records(buildHistory(anchor, seed));
    const {
      rows: [{ id: admin }],
    } = await client.query("SELECT id FROM users WHERE email='admin.demo@powerme.test'");
    await client.query(
      `CREATE TEMP TABLE h90_parameters (begin_at timestamptz,end_at timestamptz,admin_id bigint,staff_hash text,driver_hash text,charge_point_hash text) ON COMMIT DROP`,
    );
    await client.query(
      'INSERT INTO h90_parameters VALUES(to_timestamp($1),to_timestamp($2),$3,$4,$5,$6)',
      [h.start, anchorSeconds, admin, staffHash, driverHash, chargePointHash],
    );
    const driverRows = [
      ...h.drivers.map((d) => ({
        n: d.n,
        name: d.name,
        rfid: d.rfid,
        brand: d.vehicle.brand,
        model: d.vehicle.modelName,
        second_brand: d.second?.brand,
        second_model: d.second?.modelName,
      })),
      { n: 741, name: 'Tài xế kiểm thử RFID', rfid: true, brand: 'VinFast', model: 'VF 8 Plus' },
    ];
    const input = {
      model: extraModels,
      site: h.inventory,
      point: h.inventory.flatMap((s) =>
        s.points.map((p) => ({ key: p.key, site: s.code, code: p.code, types: p.types, kw: p.kw })),
      ),
      period: periods.map((p) => ({
        i: p.i,
        start_time: p.start,
        end_time: p.end,
        days: p.days,
        band: p.band,
        first_rate: p.first,
        second_rate: p.second,
      })),
      driver: driverRows,
      session: h.data,
      segment: h.segments,
      booking: h.bookings,
      topup: h.finance.topups,
      refund: h.finance.refunds,
      ledger: h.finance.ledger,
      loyalty: h.finance.loyalty,
      adjustment: h.finance.adjustments,
    };
    for (const [name, rows] of Object.entries(input)) await stageRows(client, name, rows);
    for (const phase of ['inventory', 'sessions', 'finance'])
      await client.query(await loadSql(`history-90d-${phase}.sql`));
    await writeSamples(client, h.samples);
    const {
      rows: [summary],
    } = await client.query(await loadSql('history-90d-check.sql'));
    if (Object.keys(summary.violations).length)
      throw new Error('Dữ liệu không đạt: ' + JSON.stringify(summary.violations));
    summary.digest = createHash('sha256')
      .update(JSON.stringify(input))
      .update(JSON.stringify(h.samples))
      .digest('hex');
    await client.query('INSERT INTO demo_history_90d_run VALUES(true,$1::date,$2,$3)', [
      anchor,
      seed,
      summary,
    ]);
    await client.query('COMMIT');
    return { reused: false, ...summary };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({
      options: {
        anchor: { type: 'string' },
        seed: { type: 'string', default: '247' },
        prepare: { type: 'boolean' },
        help: { type: 'boolean' },
      },
    });
    if (values.help) {
      console.log(
        'T248_DATABASE_URL=postgresql://…/powerme_t248_local node apps/csms/demo/seed-history-90d.mjs --prepare --anchor YYYY-MM-DD [--seed 247]',
      );
    } else {
      const start = performance.now();
      const result = await seedHistory90d({
        url: process.env.T248_DATABASE_URL,
        anchor: values.anchor,
        seed: Number(values.seed),
        prepare: values.prepare,
        staffPassword: process.env.T248_STAFF_PASSWORD,
        driverPassword: process.env.T248_DRIVER_PASSWORD,
        chargePointPassword: process.env.T248_CHARGE_POINT_PASSWORD,
      });
      console.log(
        JSON.stringify(
          {
            anchor: values.anchor,
            seed: Number(values.seed),
            seconds: Math.round((performance.now() - start) / 1000),
            ...result,
          },
          null,
          2,
        ),
      );
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
