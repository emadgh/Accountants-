'use client';
import type { ReactNode } from 'react';
import { Button } from './button';
import { CustomerOptions } from './customer-options';
import { FilterDate, FilterSearch, FilterSelect, TableToolbar } from './table-toolbar';
import type { Customer } from '@/lib/types';
export interface ListFilters { q: string; status: string; from: string; to: string; customerId: string; projectId: string; balance: string }
export const EMPTY_LIST_FILTERS: ListFilters = { q: '', status: 'all', from: '', to: '', customerId: '', projectId: '', balance: 'all' };
export function FilterBar({ value, onChange, statuses, customers = [], projects = [], choices, children }: {
  value: ListFilters; onChange: (filters: Partial<ListFilters>) => void; statuses: Array<{ value: string; label: string }>;
  customers?: Array<Pick<Customer, 'id' | 'name'> & Partial<Pick<Customer, 'status'>>>; projects?: Array<{ id: string; title: string }>;
  choices?: ReactNode; children?: ReactNode;
}) {
  const patch = onChange;
  return <TableToolbar choices={choices}>
    <FilterSearch value={value.q} onChange={(q) => patch({ q })} placeholder="جستجوی شماره و طرف حساب…" />
    <FilterSelect aria-label="وضعیت سند" value={value.status} onChange={(event) => patch({ status: event.target.value })}><option value="all">همه وضعیت‌ها</option>{statuses.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}</FilterSelect>
    <FilterDate clearable value={value.from} onChange={(from) => patch({ from })} placeholder="از تاریخ" />
    <FilterDate clearable value={value.to} onChange={(to) => patch({ to })} placeholder="تا تاریخ" />
    <FilterSelect aria-label="طرف حساب" value={value.customerId} onChange={(event) => patch({ customerId: event.target.value })}><option value="">همه طرف حساب‌ها</option><CustomerOptions customers={customers} /></FilterSelect>
    <FilterSelect aria-label="پروژه" value={value.projectId} onChange={(event) => patch({ projectId: event.target.value })}><option value="">همه پروژه‌ها</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</FilterSelect>
    {children}<Button type="button" variant="ghost" onClick={() => onChange(EMPTY_LIST_FILTERS)}>پاک‌کردن فیلترها</Button>
  </TableToolbar>;
}
