/**
 * T271-A — nhánh thử lại của `registerDevice` bằng pool giả (không DB): 23505 / 40P01 ở lần đầu thì
 * ROLLBACK, trả kết nối rồi chạy lại cả transaction một lần; lỗi lần hai ném ra; mã khác không thử lại.
 */
import type { Pool, PoolClient } from 'pg';
import { registerDevice, type DeviceRegistration } from './push-devices.js';

const REG: DeviceRegistration = {
  driverId: '7',
  sessionId: '00000000-0000-4000-8000-000000000001',
  tokenVersion: 0,
  kind: 'fid',
  registrationId: 'fid-test-0123456789',
  platform: 'android',
};

const pgError = (code: string) => Object.assign(new Error(`pg ${code}`), { code });

/**
 * Pool giả: mỗi `connect()` là một lần chạy transaction. `failures[i]` = lỗi ném ở câu INSERT của lần
 * chạy thứ i (undefined = thành công). Ghi lại câu lệnh theo từng lần và số lần `release()`.
 */
function fakePool(failures: (Error | undefined)[]) {
  const runs: string[][] = [];
  let released = 0;
  const pool = {
    connect: jest.fn(async () => {
      const log: string[] = [];
      const fail = failures[runs.length];
      runs.push(log);
      const client = {
        query: async (sql: string) => {
          const s = sql.trim().split(/\s+/).slice(0, 3).join(' ');
          log.push(s);
          if (fail && /^INSERT INTO driver_push_devices/.test(s)) throw fail;
          return { rows: [], rowCount: 0 };
        },
        release: () => {
          released++;
        },
      };
      return client as unknown as PoolClient;
    }),
  };
  return { pool: pool as unknown as Pick<Pool, 'connect'>, runs, released: () => released };
}

describe('registerDevice: thử lại transaction', () => {
  it.each(['40P01', '23505'])(
    'lần đầu ném %s → ROLLBACK, release, chạy lại, thành công',
    async (code) => {
      const f = fakePool([pgError(code)]);
      await expect(registerDevice(f.pool, REG)).resolves.toBeUndefined();
      expect(f.runs).toHaveLength(2);
      expect(f.runs[0]![0]).toBe('BEGIN');
      expect(f.runs[0]!.at(-1)).toBe('ROLLBACK');
      expect(f.runs[0]).not.toContain('COMMIT');
      expect(f.runs[1]![0]).toBe('BEGIN');
      expect(f.runs[1]!.at(-1)).toBe('COMMIT');
      expect(f.released()).toBe(2);
    },
  );

  it.each([
    ['40P01', '40P01'],
    ['23505', '40P01'],
  ])('lỗi hai lần (%s rồi %s) → ném lỗi lần hai, không chạy lần ba', async (first, second) => {
    const f = fakePool([pgError(first), pgError(second)]);
    await expect(registerDevice(f.pool, REG)).rejects.toMatchObject({ code: second });
    expect(f.runs).toHaveLength(2);
    for (const run of f.runs) expect(run.at(-1)).toBe('ROLLBACK');
    expect(f.released()).toBe(2);
  });

  it.each([['23503'], ['40001'], [undefined]])('mã lỗi khác (%s) → không thử lại', async (code) => {
    const err = code ? pgError(code) : new Error('boom');
    const f = fakePool([err]);
    await expect(registerDevice(f.pool, REG)).rejects.toBe(err);
    expect(f.runs).toHaveLength(1);
    expect(f.runs[0]!.at(-1)).toBe('ROLLBACK');
    expect(f.released()).toBe(1);
  });
});
