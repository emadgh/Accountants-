'use client';

import { useState } from 'react';
import { buildViewHref, invoiceViewHref, withInvoiceReturn } from '@/components/app-routes';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { RecordAction } from '@/components/ui/record-row';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, Project } from '@/lib/types';
import { money, uid } from '@/lib/utils';

export function ProjectMilestones({ project, invoices, currency, returnTo }: { project: Project; invoices: Invoice[]; currency: string; returnTo: string }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const saveProject = useAccountingStore((state) => state.upsertProject);
  const { run, busy, error } = usePersistedAction();
  const stages = project.milestones || [];
  const save = (milestones: NonNullable<Project['milestones']>, after?: () => void) => void run(() => saveProject({ ...project, milestones }), after);
  return <Card>
    <CardHeader><CardTitle>مراحل تحویل و تأیید مشتری</CardTitle></CardHeader>
    <CardContent className="grid gap-3">
      {stages.map((stage) => <div key={stage.id} className="grid gap-2 rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{stage.title}</strong>
          {stage.billingAmount !== undefined && <span className="text-sm">{money(stage.billingAmount)} {currency}</span>}
          <span className="text-xs text-slate-600">{stage.dueDate ? 'موعد ' + formatPersianDate(stage.dueDate) : 'بدون موعد'}</span>
          {stage.approvedAt ? <span className="text-sm font-bold text-emerald-700">تأیید مشتری · {formatPersianDate(stage.approvedAt)}</span>
            : <Button size="sm" variant="outline" disabled={busy} onClick={() => save(stages.map((item) => item.id === stage.id ? { ...item, approvedAt: todayIso() } : item))}>ثبت تأیید مشتری</Button>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="فاکتور مرحله‌ای"><select className="h-9 rounded-lg border border-slate-200 px-2 text-sm" disabled={busy} value={stage.invoiceId || ''} onChange={(event) => {
            const invoiceId = event.target.value || undefined;
            save(stages.map((item) => item.id === stage.id ? { ...item, invoiceId } : item));
          }}>
            <option value="">بدون فاکتور</option>
            {invoices.filter((invoice) => invoice.kind === 'sale' && invoice.status !== 'draft'
              && (invoice.id === stage.invoiceId || (invoice.status !== 'void' && !stages.some((item) => item.invoiceId === invoice.id))))
              .map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.number}</option>)}
          </select></Field>
          {stage.invoiceId && <RecordAction href={withInvoiceReturn(invoiceViewHref(stage.invoiceId, 'sale'), returnTo)}>باز کردن فاکتور</RecordAction>}
          {stage.approvedAt && project.status !== 'cancelled' && !invoices.some((invoice) => invoice.id === stage.invoiceId && invoice.status !== 'void') &&
            <RecordAction href={withInvoiceReturn(buildViewHref('sale-new', { projectId: project.id, milestoneId: stage.id }), returnTo)}>صدور فاکتور مرحله</RecordAction>}
        </div>
      </div>)}
      <form className="grid items-end gap-2 sm:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim() || busy) return;
        save([...stages, { id: uid('milestone'), title: title.trim(), ...(date ? { dueDate: date } : {}), billingAmount: amount ?? undefined }], () => { setTitle(''); setDate(''); setAmount(null); });
      }}>
        <Field label="عنوان مرحله"><Input value={title} onChange={(event) => setTitle(event.target.value)} disabled={busy} /></Field>
        <Field label="موعد مرحله"><JalaliDatePicker value={date} onChange={setDate} clearable disabled={busy} /></Field>
        <Field label="مبلغ مرحله"><FormattedInput min={0} value={amount} onValueChange={setAmount} onClear={() => setAmount(null)} disabled={busy} /></Field>
        <Button type="submit" disabled={!title.trim() || busy}>افزودن مرحله</Button>
      </form>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </CardContent>
  </Card>;
}
