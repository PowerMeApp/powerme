import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const databaseUrl = process.env['DATABASE_URL'];
const describeDb = databaseUrl ? describe : describe.skip;

/**
 * T252 — Session Telemetry Inspector (UI-51, FR-26, BR-P75/P76): every measurand of a session with
 * the OCPP frame of each point, the session's frames and one frame with its pair, over HTTP for
 * Admin and Operator; idTag masked (T236); Operator limited to its station (T245).
 */
describeDb('T252: đo đạc và bản tin OCPP của phiên qua HTTP', () => {
  let db: Db;
  let consoleApi: Awaited<ReturnType<typeof startAdminConsole>>;
  let session: string;
  let other: string;
  let cp: string;
  const frames: Record<string, string> = {};
  const admin = (path: string) =>
    consoleApi.call('GET', '/admin/v1/sessions/' + path, consoleApi.adminToken);
  const operator = (path: string) =>
    consoleApi.call('GET', '/operator/v1/sessions/' + path, consoleApi.staffToken);
  const q = (sql: string, params: unknown[] = []) => db.$client.query(sql, params);

  /** One frame on the charge point, `seconds` after the session started. */
  async function frame(
    name: string,
    direction: 'in' | 'out',
    type: 2 | 3,
    uniqueId: string,
    seconds: number,
    raw: unknown[],
    epoch = 1,
  ) {
    const action = type === 2 ? (raw[2] as string) : null;
    const { rows } = await q(
      `INSERT INTO ocpp_message_log(charge_point_id,epoch,direction,message_type,unique_id,action,
         cp_timestamp,received_at,raw)
       VALUES($1,$8,$2,$3,$4,$5,now() - interval '1 hour' + $6 * interval '1 second',
              now() - interval '1 hour' + $6 * interval '1 second',$7) RETURNING id::text`,
      [cp, direction, type, uniqueId, action, seconds, JSON.stringify(raw), epoch],
    );
    frames[name] = rows[0].id;
    return rows[0].id as string;
  }

  beforeAll(async () => {
    db = createDb(databaseUrl!);
    await resetAndMigrate(db.$client);
    consoleApi = await startAdminConsole(db, 't252');
    const {
      rows: [site],
    } = await q('SELECT id::text FROM sites WHERE site_code=$1', ['t252-1']);
    const {
      rows: [made],
    } = await q(
      `WITH p AS (
         INSERT INTO charge_points(serial_number,site_id,lifecycle) VALUES('T252-CP',$1,'in_service')
         RETURNING id
       ), c AS (
         INSERT INTO connectors(charge_point_id,connector_no)
         SELECT id,n FROM p, generate_series(1,2) n RETURNING id,charge_point_id,connector_no
       ), s AS (
         INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,
           payment_mode,status,meter_start_wh,cp_started_at,received_started_at,received_stopped_at)
         SELECT 252000 + connector_no,charge_point_id,id,connector_no,'CARD0001252','rfid',
           'unattributed','closed',1000,now() - interval '1 hour',now() - interval '1 hour',
           now() - interval '1 hour' + interval '60 seconds'
         FROM c RETURNING id::text,connector_no,charge_point_id::text
       )
       SELECT (SELECT id FROM s WHERE connector_no=1) AS own,
              (SELECT id FROM s WHERE connector_no=2) AS other,
              (SELECT charge_point_id FROM s LIMIT 1) AS cp`,
      [site.id],
    );
    session = made.own;
    other = made.other;
    cp = made.cp;
    // The session's frames: start (idTag) and its reply, two MeterValues, the stop.
    await frame('start', 'in', 2, 'u-start', 0, [
      2,
      'u-start',
      'StartTransaction',
      { connectorId: 1, idTag: 'CARD0001252', meterStart: 1000, timestamp: 'x' },
    ]);
    await frame('startReply', 'out', 3, 'u-start', 0, [
      3,
      'u-start',
      { transactionId: 252001, idTagInfo: { status: 'Accepted' } },
    ]);
    const mv1 = await frame('mv1', 'in', 2, 'u-mv1', 10, [
      2,
      'u-mv1',
      'MeterValues',
      { connectorId: 1, transactionId: 252001, meterValue: [] },
    ]);
    await frame('mv1Reply', 'out', 3, 'u-mv1', 10, [3, 'u-mv1', {}]);
    const mv2 = await frame('mv2', 'in', 2, 'u-mv2', 20, [
      2,
      'u-mv2',
      'MeterValues',
      { connectorId: 1, transactionId: 252001, meterValue: [] },
    ]);
    await frame('stop', 'in', 2, 'u-stop', 30, [
      2,
      'u-stop',
      'StopTransaction',
      { transactionId: 252001, idTag: 'CARD0001252', meterStop: 3000, timestamp: 'x' },
    ]);
    // Not the session's: the other connector's meter values, and a frame of another day.
    await frame('foreign', 'in', 2, 'u-foreign', 15, [
      2,
      'u-foreign',
      'MeterValues',
      { connectorId: 2, transactionId: 252002, meterValue: [] },
    ]);
    await frame('old', 'in', 2, 'u-old', -86_400, [
      2,
      'u-old',
      'StatusNotification',
      { connectorId: 1, status: 'Available', errorCode: 'NoError' },
    ]);
    // Samples: frame 1 normal; frame 2 offered power dropped with 60 °C → the station limits power.
    // One timestamp per frame, as a charger sends them (each INSERT's now() would differ).
    const base = Date.now() - 3_600_000;
    const sample = (frameId: string, s: number, measurand: string, value: number, unit: string) =>
      q(
        `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,message_log_id)
         VALUES($1,$2,$2,$3,$4,$5,$6)`,
        [session, new Date(base + s * 1000), measurand, value, unit, frameId],
      );
    await sample(mv1, 10, 'Energy.Active.Import.Register', 1500, 'Wh');
    await sample(mv1, 10, 'Power.Active.Import', 50, 'kW');
    await sample(mv1, 10, 'Power.Offered', 60, 'kW');
    await sample(mv1, 10, 'Temperature', 40, 'Celsius');
    await sample(mv1, 10, 'SoC', 50, 'Percent');
    await sample(mv2, 20, 'Energy.Active.Import.Register', 2.5, 'kWh');
    await sample(mv2, 20, 'Power.Active.Import', 30000, 'W');
    await sample(mv2, 20, 'Power.Offered', 30, 'kW');
    await sample(mv2, 20, 'Temperature', 60, 'Celsius');
    await sample(mv2, 20, 'SoC', 55, 'Percent');
  });
  afterAll(async () => {
    await consoleApi?.stop();
    await db?.$client.end();
  });

  it('telemetry-series: mọi measurand theo đơn vị hiển thị, mỗi điểm giữ frame; lý do giảm công suất', async () => {
    const r = await admin(session + '/telemetry-series');
    expect(r.status).toBe(200);
    const line = (m: string) => r.body.lines.find((l: { measurand: string }) => l.measurand === m);
    expect(r.body.lines.map((l: { measurand: string }) => l.measurand)).toEqual([
      'Energy.Active.Import.Register',
      'Power.Active.Import',
      'Power.Offered',
      'SoC',
      'Temperature',
    ]);
    // Energy from the meter start (1000 Wh), in kWh, whatever unit the charger used.
    expect(line('Energy.Active.Import.Register')).toMatchObject({
      unit: 'kWh',
      total: 2,
      points: [
        { value: 0.5, frame_id: frames['mv1'] },
        { value: 1.5, frame_id: frames['mv2'] },
      ],
    });
    expect(line('Power.Active.Import').points.map((p: { value: number }) => p.value)).toEqual([
      50, 30,
    ]);
    expect(r.body.reasons).toEqual([
      expect.objectContaining({ frame_id: frames['mv2'], reason: 'station_limiting_power' }),
    ]);
    // Finished (gun out): no current limit; the last reason stays in `reasons`.
    expect(r.body.current_reason).toBeNull();
    await q(`UPDATE sessions SET status='active', updated_at=now() WHERE id=$1`, [session]);
    try {
      expect((await admin(session + '/telemetry-series')).body.current_reason).toBe(
        'station_limiting_power',
      );
    } finally {
      await q(`UPDATE sessions SET status='closed', updated_at=now() WHERE id=$1`, [session]);
    }
    // The socket continues after the newest sample of this history (T249 cursor).
    const {
      rows: [last],
    } = await q('SELECT max(id)::text AS id FROM meter_values WHERE session_id=$1', [session]);
    expect(r.body.cursor).toBe(last.id);
  });

  it('ocpp-frames: chỉ bản tin của phiên kèm trả lời, cũ trước; lọc theo action; tham số sai → 400', async () => {
    const r = await admin(session + '/ocpp-frames');
    expect(r.status).toBe(200);
    expect(r.body.items.map((f: { id: string }) => f.id)).toEqual(
      ['start', 'startReply', 'mv1', 'mv1Reply', 'mv2', 'stop'].map((k) => frames[k]),
    );
    // A reply carries its CALL's action, so the filter keeps the pair.
    expect(r.body.items[1]).toMatchObject({ message_type: 3, action: 'StartTransaction' });
    expect(r.body.items[0]).not.toHaveProperty('raw');
    expect(r.body.actions).toEqual(['MeterValues', 'StartTransaction', 'StopTransaction']);
    const mv = await admin(session + '/ocpp-frames?action=MeterValues&page_size=2');
    expect(mv.body).toMatchObject({ total: 3, page: 1, page_size: 2 });
    expect(mv.body.items.map((f: { id: string }) => f.id)).toEqual([
      frames['mv1'],
      frames['mv1Reply'],
    ]);
    for (const bad of ['page=0', 'action=a-b', 'x=1', 'page_size=201', 'page=1&page=2'])
      expect((await admin(session + '/ocpp-frames?' + bad)).status).toBe(400);
    // The other connector's session sees its own frame only.
    const o = await admin(other + '/ocpp-frames');
    expect(o.body.items.map((f: { id: string }) => f.id)).toEqual([frames['foreign']]);
  });

  it('ocpp-frames/{id}: JSON đã che idTag, kèm bản tin cặp; bản tin không thuộc phiên → 404', async () => {
    const r = await admin(session + '/ocpp-frames/' + frames['start']);
    expect(r.status).toBe(200);
    expect(r.body.frame.raw[3]).toMatchObject({ connectorId: 1, idTag: '***1252' });
    expect(JSON.stringify(r.body)).not.toContain('CARD0001252');
    expect(r.body.pair).toMatchObject({ id: frames['startReply'], message_type: 3 });
    // From the reply back to its CALL.
    const reply = await admin(session + '/ocpp-frames/' + frames['startReply']);
    expect(reply.body.pair.id).toBe(frames['start']);
    expect((await admin(session + '/ocpp-frames/' + frames['mv2'])).body.pair).toBeNull();
    for (const k of ['foreign', 'old'])
      expect((await admin(session + '/ocpp-frames/' + frames[k])).status).toBe(404);
    expect((await admin(session + '/ocpp-frames/abc')).status).toBe(400);
    expect((await admin(session + '/ocpp-frames/' + frames['start'] + '?x=1')).status).toBe(400);
    expect((await admin('999999/ocpp-frames')).status).toBe(404);
  });

  it('không lẫn StartTransaction của xe kế tiếp trên cùng súng dù dùng lại message ID', async () => {
    const {
      rows: [next],
    } = await q(
      `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,
        payment_mode,status,meter_start_wh,cp_started_at,received_started_at,received_stopped_at)
       SELECT 252003,charge_point_id,connector_id,connector_no,'CARD0001253',origin,
         payment_mode,'closed',3000,cp_started_at + interval '90 seconds',
         received_started_at + interval '90 seconds',received_stopped_at + interval '90 seconds'
       FROM sessions WHERE id=$1 RETURNING id::text`,
      [session],
    );
    await frame(
      'nextRemote',
      'out',
      2,
      'u-remote',
      85,
      [2, 'u-remote', 'RemoteStartTransaction', { connectorId: 1, idTag: 'CARD0001253' }],
      2,
    );
    await frame(
      'nextStart',
      'in',
      2,
      'u-start',
      90,
      [2, 'u-start', 'StartTransaction', { connectorId: 1, idTag: 'CARD0001253' }],
      2,
    );
    await frame('nextReply', 'out', 3, 'u-start', 91, [3, 'u-start', { transactionId: 252003 }], 2);
    const first = await admin(session + '/ocpp-frames?action=StartTransaction');
    expect(first.body.items.map((f: { id: string }) => f.id)).toEqual([
      frames['start'],
      frames['startReply'],
    ]);
    for (const name of ['nextRemote', 'nextStart', 'nextReply']) {
      expect((await operator(session + '/ocpp-frames/' + frames[name])).status).toBe(404);
    }
    const second = await admin(next.id + '/ocpp-frames');
    expect(second.body.items.map((f: { id: string }) => f.id)).toEqual([
      frames['nextStart'],
      frames['nextReply'],
    ]);
  });

  it('chỉ ghép bản tin trả lời trong cùng epoch', async () => {
    await frame('foreignReply', 'out', 3, 'u-mv2', 21, [3, 'u-mv2', {}], 2);
    const result = await admin(session + '/ocpp-frames?action=MeterValues');
    expect(result.body.items.map((f: { id: string }) => f.id)).toEqual([
      frames['mv1'],
      frames['mv1Reply'],
      frames['mv2'],
    ]);
    expect((await admin(session + '/ocpp-frames/' + frames['mv2'])).body.pair).toBeNull();
    expect((await admin(session + '/ocpp-frames/' + frames['foreignReply'])).status).toBe(404);
    await frame('mv2Reply', 'out', 3, 'u-mv2', 22, [3, 'u-mv2', {}]);
    expect((await admin(session + '/ocpp-frames/' + frames['mv2'])).body.pair.id).toBe(
      frames['mv2Reply'],
    );
    expect((await admin(session + '/ocpp-frames/' + frames['mv2Reply'])).body.pair.id).toBe(
      frames['mv2'],
    );
  });

  it('Operator: phiên ở trạm của mình xem được; trạm khác 404; chưa có khu vực 403', async () => {
    expect(await operator(session + '/telemetry-series')).toMatchObject({ status: 200 });
    expect(await operator(session + '/ocpp-frames/' + frames['stop'])).toMatchObject({
      status: 200,
      body: { frame: { raw: [2, 'u-stop', 'StopTransaction', { idTag: '***1252' }] } },
    });
    // Move the charge point to a station outside the Operator's assignments.
    const {
      rows: [away],
    } = await q(
      `INSERT INTO sites(site_code,site_name,operator_id)
       SELECT 'T252-AWAY','Khác',operator_id FROM sites WHERE site_code='t252-1' RETURNING id::text`,
    );
    await q('UPDATE charge_points SET site_id=$1, updated_at=now() WHERE id=$2', [away.id, cp]);
    expect(await operator(session + '/ocpp-frames')).toMatchObject({ status: 404 });
    expect(await operator(session + '/telemetry-series')).toMatchObject({ status: 404 });
    await q(`UPDATE sites SET operator_user_id=NULL,updated_at=now() WHERE operator_user_id=$1`, [
      consoleApi.staffId,
    ]);
    expect(await operator(session + '/telemetry-series')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
    // Admin keeps seeing every session.
    expect(await admin(session + '/telemetry-series')).toMatchObject({ status: 200 });
  });
});
