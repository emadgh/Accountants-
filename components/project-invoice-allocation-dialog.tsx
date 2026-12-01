'use client';

import { useState } from 'react';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FilterSearch, FilterSelect } from '@/components/ui/table-toolbar';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { projectInvoicePortion, projectLineOwners } from '@/lib/domain/project-invoice-lines';
import { notify } from '@/lib/feedback';
import { formatPersianDate, toEnglishDigits } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, Project } from '@/lib/types';
import { invoiceLineNet, money, normalizeDateKey } from '@/lib/utils';

export function ProjectInvoiceAllocationDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const invoices = useAccountingStore((state) => state.invoices);
  const projects = useAccountingStore((state) => state.projects);
  const currency = useAccountingStore((state) => state.settings.currency);
  const upsertProject = useAccountingStore((state) => state.upsertProject);
  const { run, busy, error, setError } = usePersistedAction();
  const [query, setQuery] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [lineIds, setLineIds] = useState<string[]>([]);
  const owners = projectLineOwners(projects);
  const invoice = invoices.find((item) => item.id === invoiceId);
  const ownership = owners.get(invoiceId);
  const existing = invoice ? projectInvoicePortion(invoice, project.id, ownership).lines : [];
  const changed = existing.length !== lineIds.length || existing.some((line) => !lineIds.includes(line.id));
  const matching = invoices.filter((item) => item.kind === 'sale' && item.customerId === project.customerId && item.status !== 'draft' && item.status !== 'void'
    && (item.id === invoiceId || toEnglishDigits(item.number).toLowerCase().includes(toEnglishDigits(query).trim().toLowerCase())))
    .sort((a, b) => normalizeDateKey(b.date).localeCompare(normalizeDateKey(a.date)));
  const selectInvoice = (value: string) => {
    setInvoiceId(value);
    const record = invoices.find((item) => item.id === value);
    setLineIds(record ? projectInvoicePortion(record, project.id, owners.get(value)).lines.map((line) => line.id) : []);
    setError('');
  };
  const allocations = (project.invoiceAllocations ?? []).filter((item) => item.invoiceId !== invoiceId);
  if (lineIds.length || invoice?.projectId === project.id) allocations.push({ invoiceId, lineIds });
  const previewOwners = projectLineOwners(projects.map((item) => item.id === project.id ? { ...project, invoiceAllocations: allocations } : item));
  const preview = invoice ? projectInvoicePortion(invoice, project.id, previewOwners.get(invoiceId)) : undefined;
  const save = (record: Invoice) => void run(
    () => upsertProject({ ...project, invoiceAllocations: allocations }),
    () => { notify('سهم فاکتور ' + record.number + ' در پروژه ذخیره شد.', 'success'); onClose(); },
  );

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <AccountingRecoveryNotice />
      <DialogHeader>
        <DialogTitle>تخصیص ردیف‌های فاکتور به پروژه</DialogTitle>
        <DialogDescription>ردیف‌های مربوط به «{project.title}» را از فاکتور فروش قطعی همان مشتری انتخاب کنید.</DialogDescription>
      </DialogHeader>
      <FilterSearch value={query} onChange={setQuery} placeholder="جست‌وجوی شماره فاکتور" />
      <Field label="فاکتور فروش">
        <FilterSelect value={invoiceId} onChange={(event) => selectInvoice(event.target.value)} disabled={busy}>
          <option value="">انتخاب فاکتور</option>
          {matching.map((item) => <option key={item.id} value={item.id}>{item.number} · {formatPersianDate(item.date)}</option>)}
        </FilterSelect>
      </Field>
      {!matching.length && <p className="text-sm text-slate-500">فاکتور فروش قطعی مطابق جست‌وجو پیدا نشد.</p>}
      {invoice && <fieldset className="max-h-64 space-y-2 overflow-y-auto" disabled={busy || invoice.status === 'void'}>
        <legend className="sr-only">ردیف‌های قابل تخصیص</legend>
        {invoice.items.map((line, index) => {
          const owner = ownership?.byLine.get(line.id);
          const other = owner && owner !== project.id ? projects.find((item) => item.id === owner) : undefined;
          return <label key={line.id} className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm">
            <input type="checkbox" className="mt-1 accent-sky-600" checked={lineIds.includes(line.id)} disabled={!!other} onChange={(event) => {
              const checked = event.target.checked;
              setLineIds((previous) => checked ? [...previous, line.id] : previous.filter((id) => id !== line.id));
              setError('');
            }} />
            <span className="flex-1">{line.description || 'ردیف ' + (index + 1)}
              {other && <small className="block text-slate-500">تخصیص مستقیم به {other.title}</small>}
            </span>
            <bdi className="whitespace-nowrap">{money(invoiceLineNet(line), 4)} {currency}</bdi>
          </label>;
        })}
      </fieldset>}
      {preview && <div className="space-y-1">
        <p className="text-sm">سهم از مبلغ فاکتور <strong><bdi>{money(preview.total, 4)} {currency}</bdi></strong></p>
        <p className="text-xs text-slate-500">تخفیف کل، مالیات و حمل به نسبت ارزش ردیف‌ها تقسیم می‌شوند. سهم دریافت در گزارش نیز برآورد نسبتی است.</p>
      </div>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <DialogFooter>
        <Button type="button" disabled={!invoice || !changed || busy || invoice.status === 'void'} onClick={() => invoice && save(invoice)}>{busy ? 'در حال ذخیره…' : 'ذخیره تخصیص'}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
