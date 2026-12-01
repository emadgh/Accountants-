'use client';
import { FilterChoices, TableToolbar } from '@/components/ui/table-toolbar';
import { useUrlValue } from '@/hooks/use-url-value';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import tint from '@/components/ui/tinted-table.module.css';
import { useRecordId } from '@/hooks/use-record-id';
import { useSearchParams } from 'next/navigation';
import { buildViewHref, invoiceViewHref } from '@/components/app-routes';
import { useShallow } from 'zustand/react/shallow';

import { usePersistedAction } from '@/hooks/use-persisted-action';
import { persistOperation } from '@/lib/operation-result';
import { DataTable } from '@/components/ui/data-table';

import { useMemo, useState } from 'react';
import { Ban, CheckCircle2, Edit3, Eye, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, ReturnDocument } from '@/lib/types';
import { cn, invoiceLineDiscount, invoiceLineNet, money, normalizeDateKey, returnDocumentAmount, returnedQuantityForItem, uid } from '@/lib/utils';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { FormattedInput } from '@/components/ui/formatted-input';
import { confirmDialog, notify, promptDialog } from '@/lib/feedback';
import { AppNavbarContent } from '@/components/app-navbar';
import { Field } from '@/components/ui/field';
import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { ReturnRefundDialog } from '@/components/return-refund-dialog';
import { returnRefundCapacity } from '@/lib/domain/return-refunds';
import { PAYMENT_EPSILON } from '@/lib/payment-allocations';

function blankReturn(invoice?: Invoice): ReturnDocument {
  const now = new Date().toISOString();
  const kind = invoice?.kind === 'purchase' ? 'purchase-return' : 'sale-return';
  return {
    id: uid('return'),
    number: (kind === 'sale-return' ? 'RS-' : 'RP-') + String(Date.now()).slice(-6),
    kind,
    status: 'draft',
    originalInvoiceId: invoice?.id || '',
    originalInvoiceNumber: invoice?.number || '',
    customerId: invoice?.customerId || '',
    customerName: invoice?.customerName || '',
    date: todayIso(),
    items: invoice?.items.map((item) => ({
      id: uid('retrow'),
      originalItemId: item.id,
      productId: item.productId,
      description: item.description,
      unit: item.unit,
      qty: 0,
      unitPrice: item.unitPrice,
    })) || [],
    totalAmount: 0,
    notes: '',
    createdAt: now,
    updatedAt: now,
    auditTrail: [],
  };
}

export function ReturnsView() {
  const submission = usePersistedAction();
  const [refundId, setRefundId] = useState<string | null>(null);
  const [applyCredit, setApplyCredit] = useState(false);
  const { payments, checks } = useAccountingStore(useShallow((state) => ({ payments: state.payments, checks: state.checks })));
  const fromInvoiceId = useSearchParams().get('fromInvoiceId');
  const { invoices,
    returns,
    settings,
    saveReturnDraft,
    finalizeReturn,
    voidReturn,
    deleteReturn, } = useAccountingStore(useShallow((state) => ({ invoices: state.invoices, returns: state.returns, settings: state.settings, saveReturnDraft: state.saveReturnDraft, finalizeReturn: state.finalizeReturn, voidReturn: state.voidReturn, deleteReturn: state.deleteReturn })));

  const fromInvoice = invoices.find((invoice) => invoice.id === fromInvoiceId && invoice.status !== 'draft' && invoice.status !== 'void');
  const [open, setOpen] = useState(!!fromInvoice);
  const [draft, setDraft] = useState<ReturnDocument>(() => blankReturn(fromInvoice));
  const [returnId, selectReturn] = useRecordId();
  const selectedReturn = returns.find((document) => document.id === returnId);
  const refundDocument = returns.find((document) => document.id === refundId);
  const refundPosition = selectedReturn ? returnRefundCapacity(selectedReturn, { invoices, returns, payments, checks }) : undefined;
  const relatedRefunds = selectedReturn ? payments.filter((payment) => payment.refundOfReturnId === selectedReturn.id || payment.returnCredit?.returnId === selectedReturn.id) : [];
  const setSelectedReturn = (document: ReturnDocument | null) => selectReturn(document?.id ?? null);
  const [filter, setFilter] = useUrlValue<'all' | 'sale-return' | 'purchase-return'>('kind', 'all', (value) => value === 'sale-return' || value === 'purchase-return' ? value : 'all');

  const eligibleInvoices = invoices.filter(
    (invoice) => invoice.status !== 'draft' && invoice.status !== 'void'
  );
  const visible = returns.filter((document) => filter === 'all' || document.kind === filter);
  const original = useMemo(
    () => invoices.find((invoice) => invoice.id === draft.originalInvoiceId),
    [invoices, draft.originalInvoiceId]
  );
  const previewAmount = original ? returnDocumentAmount(original, draft.items) : 0;
  const selectedReturnInvoice = selectedReturn ? invoices.find((invoice) => invoice.id === selectedReturn.originalInvoiceId) : undefined;
  const selectedReturnAmount = selectedReturn?.status === 'draft' && selectedReturnInvoice
    ? returnDocumentAmount(selectedReturnInvoice, selectedReturn.items)
    : selectedReturn?.totalAmount || 0;

  const startNew = () => {
    const invoice = fromInvoice ?? eligibleInvoices[0];
    setDraft(blankReturn(invoice));
    setOpen(true);
  };

  const editDraft = (document: ReturnDocument) => {
    setDraft(structuredClone(document));
    setOpen(true);
  };

  const selectInvoice = (invoiceId: string) => {
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (!invoice) {
      setDraft(blankReturn());
      return;
    }
    const currentNumber = draft.number || undefined;
    const next = blankReturn(invoice);
    if (currentNumber) next.number = currentNumber;
    setDraft(next);
  };

  const patchQty = (originalItemId: string, value: number) => {
    setDraft((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.originalItemId === originalItemId ? { ...item, qty: Math.max(0, Number(value || 0)) } : item
      ),
      updatedAt: new Date().toISOString(),
    }));
  };

  const saveDraft = async () => {
    const saved = await submission.run(() => saveReturnDraft(draft));
    if (!saved.ok || !saved.result) return notify(saved.message || 'ذخیره انجام نشد؛ فرم حفظ شد.', 'error');
    const result = saved.result;
    if (!result.ok || !result.returnDocument) {
      notify(result.message || 'ذخیره پیش‌نویس مرجوعی انجام نشد.', 'error');
      return;
    }
    setDraft(structuredClone(result.returnDocument));
    setOpen(false);
  };

  const finalize = async () => {
    const itemCount = draft.items.filter((item) => item.qty > 0).length;
    const approved = await confirmDialog(
      `مرجوعی ${draft.number} با ${itemCount} ردیف و مبلغ ${money(previewAmount)} ${settings.currency} قطعی می‌شود. موجودی انبار و مانده طرف حساب بر اساس فاکتور اصلی دوباره محاسبه خواهند شد. ادامه می‌دهید؟`,
      { title: 'تأیید ثبت نهایی مرجوعی', confirmLabel: 'ثبت نهایی' }
    );
    if (!approved) return;
    const saved = await submission.run(() => finalizeReturn(draft));
    if (!saved.ok || !saved.result) return notify(saved.message || 'ذخیره انجام نشد؛ فرم حفظ شد.', 'error');
    const result = saved.result;
    if (!result.ok || !result.returnDocument) {
      notify(result.message || 'ثبت نهایی مرجوعی انجام نشد.', 'error');
      return;
    }
    setDraft(structuredClone(result.returnDocument));
    setOpen(false);
  };

  const voidDocument = async (document: ReturnDocument) => {
    const reason = await promptDialog('دلیل ابطال سند مرجوعی را وارد کنید:', { title: 'ابطال مرجوعی', confirmLabel: 'ابطال سند', danger: true, placeholder: 'دلیل ابطال...' });
    if (!reason?.trim()) return;
    const result = await persistOperation(() => voidReturn(document.id, reason));
    if (!result.ok) notify(result.message || 'ابطال مرجوعی انجام نشد.', 'error');
  };

  const removeDraft = async (document: ReturnDocument) => {
    if (!(await confirmDialog('پیش‌نویس مرجوعی حذف شود؟', { title: 'حذف پیش‌نویس مرجوعی', confirmLabel: 'حذف', danger: true }))) return;
    const result = await persistOperation(() => deleteReturn(document.id));
    if (!result.ok) notify(result.message || 'حذف پیش‌نویس انجام نشد.', 'error');
  };

  const columns: RecordColumn<ReturnDocument>[] = [
    { id: 'number', title: 'شماره', sortValue: (document) => document.number, cell: (document) => <span className={tint.marker}><RecordAction onOpen={() => setSelectedReturn(document)}>{document.number}</RecordAction></span> },
    { id: 'kind', title: 'نوع', cell: (document) => document.kind === 'sale-return' ? 'مرجوعی فروش' : 'مرجوعی خرید' },
    { id: 'original', title: 'فاکتور اصلی', sortValue: (document) => document.originalInvoiceNumber, cell: (document) => <RecordAction href={invoiceViewHref(document.originalInvoiceId, document.kind === 'sale-return' ? 'sale' : 'purchase')}>{document.originalInvoiceNumber}</RecordAction> },
    { id: 'customer', title: 'طرف حساب', sortValue: (document) => document.customerName, cell: (document) => <RecordAction href={buildViewHref('ledger', { customerId: document.customerId })}>{document.customerName}</RecordAction> },
    { id: 'date', title: 'تاریخ', sortValue: (document) => normalizeDateKey(document.date), cell: (document) => formatPersianDate(document.date) },
    { id: 'amount', title: 'مبلغ', sortValue: (document) => document.totalAmount, className: tint.amount, cell: (document) => money(document.totalAmount) + ' ' + settings.currency },
    { id: 'status', title: 'وضعیت', sortValue: (document) => document.status, cell: (document) => <ReturnStatusBadge document={document} /> },
  ];

  return <div className="space-y-5">
    <AppNavbarContent
      title="مرجوعی فروش و خرید"
      subtitle="سند مستقل و قابل ردیابی با ارجاع به فاکتور اصلی؛ مرجوعی جزئی و کامل پشتیبانی می‌شود."
      actions={<Button disabled={!eligibleInvoices.length} onClick={startNew}><Plus className="h-4 w-4" /> مرجوعی جدید</Button>}
    />

    <Card>
      <TableToolbar choices={<FilterChoices label="نوع سند مرجوعی" value={filter} onChange={setFilter} options={[
        { value: 'all', label: 'همه' },
        { value: 'sale-return', label: 'مرجوعی فروش' },
        { value: 'purchase-return', label: 'مرجوعی خرید' },
      ]} />} />
      <RecordTable tableId="returns" rows={visible} columns={columns} resetKey={filter} minWidth={900}
        rowId={(document) => document.id} onOpenRow={setSelectedReturn}
        emptyText="سند مرجوعی با این فیلتر پیدا نشد."
        rowClassName={(document) => cn(tint.row, document.status === 'void' ? tint.rose : document.status === 'draft' ? tint.violet : document.kind === 'sale-return' ? tint.cyan : tint.pink)}
        actions={(document) => <>
              <Button variant="ghost" size="icon" onClick={() => setSelectedReturn(document)} title="نمایش جزئیات" aria-label={'نمایش جزئیات مرجوعی ' + document.number}><Eye className="h-4 w-4" /></Button>
              {document.status === 'draft' && <Button variant="ghost" size="icon" onClick={() => editDraft(document)} title="ویرایش"><Edit3 className="h-4 w-4" /></Button>}
              {document.status === 'draft' && <Button variant="ghost" size="icon" className="text-rose-600" onClick={() => removeDraft(document)} title="حذف پیش‌نویس"><Trash2 className="h-4 w-4" /></Button>}
              {document.status === 'final' && <Button variant="danger" size="sm" onClick={() => voidDocument(document)}><Ban className="h-4 w-4" /> ابطال</Button>}
            </>} />
    </Card>

    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-full max-w-5xl">
        <DialogHeader>
          <DialogTitle className="text-lg font-black">{draft.kind === 'sale-return' ? 'مرجوعی فروش' : 'مرجوعی خرید'}</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">فقط مقدار کالا/خدمت برگشتی را وارد کنید. مبلغ مالی مرجوعی با نسبت مبلغ خالص فاکتور اصلی محاسبه می‌شود.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 md:grid-cols-4">
          <Field label="فاکتور اصلی">
            <select disabled={draft.status !== 'draft' && !!draft.originalInvoiceId} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm" value={draft.originalInvoiceId} onChange={(e) => selectInvoice(e.target.value)}>
              <option value="">انتخاب...</option>
              {eligibleInvoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.kind === 'sale' ? 'فروش' : 'خرید'} {invoice.number} — {invoice.customerName}</option>)}
            </select>
          </Field>
          <Field label="شماره سند"><Input value={draft.number} onChange={(e) => setDraft({ ...draft, number: e.target.value })} /></Field>
          <Field label="تاریخ"><JalaliDatePicker value={draft.date} onChange={(date) => setDraft({ ...draft, date })} /></Field>
          <Field label="طرف حساب"><Input readOnly className="bg-slate-100" value={original?.customerName || draft.customerName} /></Field>
        </div>

        {original ? <DataTable minWidth={780} viewportClassName="max-h-[46vh] rounded-xl border border-slate-200">
            <thead><tr><th>شرح</th><th>مقدار فاکتور</th><th>قبلاً مرجوع</th><th>قابل مرجوعی</th><th>مقدار این سند</th><th>قیمت واحد</th><th>تخفیف ردیف</th><th>قیمت خالص</th></tr></thead>
            <tbody>
              {draft.items.map((item) => {
                const source = original.items.find((sourceItem) => sourceItem.id === item.originalItemId);
                if (!source) return null;
                const already = returnedQuantityForItem(source.id, returns, draft.id);
                const remaining = Math.max(0, Number(source.qty || 0) - already);
                return <tr key={item.id}>
                  <td className="font-bold">{source.description}</td>
                  <td>{money(source.qty)} {source.unit}</td>
                  <td>{money(already)}</td>
                  <td className="font-bold">{money(remaining)}</td>
                  <td><FormattedInput className="w-28" min={0} max={remaining} step="any" value={item.qty} onValueChange={(qty) => patchQty(item.originalItemId, qty)} /></td>
                  <td>{money(source.unitPrice)}</td>
                  <td>{invoiceLineDiscount(source) > 0 ? money(invoiceLineDiscount(source)) : '—'}</td>
                  <td>{money(Number(source.qty || 0) > 0 ? invoiceLineNet(source) / Number(source.qty || 0) : 0)}</td>
                </tr>;
              })}
            </tbody>
          </DataTable> : <div className="rounded-xl bg-slate-50 py-10 text-center text-sm text-slate-400">ابتدا فاکتور اصلی را انتخاب کنید.</div>}

        <div className="grid gap-3 md:grid-cols-[1fr_.45fr]">
          <Field label="توضیحات"><Textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="علت مرجوعی، شماره حواله یا توضیحات..." /></Field>
          <Card className="shadow-none"><CardContent>
            <div className="text-xs font-bold text-slate-500">مبلغ مرجوعی این سند</div>
            <div className="mt-2 text-xl font-black text-sky-700">{money(previewAmount)} <span className="text-xs">{settings.currency}</span></div>
            <div className="mt-2 text-[10px] leading-5 text-slate-400">تخفیف، مالیات و هزینه‌های سطح فاکتور به نسبت ارزش ردیف‌های برگشتی تخصیص داده می‌شوند.</div>
          </CardContent></Card>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>انصراف</Button>
          <Button variant="outline" disabled={submission.busy || !original} onClick={() => void saveDraft()}><Save className="h-4 w-4" /> ذخیره پیش‌نویس</Button>
          <Button disabled={submission.busy || !original || !draft.items.some((item) => item.qty > 0)} onClick={() => void finalize()}><CheckCircle2 className="h-4 w-4" /> ثبت نهایی مرجوعی</Button>
        </div>
      </DialogContent>
    </Dialog>
    <RecordDetailsDialog
      open={!!selectedReturn}
      onOpenChange={(open) => !open && setSelectedReturn(null)}
      title={'مرجوعی ' + (selectedReturn?.number || '')}
      description={selectedReturn?.status === 'void' ? 'این سند باطل شده است و فقط برای مشاهده نگهداری می‌شود.' : selectedReturn?.status === 'final' ? 'این سند قطعی شده و بر موجودی و مانده طرف حساب اثر گذاشته است.' : 'این سند هنوز پیش‌نویس است.'}
      fields={selectedReturn ? [
        { label: 'نوع', value: selectedReturn.kind === 'sale-return' ? 'مرجوعی فروش' : 'مرجوعی خرید' },
        { label: 'فاکتور اصلی', value: <RecordAction href={invoiceViewHref(selectedReturn.originalInvoiceId, selectedReturn.kind === 'sale-return' ? 'sale' : 'purchase')}>{selectedReturn.originalInvoiceNumber}</RecordAction> },
        { label: 'طرف حساب', value: selectedReturn.customerName },
        { label: 'تاریخ', value: formatPersianDate(selectedReturn.date) },
        { label: 'وضعیت', value: selectedReturn.status === 'final' ? 'قطعی' : selectedReturn.status === 'void' ? 'باطل' : 'پیش‌نویس' },
        { label: 'مبلغ', value: money(selectedReturnAmount) + ' ' + settings.currency },
        { label: 'توضیحات', value: selectedReturn.notes, className: 'sm:col-span-2' },
        ...(selectedReturn.status === 'void' ? [{ label: 'دلیل ابطال', value: selectedReturn.voidReason, className: 'sm:col-span-2' }] : []),
      ] : []}
      onEdit={selectedReturn?.status === 'draft' ? () => { const document = selectedReturn; setSelectedReturn(null); editDraft(document); } : undefined}
    >
      {selectedReturn?.status === 'final' && <div className="flex flex-wrap items-center gap-2 text-sm">
        {refundPosition && refundPosition.available > PAYMENT_EPSILON && <Button variant="outline" size="sm" onClick={() => {
          setApplyCredit(false);
          setRefundId(selectedReturn.id);
          setSelectedReturn(null);
        }}>ثبت استرداد وجه · {money(refundPosition.available, 4)} {settings.currency}</Button>}
        {refundPosition && refundPosition.available > PAYMENT_EPSILON && <Button variant="outline" size="sm" onClick={() => {
          setApplyCredit(true);
          setRefundId(selectedReturn.id);
          setSelectedReturn(null);
        }}>تخصیص به فاکتور دیگر</Button>}
        {relatedRefunds.map((payment) => <RecordAction key={payment.id} href={buildViewHref('payments', { recordId: payment.id })}>{payment.returnCredit ? 'تخصیص اعتبار' : 'استرداد'} {payment.documentNumber} · {money(payment.amount, 4)}</RecordAction>)}
      </div>}
      {selectedReturn && <DataTable minWidth={420} viewportClassName="max-h-[35vh] rounded-xl border border-slate-200">
          <thead><tr><th>شرح</th><th>مقدار</th><th>قیمت واحد</th></tr></thead>
          <tbody>{selectedReturn.items.filter((item) => item.qty > 0).map((item) => <tr key={item.id}>
            <td><RecordAction href={item.productId ? buildViewHref('products', { recordId: item.productId }) : undefined}>{item.description}</RecordAction></td><td>{money(item.qty)} {item.unit}</td><td>{money(item.unitPrice)} {settings.currency}</td>
          </tr>)}</tbody>
        </DataTable>}
    </RecordDetailsDialog>
    {refundDocument && <ReturnRefundDialog key={refundDocument.id} document={refundDocument} credit={applyCredit} onClose={() => {
      setRefundId(null);
      setSelectedReturn(refundDocument);
    }} />}
  </div>;
}

function ReturnStatusBadge({ document }: { document: ReturnDocument }) {
  if (document.status === 'void') return <Badge className="bg-rose-50 text-rose-700"><Ban className="ml-1 h-3 w-3" /> باطل</Badge>;
  if (document.status === 'final') return <Badge className="bg-emerald-50 text-emerald-700"><CheckCircle2 className="ml-1 h-3 w-3" /> قطعی</Badge>;
  return <Badge><RotateCcw className="ml-1 h-3 w-3" /> پیش‌نویس</Badge>;
}
