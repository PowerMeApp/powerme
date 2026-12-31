import type { Db } from '../db/db.module.js';
import { hashChargePointPassword } from '../stations/charge-point-credential.js';
import {
  announcePendingToSimulator,
  matchSimulatorRoute,
  runSimulatorRoute,
  simulatorHmiUrl,
  simulatorSpec,
} from './charge-point-simulator.js';

const principal = {
  userId: '4',
  role: 'operator_staff' as const,
  operatorId: '1',
  siteIds: ['7', '8'],
};
const PW = 'onboard-password-1';

function fakeDb(row: Record<string, unknown> | undefined, connectors: unknown[]) {
  const query = jest.fn(async (sql: string) =>
    sql.includes('FROM connectors') ? { rows: connectors } : { rows: row ? [row] : [] },
  );
  return { db: { $client: { query } } as unknown as Db, query };
}

async function cpRow(over: Record<string, unknown> = {}) {
  return {
    serial_number: 'DEMO1',
    display_code: 'PM-DEMO-HCM-1105',
    lifecycle: 'awaiting_connection',
    hash: await hashChargePointPassword(PW),
    rated_power_kw: '120.00',
    operator_id: '1',
    site_id: '8',
    site_name: 'PowerMe Metro Lang Dai hoc',
    address: 'Ga Dai hoc Quoc gia',
    ...over,
  };
}
const DC2 = [
  { connector_no: 1, connector_type: 'ccs2', max_power_kw: '120.00' },
  { connector_no: 2, connector_type: 'ccs2', max_power_kw: '60.00' },
];

describe('QA-13 simulatorHmiUrl / matchSimulatorRoute', () => {
  it('chỉ nhận http(s) không có thông tin đăng nhập; trống → null', () => {
    expect(simulatorHmiUrl({})).toBeNull();
    expect(simulatorHmiUrl({ SIMULATOR_HMI_URL: 'http://simulator:8100/' })).toBe(
      'http://simulator:8100',
    );
    expect(simulatorHmiUrl({ SIMULATOR_HMI_URL: 'ftp://x' })).toBeNull();
    expect(simulatorHmiUrl({ SIMULATOR_HMI_URL: 'http://u:p@x' })).toBeNull();
    expect(simulatorHmiUrl({ SIMULATOR_HMI_URL: 'not a url' })).toBeNull();
  });
  it('khớp đúng đường dẫn có id số', () => {
    expect(matchSimulatorRoute('/api/operator/v1/charge-points/21/simulator')).toEqual({
      chargePointId: '21',
    });
    expect(matchSimulatorRoute('/api/operator/v1/charge-points/0/simulator')).toBeNull();
    expect(matchSimulatorRoute('/api/operator/v1/charge-points/x/simulator')).toBeNull();
    expect(matchSimulatorRoute('/api/operator/v1/charge-points/21')).toBeNull();
  });
});

describe('QA-13 simulatorSpec', () => {
  it('DC hai súng, AC một súng, súng thiếu kW lấy công suất trụ', () => {
    expect(simulatorSpec(120, DC2)).toBe('dc120:120/60');
    expect(
      simulatorSpec(22, [{ connector_no: 1, connector_type: 'type2', max_power_kw: '22.00' }]),
    ).toBe('ac22:22');
    expect(
      simulatorSpec(220, [
        { connector_no: 2, connector_type: 'ccs2', max_power_kw: null },
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: null },
      ]),
    ).toBe('dc220:220/220');
    // Không có công suất trụ → lấy súng lớn nhất; trộn type2 + ccs2 → DC
    expect(
      JSON.parse(
        simulatorSpec(null, [
          { connector_no: 1, connector_type: 'type2', max_power_kw: '11.5' },
          { connector_no: 2, connector_type: 'ccs2', max_power_kw: '50' },
        ]),
      ),
    ).toEqual({
      kind: 'dc',
      ratedKw: 50,
      guns: [
        { id: 1, type: 'type2', maxKw: 11.5, kind: 'ac', reportsSoc: false },
        { id: 2, type: 'ccs2', maxKw: 50, kind: 'dc', reportsSoc: true },
      ],
    });
  });
});

describe('QA-13 runSimulatorRoute', () => {
  const BASE = 'http://simulator:8100';
  const ok201 = () =>
    jest.fn(async () => new Response('{"ok":true}', { status: 201 })) as unknown as typeof fetch;

  it('không có SIMULATOR_HMI_URL → 404 như route không tồn tại', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    await expect(
      runSimulatorRoute('21', principal, db, { password: PW }, null),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('đúng mật khẩu → gửi simulator identity + spec từ DB, trả 200; không log mật khẩu ra body lỗi', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    const f = ok201();
    const r = await runSimulatorRoute('21', principal, db, { password: PW }, BASE, f);
    expect(r).toEqual({ status: 200, body: { identity: 'DEMO1', spec: 'dc120:120/60' } });
    const [url, init] = (f as unknown as jest.Mock).mock.calls[0];
    expect(url).toBe('http://simulator:8100/api/stations');
    expect(JSON.parse(init.body)).toEqual({
      username: 'DEMO1',
      password: PW,
      spec: 'dc120:120/60',
      code: 'PM-DEMO-HCM-1105',
      name: 'PowerMe Metro Lang Dai hoc · DC 120 kW',
      address: 'Ga Dai hoc Quoc gia',
    });
  });

  it('sai mật khẩu → 403, không gọi simulator', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    const f = ok201();
    const r = await runSimulatorRoute('21', principal, db, { password: 'sai' }, BASE, f);
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toContain('sai');
    expect(f).not.toHaveBeenCalled();
  });

  it('trụ của Operator khác / không có → 404; chưa onboard → 409', async () => {
    const other = fakeDb(await cpRow({ operator_id: '2' }), DC2);
    await expect(
      runSimulatorRoute('21', principal, other.db, { password: PW }, BASE, ok201()),
    ).rejects.toMatchObject({ status: 404 });
    // T246: a station of the same Operator that is not assigned to this account.
    const unassigned = fakeDb(await cpRow({ site_id: '9' }), DC2);
    await expect(
      runSimulatorRoute('21', principal, unassigned.db, { password: PW }, BASE, ok201()),
    ).rejects.toMatchObject({ status: 404 });
    const none = fakeDb(undefined, []);
    await expect(
      runSimulatorRoute('21', principal, none.db, { password: PW }, BASE, ok201()),
    ).rejects.toMatchObject({ status: 404 });
    const reg = fakeDb(await cpRow({ lifecycle: 'registered' }), DC2);
    expect(
      (await runSimulatorRoute('21', principal, reg.db, { password: PW }, BASE, ok201())).status,
    ).toBe(409);
  });

  it('thân sai → 400', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    for (const body of [undefined, {}, { password: '' }, { password: PW, x: 1 }, { password: 1 }])
      await expect(
        runSimulatorRoute('21', principal, db, body as never, BASE, ok201()),
      ).rejects.toMatchObject({ status: 400 });
  });

  it('simulator trả 409 → already_in_simulator; lỗi mạng / HTTP khác → 502', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    const dup = jest.fn(async () => new Response('{}', { status: 409 })) as unknown as typeof fetch;
    expect(await runSimulatorRoute('21', principal, db, { password: PW }, BASE, dup)).toEqual({
      status: 409,
      body: { error: 'already_in_simulator', detail: 'Trụ đã chạy trong simulator' },
    });
    const down = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(
      (await runSimulatorRoute('21', principal, db, { password: PW }, BASE, down)).status,
    ).toBe(502);
    const bad = jest.fn(async () => new Response('{}', { status: 400 })) as unknown as typeof fetch;
    expect(
      (await runSimulatorRoute('21', principal, db, { password: PW }, BASE, bad)).body,
    ).toEqual({ error: 'simulator_error', detail: 'Simulator trả HTTP 400' });
  });
});

describe('QA-16 announcePendingToSimulator', () => {
  const BASE = 'http://simulator:8100';
  const reply = (status: number) =>
    jest.fn(async () => new Response('{"ok":true}', { status })) as unknown as typeof fetch;

  it('gửi /api/stations/pending thông tin trụ + spec từ DB, KHÔNG có mật khẩu; 201/200 → true', async () => {
    const { db } = fakeDb(await cpRow(), DC2);
    const f = reply(201);
    expect(await announcePendingToSimulator(db, '21', BASE, f)).toBe(true);
    const [url, init] = (f as unknown as jest.Mock).mock.calls[0];
    expect(url).toBe('http://simulator:8100/api/stations/pending');
    expect(JSON.parse(init.body)).toEqual({
      username: 'DEMO1',
      spec: 'dc120:120/60',
      code: 'PM-DEMO-HCM-1105',
      name: 'PowerMe Metro Lang Dai hoc · DC 120 kW',
      address: 'Ga Dai hoc Quoc gia',
    });
    expect(init.body).not.toContain('password');
    expect(await announcePendingToSimulator(db, '21', BASE, reply(200))).toBe(true);
  });

  it('không có simulator → false, không gọi gì; simulator lỗi / không tới được → false, không ném', async () => {
    const { db, query } = fakeDb(await cpRow(), DC2);
    const f = reply(201);
    expect(await announcePendingToSimulator(db, '21', null, f)).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(await announcePendingToSimulator(db, '21', BASE, reply(409))).toBe(false);
    const down = jest.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await announcePendingToSimulator(db, '21', BASE, down)).toBe(false);
    expect(await announcePendingToSimulator(fakeDb(undefined, []).db, '21', BASE, f)).toBe(false);
  });
});
