/** T224: the one state machine of a site's status — every transition and every forbidden one. */
import { matchSiteStatusRoute, parseSiteFaultQuery, siteTransition } from './site-status.js';

describe('siteTransition (T224)', () => {
  it('active --suspend--> suspended', () => {
    expect(siteTransition('active', 'suspend')).toEqual({ ok: true, to: 'suspended' });
  });
  it('suspended --resume--> active', () => {
    expect(siteTransition('suspended', 'resume')).toEqual({ ok: true, to: 'active' });
  });
  it('suspend while suspended is refused', () => {
    expect(siteTransition('suspended', 'suspend')).toEqual({
      ok: false,
      error: 'site_already_suspended',
    });
  });
  it('resume while active is refused', () => {
    expect(siteTransition('active', 'resume')).toEqual({ ok: false, error: 'site_already_active' });
  });
});

describe('matchSiteStatusRoute', () => {
  it('matches the four paths and nothing else', () => {
    expect(matchSiteStatusRoute('/sites/7/suspend')).toEqual({
      kind: 'action',
      siteId: '7',
      action: 'suspend',
      method: 'POST',
    });
    expect(matchSiteStatusRoute('/sites/7/resume')?.kind).toBe('action');
    expect(matchSiteStatusRoute('/sites/7/status-events')?.kind).toBe('events');
    expect(matchSiteStatusRoute('/sites/7/faults')?.kind).toBe('faults');
    for (const p of ['/sites/0/suspend', '/sites/7', '/sites/7/delete', '/sites/x/faults'])
      expect(matchSiteStatusRoute(p)).toBeNull();
  });
});

describe('parseSiteFaultQuery', () => {
  const parse = (s: string) => parseSiteFaultQuery(new URLSearchParams(s));
  it('defaults: every status, no days, page 1 of 50', () => {
    expect(parse('')).toEqual({ status: 'all', from: null, to: null, page: 1, pageSize: 50 });
  });
  it('takes a day range and a status', () => {
    expect(parse('status=open&from=2026-12-01&to=2026-12-03&page=2&page_size=10')).toEqual({
      status: 'open',
      from: '2026-12-01',
      to: '2026-12-03',
      page: 2,
      pageSize: 10,
    });
  });
  it('accepts 29 February of a leap year', () => {
    expect(parse('from=2024-02-29&to=2024-02-29')).toMatchObject({
      from: '2024-02-29',
      to: '2024-02-29',
    });
  });
  it.each([
    'status=closed',
    'from=2026-13-01',
    // Days that do not exist must be 400, not a PostgreSQL error on ::date.
    'from=2026-02-31',
    'to=2026-04-31',
    'from=2025-02-29',
    'from=2026-12-05&to=2026-12-01',
    'to=03/12/2026',
    'page=0',
    'page_size=101',
    'site_id=1',
    'status=all&status=open',
  ])('400 for %s', (s) => {
    expect(() => parse(s)).toThrow();
  });
});
