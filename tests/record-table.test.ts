import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { RecordTable } from '../components/ui/record-table';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

it('keeps archive rows after active rows when sorting and paging a grouped list', () => {
  const rows = [
    { name: 'active-low', balance: 10, archived: false },
    { name: 'active-high', balance: 20, archived: false },
    { name: 'archive-low', balance: 30, archived: true },
    { name: 'archive-high', balance: 40, archived: true },
  ];
  type Row = typeof rows[number];
  const renderPage = (pageIndex: number) => renderToStaticMarkup(createElement(RecordTable<Row>, {
    tableId: 'test-archive',
    rows,
    columns: [{ id: 'balance', title: 'Balance', sortValue: (row) => row.balance, cell: (row) => row.name }],
    rowId: (row) => row.name,
    rowGroup: (row) => row.archived ? 'Archived customers' : null,
    sort: { column: 'balance', descending: true },
    pageSize: 3,
    pageIndex,
  }));
  const first = renderPage(0);
  expect(first).toMatch(/active-high.*active-low.*Archived customers.*archive-high/);
  expect(first).not.toContain('archive-low');
  const second = renderPage(1);
  expect(second).toMatch(/Archived customers.*archive-low/);
  expect(second).not.toContain('active-low');
});

it('shows the reset control only for a valid order different from the default', () => {
  const defaultSort = { column: 'date', descending: true };
  const render = (sort?: { column: string; descending: boolean }) => renderToStaticMarkup(createElement(RecordTable<number>, {
    tableId: 'test-reset',
    rows: [1, 2],
    columns: [{ id: 'date', title: 'Date', sortValue: (row) => row, cell: (row) => row }],
    rowId: String,
    defaultSort,
    sort,
    onSortChange: vi.fn(),
  }));
  expect(render()).not.toContain('بازنشانی مرتب‌سازی');
  expect(render({ column: 'old-column', descending: false })).not.toContain('بازنشانی مرتب‌سازی');
  expect(render({ column: 'date', descending: false })).toContain('aria-label="بازنشانی مرتب‌سازی"');
});
