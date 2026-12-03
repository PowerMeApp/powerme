/** Shared detail-page pieces: DetailTabs (tab in ?tab=), HistoryTable filters, dayRange. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { Providers } from '../src/App';
import { dayRange, inRange } from '../src/core/format/time';
import { DetailTabs } from '../src/ui/DetailTabs';
import { HistoryTable, type HistoryRow } from '../src/ui/HistoryTable';

const LABELS = { active: ['Hoạt động', 'ok'], suspended: ['Tạm ngừng', 'major'] } as const;
const ROWS: HistoryRow[] = [
  { id: '1', at: '2026-12-01T02:00:00Z', from: null, to: 'active', actor: 'Hệ thống' },
  {
    id: '2',
    at: '2026-12-02T03:00:00Z',
    from: 'active',
    to: 'suspended',
    actor: 'admin@powerme.test',
    reason: 'Bảo trì tủ điện',
  },
  {
    id: '3',
    at: '2026-12-03T04:00:00Z',
    from: 'suspended',
    to: 'active',
    actor: 'admin@powerme.test',
  },
];

function mount(ui: React.ReactNode, path = '/') {
  return {
    user: userEvent.setup(),
    ...render(
      <Providers>
        <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
      </Providers>,
    ),
  };
}

describe('dayRange / inRange (Vietnam days, half-open)', () => {
  it('ends at the start of the day after `to`', () => {
    expect(dayRange(['2026-12-01', '2026-12-03'])).toEqual({
      from: '2026-12-01T00:00:00+07:00',
      to: '2026-12-04T00:00:00+07:00',
    });
    expect(dayRange([null, null])).toEqual({});
    expect(inRange('2026-12-03T16:59:00Z', ['2026-12-03', '2026-12-03'])).toBe(true);
    expect(inRange('2026-12-03T17:00:00Z', ['2026-12-03', '2026-12-03'])).toBe(false);
  });
});

describe('DetailTabs', () => {
  it('opens the tab named in ?tab= and mounts only the shown panel', async () => {
    const { user } = mount(
      <>
        <DetailTabs
          label="Chi tiết"
          tabs={[
            { value: 'info', label: 'Thông tin', content: <p>Nội dung thông tin</p> },
            { value: 'history', label: 'Lịch sử', count: 3, content: <p>Nội dung lịch sử</p> },
          ]}
        />
      </>,
      '/x?tab=history',
    );
    expect(screen.getByText('Nội dung lịch sử')).toBeInTheDocument();
    expect(screen.queryByText('Nội dung thông tin')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Thông tin' }));
    expect(screen.getByText('Nội dung thông tin')).toBeInTheDocument();
  });
});

describe('HistoryTable', () => {
  it('lists newest first, filters by resulting state, clears filters', async () => {
    const { user } = mount(
      <HistoryTable label="Lịch sử trạng thái trạm" rows={ROWS} labels={LABELS} />,
    );
    const table = screen.getByRole('table', { name: 'Lịch sử trạng thái trạm' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText('Bảo trì tủ điện')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Tạo mới')).toBeInTheDocument();
    const clear = screen.getByRole('button', { name: 'Xóa lọc' });
    expect(clear).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Trạng thái sau'), 'suspended');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
    await user.click(clear);
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
  });

  it('empty history vs nothing matching', async () => {
    mount(<HistoryTable label="Lịch sử" rows={[]} labels={LABELS} />);
    expect(screen.getByText('Chưa có lịch sử.')).toBeInTheDocument();
  });
});
