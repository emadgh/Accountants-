'use client';
import { useState, type ReactNode } from 'react';
import { DataTable } from './data-table';
import { Button } from './button';
import { RecordRow } from './record-row';

export interface RecordColumn<T> {
  id: string; title: string; cell: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number | null; className?: string;
}
export interface RecordSort { column: string; descending: boolean }

export function RecordTable<T>({ rows, columns, rowId, rowClassName, pageSize = 25, loading = false, emptyText = 'رکوردی مطابق فیلتر پیدا نشد.', actions, sort: controlledSort, onSortChange, onOpenRow, pageIndex, onPageChange }: {
  rows: readonly T[]; columns: readonly RecordColumn<T>[]; rowId: (row: T) => string;
  rowClassName?: (row: T) => string;
  pageSize?: number; loading?: boolean; emptyText?: string; actions?: (row: T) => ReactNode;
  sort?: RecordSort; onSortChange?: (sort: RecordSort) => void;
  onOpenRow?: (row: T) => void;
  pageIndex?: number; onPageChange?: (pageIndex: number) => void;
}) {
  const [localSort, setLocalSort] = useState<RecordSort>();
  const sort = controlledSort ?? localSort;
  const sortKey = sort ? `${sort.column}:${sort.descending}` : '';
  const [previousSortKey, setPreviousSortKey] = useState(sortKey);
  const [page, setPage] = useState(0);
  if (previousSortKey !== sortKey) {
    setPreviousSortKey(sortKey);
    setPage(0);
  }
  const changeSort = (next: RecordSort) => {
    if (onSortChange) onSortChange(next);
    else setLocalSort(next);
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
  const pages = Math.max(1, Math.ceil(ordered.length / size));
  const currentPage = Math.max(0, Math.min(pageIndex ?? page, pages - 1));
  const changePage = onPageChange ?? setPage;
  return <div><div className="table-wrap"><DataTable className="data-table">
    <thead><tr>{columns.map((column) => <th key={column.id} aria-sort={sort?.column === column.id ? sort.descending ? 'descending' : 'ascending' : column.sortValue ? 'none' : undefined}>
      {column.sortValue ? <button type="button" onClick={() => changeSort({ column: column.id, descending: sort?.column === column.id && !sort.descending })}>{column.title}{sort?.column === column.id ? sort.descending ? ' ↓' : ' ↑' : ''}</button> : column.title}
    </th>)}{actions && <th>عملیات</th>}</tr></thead>
    <tbody>{!loading && ordered.slice(currentPage * size, (currentPage + 1) * size).map((row) => <RecordRow key={rowId(row)} className={rowClassName?.(row)} onOpen={onOpenRow ? () => onOpenRow(row) : undefined}>{columns.map((column) => <td key={column.id} className={column.className}>{column.cell(row)}</td>)}{actions && <td>{actions(row)}</td>}</RecordRow>)}
      {(loading || !rows.length) && <tr><td colSpan={columns.length + (actions ? 1 : 0)} className="!py-12 text-center text-slate-500" role="status">{loading ? 'در حال بارگذاری…' : emptyText}</td></tr>}
    </tbody>
  </DataTable></div><div className="flex items-center justify-between gap-2 p-3 text-xs text-slate-500"><span>{rows.length} رکورد · صفحه {currentPage + 1} از {pages}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => changePage(currentPage - 1)}>قبلی</Button><Button size="sm" variant="outline" disabled={currentPage >= pages - 1} onClick={() => changePage(currentPage + 1)}>بعدی</Button></div></div></div>;
}
