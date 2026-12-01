'use client';
import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, RotateCcw } from 'lucide-react';
import { equalRecordSort, useRecordTableSort, type RecordSort } from '@/hooks/use-record-table-sort';
import { DataTable, EmptyRow } from './data-table';
import { Button } from './button';
import { RecordRow } from './record-row';

export interface RecordColumn<T> {
  id: string; title: string; cell: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number | null; className?: string;
}
export type { RecordSort } from '@/hooks/use-record-table-sort';

export function RecordTable<T>({ tableId, rows, columns, rowId, rowClassName, rowGroup, minWidth, resetKey, pageSize = 25, loading = false, emptyText = 'رکوردی مطابق فیلتر پیدا نشد.', actions, sort: explicitSort, defaultSort, onSortChange, renderToolbar, onOpenRow, pageIndex, onPageChange }: {
  tableId: string;
  rows: readonly T[]; columns: readonly RecordColumn<T>[]; rowId: (row: T) => string;
  rowClassName?: (row: T) => string;
  rowGroup?: (row: T) => string | null;
  minWidth?: number;
  resetKey?: string;
  pageSize?: number; loading?: boolean; emptyText?: string; actions?: (row: T) => ReactNode;
  sort?: RecordSort; defaultSort?: RecordSort; onSortChange?: (sort: RecordSort | undefined) => void;
  renderToolbar?: (sort: RecordSort | undefined, changeSort: (sort: RecordSort) => void) => ReactNode;
  onOpenRow?: (row: T) => void;
  pageIndex?: number; onPageChange?: (pageIndex: number) => void;
}) {
  const { savedSort, saveSort } = useRecordTableSort(tableId);
  const valid = (sort?: RecordSort) => sort && columns.some((column) => column.id === sort.column && column.sortValue) ? sort : undefined;
  const defaultOrder = valid(defaultSort);
  const sort = valid(explicitSort) ?? valid(savedSort) ?? defaultOrder;
  const viewKey = JSON.stringify([tableId, resetKey, sort?.column, sort?.descending]);
  const [previousViewKey, setPreviousViewKey] = useState(viewKey);
  const [page, setPage] = useState(0);
  if (previousViewKey !== viewKey) {
    setPreviousViewKey(viewKey);
    setPage(0);
  }
  const changeSort = (next?: RecordSort) => {
    const preference = equalRecordSort(next, defaultOrder) ? undefined : next;
    saveSort(preference);
    if (onSortChange) onSortChange(preference);
    else onPageChange?.(0);
  };
  const size = Math.max(1, pageSize);
  const sortValue = columns.find((column) => column.id === sort?.column)?.sortValue;
  const ordered = sortValue ? rows.map((row) => ({ row, value: sortValue(row) })).sort((a, b) => {
    const left = a.value; const right = b.value;
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    const result = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'fa', { numeric: true });
    return sort?.descending ? -result : result;
  }).map(({ row }) => row) : rows;
  // Keep the incoming group order and sort columns independently within each group.
  const groups = new Map<string | null, T[]>();
  for (const row of rows) {
    const group = rowGroup?.(row) ?? null;
    if (!groups.has(group)) groups.set(group, []);
  }
  for (const row of ordered) groups.get(rowGroup?.(row) ?? null)?.push(row);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const currentPage = Math.max(0, Math.min(pageIndex ?? page, pages - 1));
  const changePage = onPageChange ?? setPage;
  const pageStart = currentPage * size;
  const pageEnd = pageStart + size;
  let groupStart = 0;
  const colSpan = columns.length + (actions ? 1 : 0);
  return <div>
    {renderToolbar?.(sort, changeSort)}
    {!equalRecordSort(sort, defaultOrder) && (!explicitSort || onSortChange) && <div dir="ltr" className="flex px-3 py-1.5 print:hidden">
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="بازنشانی مرتب‌سازی" title="بازنشانی مرتب‌سازی" onClick={() => changeSort()}>
        <RotateCcw aria-hidden="true" className="size-4" />
      </Button>
    </div>}
    <DataTable minWidth={minWidth}>
    <thead><tr>{columns.map((column) => {
      const active = sort?.column === column.id;
      const Icon = active ? sort.descending ? ArrowDown : ArrowUp : ChevronsUpDown;
      return <th scope="col" key={column.id} aria-sort={active ? sort.descending ? 'descending' : 'ascending' : undefined}>
        {column.sortValue ? <button type="button" className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 hover:text-sky-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600"
          onClick={() => changeSort({ column: column.id, descending: active && !sort.descending })}>{column.title}<Icon aria-hidden="true" className="size-3.5" /></button> : column.title}
      </th>;
    })}{actions && <th scope="col">عملیات</th>}</tr></thead>
    {!loading && Array.from(groups, ([group, groupRows]) => {
      const start = groupStart;
      groupStart += groupRows.length;
      const visible = groupRows.slice(Math.max(0, pageStart - start), Math.max(0, pageEnd - start));
      if (!visible.length) return null;
      return <tbody key={group === null ? 'unlabeled' : 'group:' + group}>
        {group && <tr><th scope="rowgroup" colSpan={colSpan}>{group}</th></tr>}
        {visible.map((row) => (
          <RecordRow key={rowId(row)} className={rowClassName?.(row)} onOpen={onOpenRow ? () => onOpenRow(row) : undefined}>
            {columns.map((column) => <td key={column.id} className={column.className}>{column.cell(row)}</td>)}
            {actions && <td><div className="flex flex-wrap items-center gap-1">{actions(row)}</div></td>}
          </RecordRow>
        ))}
      </tbody>;
    })}
    {(loading || !rows.length) && <tbody><EmptyRow cols={colSpan} text={loading ? 'در حال بارگذاری…' : emptyText} /></tbody>}
  </DataTable><div className="flex items-center justify-between gap-2 p-3 text-xs text-slate-500"><span>{rows.length} رکورد · صفحه {currentPage + 1} از {pages}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => changePage(currentPage - 1)}>قبلی</Button><Button size="sm" variant="outline" disabled={currentPage >= pages - 1} onClick={() => changePage(currentPage + 1)}>بعدی</Button></div></div></div>;
}
