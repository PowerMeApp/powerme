import { orderBy, takeSort } from './list-sort.js';

const COLUMNS = { name: 's.site_name', created_at: 's.created_at' };
const take = (q: string) => takeSort(new URLSearchParams(q), COLUMNS);

describe('takeSort', () => {
  it('không có sort → giữ nguyên query, thứ tự mặc định', () => {
    const r = take('q=a&page=2');
    expect(r.sort).toBeNull();
    expect(r.rest.toString()).toBe('q=a&page=2');
    expect(orderBy(r.sort, 'id DESC')).toBe('id DESC');
  });
  it('tra biểu thức từ bảng, bỏ sort/order khỏi query còn lại, giữ thứ tự phụ', () => {
    const r = take('q=a&sort=created_at&order=desc&page=2');
    expect(r.rest.toString()).toBe('q=a&page=2');
    expect(orderBy(r.sort, 'id DESC')).toBe('s.created_at DESC NULLS LAST,id DESC');
    expect(take('sort=name').sort).toBe('s.site_name ASC NULLS LAST');
  });
  it.each([
    'sort=email',
    'sort=toString',
    'sort=',
    'sort=name&order=up',
    'sort=name&order=',
    'order=asc',
    'sort=name&sort=name',
    'sort=name&order=asc&order=asc',
    'sort=s.id;DROP TABLE users',
  ])('%s → 400', (q) => {
    expect(() => take(q)).toThrow('invalid_input');
  });
});
