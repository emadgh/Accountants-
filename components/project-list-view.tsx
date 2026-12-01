'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { AppNavbarContent } from '@/components/app-navbar';
import { projectHref } from '@/components/app-routes';
import { PartyPicker } from '@/components/forms/party-picker';
import { ProjectStatusBadge, projectStatusLabels } from '@/components/project-status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Textarea } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { FilterSearch, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { useUrlValue } from '@/hooks/use-url-value';
import { projectFinancialSummary } from '@/lib/domain/project-summary';
import { notify } from '@/lib/feedback';
import { formatPersianDate } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Project, ProjectStatus } from '@/lib/types';
import { cn, money, normalizeDateKey, uid } from '@/lib/utils';

type ProjectRow = { project: Project; customer: string; income: number; cost: number; profit: number };

export function ProjectListView() {
  const router = useRouter();
  const data = useAccountingStore(useShallow((state) => ({
    projects: state.projects, invoices: state.invoices, products: state.products, returns: state.returns,
    payments: state.payments, checks: state.checks, moneyTransactions: state.moneyTransactions,
    stockMovements: state.stockMovements, adjustments: state.adjustments, customers: state.customers,
    currency: state.settings.currency, hydrated: state.hydrated,
  })));
  const [query, setQuery] = useUrlValue<string>('q', '');
  const [status, setStatus] = useUrlValue<ProjectStatus | 'all'>('status', 'all', (value) => Object.hasOwn(projectStatusLabels, value) ? value as ProjectStatus : 'all');
  const [legacyId] = useUrlValue('projectId', '');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (legacyId) router.replace(projectHref(legacyId, { q: query, status }));
  }, [legacyId, query, router, status]);

  const summaries = useMemo(() => {
    const names = new Map(data.customers.map((customer) => [customer.id, customer.name]));
    return data.projects.map((project): ProjectRow => {
      const { income, cost, costOfGoodsSold, estimatedProfit } = projectFinancialSummary(data, project.id);
      return { project, customer: names.get(project.customerId) || '—', income, cost: cost + costOfGoodsSold, profit: estimatedProfit };
    });
  }, [data]);
  const search = query.trim().toLocaleLowerCase('fa');
  const rows = summaries.filter(({ project, customer }) => (status === 'all' || project.status === status)
    && (project.title + ' ' + customer).toLocaleLowerCase('fa').includes(search));
  const filters = { q: query, status };
  const amount = (value: number) => <bdi>{money(value, 4)} <span className="text-xs text-slate-500">{data.currency}</span></bdi>;
  const columns: RecordColumn<ProjectRow>[] = [
    { id: 'title', title: 'پروژه', sortValue: ({ project }) => project.title, cell: ({ project }) => (
      <div className="min-w-36">
        <RecordAction href={projectHref(project.id, filters)}>{project.title}</RecordAction>
        {project.notes?.trim() && <p className="line-clamp-1 max-w-xs text-xs text-slate-500">{project.notes}</p>}
      </div>
    ) },
    { id: 'customer', title: 'طرف‌حساب', sortValue: ({ customer }) => customer, cell: ({ customer }) => customer },
    { id: 'status', title: 'وضعیت', sortValue: ({ project }) => projectStatusLabels[project.status], cell: ({ project }) => <ProjectStatusBadge status={project.status} /> },
    { id: 'dueDate', title: 'موعد', sortValue: ({ project }) => project.dueDate ? normalizeDateKey(project.dueDate) : null,
      className: 'whitespace-nowrap', cell: ({ project }) => formatPersianDate(project.dueDate || '') },
    { id: 'income', title: 'درآمد خالص', sortValue: ({ income }) => income, cell: ({ income }) => amount(income), className: 'whitespace-nowrap tabular-nums' },
    { id: 'cost', title: 'هزینهٔ ثبت‌شده', sortValue: ({ cost }) => cost, cell: ({ cost }) => amount(cost), className: 'whitespace-nowrap tabular-nums' },
    { id: 'profit', title: 'سود برآوردی', sortValue: ({ profit }) => profit, className: 'whitespace-nowrap font-bold tabular-nums',
      cell: ({ profit }) => <span className={cn(profit > 0 && 'text-emerald-700', profit < 0 && 'text-rose-700')}>{amount(profit)}</span> },
  ];

  if (legacyId) return null;
  return <div dir="rtl">
    <AppNavbarContent title="پروژه‌ها" actions={<Button onClick={() => setCreating(true)}><Plus data-icon="inline-start" /> پروژهٔ جدید</Button>} />
    <Card>
      <TableToolbar>
        <FilterSearch placeholder="جست‌وجوی پروژه یا طرف‌حساب" value={query} onChange={setQuery} />
        <FilterSelect aria-label="وضعیت پروژه" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
          <option value="all">همهٔ وضعیت‌ها</option>
          {Object.entries(projectStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </FilterSelect>
      </TableToolbar>
      <RecordTable tableId="projects" rows={rows} columns={columns} rowId={({ project }) => project.id} minWidth={790}
        loading={!data.hydrated} resetKey={JSON.stringify([query, status])}
        emptyText={data.projects.length ? 'پروژه‌ای مطابق فیلتر پیدا نشد.' : 'هنوز پروژه‌ای ثبت نشده است.'}
        onOpenRow={({ project }) => router.push(projectHref(project.id, filters))} />
    </Card>
    {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(id) => {
      setCreating(false);
      router.push(projectHref(id, filters));
    }} />}
  </div>;
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const save = useAccountingStore((state) => state.upsertProject);
  const { run, busy, error } = usePersistedAction();
  const [title, setTitle] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [notes, setNotes] = useState('');

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent dir="rtl" showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>پروژهٔ جدید</DialogTitle>
        <DialogDescription>عنوان و طرف‌حساب پروژه را وارد کنید.</DialogDescription>
      </DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim() || !customerId || busy) return;
        const now = new Date().toISOString();
        const project: Project = { id: uid('project'), title: title.trim(), customerId, status: 'in-progress',
          dueDate: dueDate || undefined, agreedAmount: amount ?? 0, notes: notes.trim(), createdAt: now, updatedAt: now };
        void run(() => save(project), () => { notify('پروژه ایجاد شد.', 'success'); onCreated(project.id); });
      }}>
        <FieldGroup className="sm:grid-cols-2">
          <Field label="عنوان پروژه" className="sm:col-span-2"><Input value={title} onChange={(event) => setTitle(event.target.value)} required disabled={busy} /></Field>
          <Field label="طرف‌حساب" className="sm:col-span-2"><PartyPicker value={customerId} onChange={setCustomerId} disabled={busy} /></Field>
          <Field label="موعد"><JalaliDatePicker clearable value={dueDate} onChange={setDueDate} disabled={busy} /></Field>
          <Field label="مبلغ توافقی"><FormattedInput min={0} value={amount} onValueChange={setAmount} onClear={() => setAmount(null)} disabled={busy} /></Field>
          <Field label="یادداشت" className="sm:col-span-2"><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} disabled={busy} /></Field>
        </FieldGroup>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <DialogFooter>
          <Button type="submit" disabled={busy || !title.trim() || !customerId}>{busy ? 'در حال ذخیره…' : 'ذخیرهٔ پروژه'}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
