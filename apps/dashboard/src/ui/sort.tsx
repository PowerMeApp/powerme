/**
 * Column sorting done by the CSMS. `useSort` keeps `sort` / `order` in the URL (reload and shared
 * links keep them) and drops `page`, since page 3 of another order means nothing. `SortTh` is the
 * clickable header: first click sorts, second reverses, third goes back to the default order.
 * Only columns the API allows may be used; masked driver fields never are (T236).
 */
import { Table, UnstyledButton } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconArrowsSort } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { Sort, SortOrder } from '../core/search/sort';

export interface SortControl {
  /** Spread into the list query; undefined = default order. */
  value: Sort | undefined;
  toggle: (column: string, first: SortOrder) => void;
}

export function useSort(
  /** Columns this list can sort by; anything else in the URL is ignored. */
  columns: readonly string[],
  /** Lists that keep their page in state reset it here. */
  onChange?: () => void,
  /** Two sorted tables on one page: `rev_` keeps this one's keys apart. */
  prefix = '',
): SortControl {
  const [params, setParams] = useSearchParams();
  const sort = params.get(`${prefix}sort`);
  const order: SortOrder = params.get(`${prefix}order`) === 'desc' ? 'desc' : 'asc';
  const value = sort && columns.includes(sort) ? { sort, order } : undefined;
  return {
    value,
    toggle: (column, first) => {
      const next: Sort | undefined =
        value?.sort !== column
          ? { sort: column, order: first }
          : value.order === first
            ? { sort: column, order: first === 'asc' ? 'desc' : 'asc' }
            : undefined;
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.delete('page');
          n.delete(`${prefix}sort`);
          n.delete(`${prefix}order`);
          if (next) {
            n.set(`${prefix}sort`, next.sort);
            n.set(`${prefix}order`, next.order);
          }
          return n;
        },
        { replace: true },
      );
      onChange?.();
    },
  };
}

export function SortTh({
  by,
  column,
  first = 'asc',
  className,
  children,
}: {
  by: SortControl;
  column: string;
  /** Order of the first click: `desc` for dates and amounts (newest / largest first). */
  first?: SortOrder;
  className?: string;
  children: ReactNode;
}) {
  const active = by.value?.sort === column ? by.value.order : undefined;
  const Icon = active === 'asc' ? IconArrowUp : active === 'desc' ? IconArrowDown : IconArrowsSort;
  return (
    <Table.Th
      scope="col"
      className={className}
      aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}
    >
      <UnstyledButton
        type="button"
        className="sort-button"
        data-active={active ? true : undefined}
        onClick={() => by.toggle(column, first)}
      >
        {children}
        <Icon size={14} aria-hidden="true" />
      </UnstyledButton>
    </Table.Th>
  );
}
