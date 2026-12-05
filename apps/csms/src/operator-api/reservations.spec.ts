// The projection test does not exercise JWT authentication.
jest.mock('jose', () => ({}));
import type { Db } from '../db/db.module.js';
import { listReservations } from './reservations.js';
import type { Principal } from '../users/roles-guard.js';

describe('management booking charge-point navigation', () => {
  it.each<Principal>([
    { userId: '1', role: 'admin' },
    { userId: '10', role: 'operator_staff', operatorId: '1', siteId: '5' },
  ])('projects CP identity in the existing scoped page for $role', async (principal) => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ charge_point_id: '987', display_code: 'Q1-99' }] })
      .mockResolvedValueOnce({ rows: [{ count: '1' }] });
    const db = { $client: { query } } as unknown as Db;
    const result = await listReservations(
      db,
      principal,
      new URLSearchParams('site_id=5&page=2&page_size=20'),
    );
    expect(result.items[0]).toEqual({ charge_point_id: '987', display_code: 'Q1-99' });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain('cp.id::text AS charge_point_id');
    expect(query.mock.calls[0][1]).toEqual([
      principal.operatorId ?? null,
      principal.siteId ?? null,
      null,
      '5',
      null,
      null,
      null,
      20,
      20,
    ]);
    expect(query.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(true);
  });
});
