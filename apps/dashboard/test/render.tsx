/** Renders the real app (routes + store) at a URL, with a fake CSMS behind `fetch`. */
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DashboardUser } from '@powerme/shared';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { vi } from 'vitest';
import { AppRoutes, Providers } from '../src/App';
import type { AuthState } from '../src/core/auth/authSlice';
import { createStore } from '../src/core/store/store';

export const STAFF: DashboardUser = {
  user_id: '10',
  email: 'staff@powerme.test',
  full_name: 'Trần Trọng Nghĩa',
  role: 'operator_staff',
  operator_id: '1',
  operator_name: 'SaiGon EV Partners',
  site_id: '5',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Q1',
};
/** T246: the station list an Operator test gets unless it mocks one (STAFF's one station). */
export const DEFAULT_SITES = {
  items: [
    {
      id: '5',
      site_code: 'HCM-Q1',
      site_name: 'Trạm Q1',
      address: null,
      status: 'active',
      latitude: null,
      longitude: null,
    },
  ],
  total: 1,
  page: 1,
  page_size: 100,
};
export const ADMIN: DashboardUser = {
  user_id: '1',
  email: 'admin@powerme.test',
  full_name: 'PowerMe Admin',
  role: 'admin',
};

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}
export interface Seen {
  method: string;
  path: string;
  search: string;
  authorization: string | null;
  /** T151: header of POST …/credit-corrections. */
  idempotencyKey: string | null;
  /** T246: the Operator's picked station; only present when sent. */
  siteId?: string;
  body: unknown;
}

/** Stubs `fetch`. `routes` maps "METHOD /path" to a response (or a thrown network error). */
/** A route may be a function of the query, for a list the CSMS searches, sorts or pages. */
export function fakeCsms(
  routes: Record<
    string,
    FakeResponse | 'network' | ((query: URLSearchParams, headers: Headers) => FakeResponse)
  >,
) {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const url = new URL(input.url);
      const text = await input.text();
      seen.push({
        method: input.method,
        path: url.pathname,
        search: url.search,
        authorization: input.headers.get('Authorization'),
        idempotencyKey: input.headers.get('Idempotency-Key'),
        ...(input.headers.get('X-Site-Id') ? { siteId: input.headers.get('X-Site-Id')! } : {}),
        body: text ? JSON.parse(text) : null,
      });
      const route = routes[`${input.method} ${url.pathname}`];
      const r =
        (typeof route === 'function' ? route(url.searchParams, input.headers) : route) ??
        (input.method === 'GET' && url.pathname === '/api/operator/v1/me'
          ? { status: 200, body: STAFF }
          : input.method === 'GET' && url.pathname === '/api/operator/v1/sites'
            ? { status: 200, body: DEFAULT_SITES }
            : undefined);
      if (r === 'network') throw new TypeError('Failed to fetch');
      const {
        status = r ? 200 : 404,
        body = { error: 'not_found', detail: 'not_found' },
        headers = {},
      } = r ?? {};
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      });
    }),
  );
  return seen;
}

export const session = (user: DashboardUser, ms = 3_600_000): AuthState => ({
  token: `token-${user.user_id}`,
  user,
  expiresAt: Date.now() + ms,
});

function LocationProbe() {
  const { pathname, search } = useLocation();
  return (
    <output data-testid="location" data-search={search}>
      {pathname}
    </output>
  );
}
export const currentPath = () =>
  document.querySelector('[data-testid="location"]')?.textContent ?? '';
/** Path plus query string of the current location. */
export const currentUrl = () =>
  currentPath() +
  (document.querySelector('[data-testid="location"]')?.getAttribute('data-search') ?? '');

export function renderApp(path: string, auth?: AuthState, controls?: ReactNode) {
  const store = createStore(auth ?? { token: null, user: null, expiresAt: null });
  const utils = render(
    <Providers store={store}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <LocationProbe />
        {controls}
      </MemoryRouter>
    </Providers>,
  );
  return { ...utils, store, user: userEvent.setup() };
}
