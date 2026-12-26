import { useState } from 'react';
import { errorMessage, type DetailScope } from '../../core/api/api';
import { NO_RANGE, type DayRange } from '../../core/format/time';
import { Pager, pageCount } from '../../ui/Pager';

/**
 * T226: page and filters of one history tab, all applied by the CSMS (`?page=&page_size=10&from=&to=`
 * plus the route's own filter). Back to page 1 when a filter or the item changes. While another
 * page loads the previous rows stay on screen, so the arrows do not flash a loader.
 */
export function useServerHistory<
  T extends { page: number; page_size: number; total: number; items: unknown[] },
  Q,
>(
  hook: (arg: { scope: DetailScope; id: string; page: number } & Q) => {
    data?: T | undefined;
    error?: unknown;
    isLoading: boolean;
  },
  scope: DetailScope,
  id: string,
  toQuery: (state: string, range: DayRange) => Q,
  noun: string,
) {
  const blank = { id, page: 1, state: '', range: NO_RANGE };
  const [view, setView] = useState(blank);
  const current = view.id === id ? view : blank;
  const { data, error, isLoading } = hook({
    scope,
    id,
    page: current.page,
    ...toQuery(current.state, current.range),
  });
  const first = data ? (data.page - 1) * data.page_size : 0;
  const pager =
    data && data.total > data.page_size ? (
      <Pager
        label="Trang lịch sử"
        note={noun}
        first={data.items.length ? first + 1 : 0}
        last={first + data.items.length}
        total={data.total}
        page={data.page}
        pages={pageCount(data.total, data.page_size)}
        onPage={(page) => setView({ ...current, page })}
      />
    ) : null;
  return {
    data,
    loading: isLoading && !data,
    failed: error ? errorMessage(error) : undefined,
    state: current.state,
    range: current.range,
    filtered: !!(current.state || current.range[0] || current.range[1]),
    pager,
    onState: (state: string) => setView({ ...current, state, page: 1 }),
    onRange: (range: DayRange) => setView({ ...current, range, page: 1 }),
    onClear: () => setView(blank),
  };
}
