'use client';
import { AppNavbarContent } from '@/components/app-navbar';
import { FilterChoices, FilterSearch, TableToolbar } from '@/components/ui/table-toolbar';
import { replaceUrlQuery, useUrlValue } from '@/hooks/use-url-value';
import { RecordAction } from '@/components/ui/record-row';
import { useRecordId } from '@/hooks/use-record-id';
import { buildViewHref, invoiceViewHref } from '@/components/app-routes';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useShallow } from 'zustand/react/shallow';

import { PaymentFields } from '@/components/forms/payment-fields';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import tint from '@/components/ui/tinted-table.module.css';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { paymentCapacity } from '@/lib/domain/payment-capacity';
import { persistOperation } from '@/lib/operation-result';
import { allocatedAmountForPayment, PAYMENT_EPSILON, paymentAllocations } from '@/lib/payment-allocations';
import { closedCreditByReceipt } from '@/lib/balance-closures';
import { recordsById } from '@/lib/domain/indexes';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { notify, promptDialog } from '@/lib/feedback';
import { formatPersianDate, todayIso, toPersianDigits } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Payment } from '@/lib/types';
import { cn, effectivePaymentAmount, invoiceOutstandingAmount, money, normalizeDateKey, resolvedPaymentDirection, uid } from '@/lib/utils';
import {
  ArrowDownToLine, ArrowUpFromLine,
  Split,
  Trash2
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { LedgerInvoicePicker } from './ledger-invoice-picker';
import { PaymentAllocationLinks } from './payment-allocation-links';

const emptyPayment = (direction: Payment['direction'] = 'receipt', documentNumber = '', customerId = ''): Payment => ({
  id: uid('pay'), documentNumber, customerId, invoiceId: '', direction, method: 'cash',
  amount: 0, date: todayIso(), reference: '', notes: '',
});
const paymentMethods: Record<Payment['method'], string> = { cash: 'نقدی', card: 'کارت / واریز', check: 'چک', 'return-credit': 'اعتبار مرجوعی', 'opening-credit': 'بستانکاری اول دوره' };

export function PaymentsView() {
  const submission = usePersistedAction();
  const projects = useAccountingStore((state) => state.projects);
  const { payments, customers, invoices, checks, returns, adjustments, reserveDocumentNumber, addPayment, deletePayment, settings } = useAccountingStore(useShallow((state) => ({ payments: state.payments, customers: state.customers, invoices: state.invoices, checks: state.checks, returns: state.returns, adjustments: state.adjustments, reserveDocumentNumber: state.reserveDocumentNumber, addPayment: state.addPayment, deletePayment: state.deletePayment, settings: state.settings })));
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [allocatingId, setAllocatingId] = useUrlValue<string>('allocateId', '');
  const allocating = payments.find((payment) => payment.id === allocatingId && payment.method !== 'opening-credit');
  const [paymentId, selectPayment] = useRecordId();
  const selectedPayment = payments.find((payment) => payment.id === paymentId);
  const closedCredit = closedCreditByReceipt(adjustments);
  const selectedClosedCredit = selectedPayment ? closedCredit.get(selectedPayment.id) ?? 0 : 0;
  const setSelectedPayment = (payment: Payment | null) => selectPayment(payment?.id ?? null);
  const [q, setQ] = useUrlValue<string>('q', '');
  const [directionFilter, setDirectionFilter] = useUrlValue<'all' | Payment['direction']>('direction', 'all',
    (value) => value === 'receipt' || value === 'payment' ? value : 'all');
  const [form, setForm] = useState<Payment>(() => emptyPayment());
  const [newDirection] = useUrlValue<'receipt' | 'payment' | ''>('new', '', (value) => value === 'receipt' || value === 'payment' ? value : '');
  const [newCustomerId] = useUrlValue<string>('customerId', '');
  const [newProjectId] = useUrlValue<string>('projectId', '');
  const newCustomer = customers.find((item) => item.id === newCustomerId);
  const newProject = projects.find((item) => item.id === newProjectId && item.customerId === newCustomerId && item.status !== 'cancelled');
  const paymentProject = projects.find((item) => item.id === form.projectId);
  const launched = useRef(false);
  useEffect(() => {
    if (!newDirection) {
      launched.current = false;
      return;
    }
    if (!newCustomer || launched.current || (newProjectId && (!newProject || newDirection !== 'receipt'))) return;
    launched.current = true;
    setForm({ ...emptyPayment(newDirection, reserveDocumentNumber(newDirection), newCustomer.id), projectId: newProject?.id });
    setFormError('');
    setOpen(true);
    replaceUrlQuery((params) => {
      params.delete('new');
      params.delete('customerId');
      params.delete('projectId');
    });
  }, [newDirection, newCustomer, newProjectId, newProject, reserveDocumentNumber]);

  const start = (direction: Payment['direction'] = 'receipt') => {
    setForm(emptyPayment(direction, reserveDocumentNumber(direction)));
    setFormError('');
    setOpen(true);
  };

  const customersById = recordsById(customers);
  const invoicesById = recordsById(invoices);
  const customerName = (id: string) => customersById.get(id)?.name || '—';
  const invoiceFor = (payment: Payment) => payment.invoiceId ? invoicesById.get(payment.invoiceId) : undefined;
  const directionOf = (payment: Payment) => resolvedPaymentDirection(payment, invoiceFor(payment));
  const detailCheck = checks.find((check) => check.id === selectedPayment?.checkId);
  const detailHasAllocations = !!selectedPayment && (paymentAllocations(selectedPayment).length > 0 || !!selectedPayment.openingAllocation || selectedClosedCredit > 0);
  const detailCanAllocate = selectedPayment && selectedPayment.method !== 'opening-credit' && !selectedPayment.refundOfReturnId && !selectedPayment.returnCredit && (detailHasAllocations || detailCheck?.status === 'pending' || effectivePaymentAmount(selectedPayment, checks) > 0);

  const list = payments.filter((payment) =>
    (directionFilter === 'all' || directionOf(payment) === directionFilter) &&
    (customerName(payment.customerId) + ' ' + payment.documentNumber + ' ' + (payment.reference || '') + ' ' + (directionOf(payment) === 'receipt' ? 'دریافت' : 'پرداخت'))
      .toLowerCase()
      .includes(q.toLowerCase())
  );

  const invoiceOptions = invoices.filter((invoice) =>
    invoice.status !== 'draft' &&
    invoice.status !== 'void' &&
    invoiceOutstandingAmount(invoice, payments, checks, returns, adjustments) > 0 &&
    invoice.kind === (form.direction === 'receipt' ? 'sale' : 'purchase') &&
    (!form.customerId || invoice.customerId === form.customerId)
  );

  const selectedInvoice = invoices.find((item) => item.id === form.invoiceId);
  const capacity = selectedInvoice ? paymentCapacity(selectedInvoice, { payments, checks, returns, adjustments }) : undefined;

  const selectInvoice = (invoiceId: string) => {
    if (!invoiceId) {
      setForm({ ...form, invoiceId: '' });
      return;
    }
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (!invoice) return;
    const direction: Payment['direction'] = invoice.kind === 'sale' ? 'receipt' : 'payment';
    const remaining = paymentCapacity(invoice, { payments, checks, returns, adjustments }).available;
    setForm({
      ...form,
      invoiceId: invoice.id,
      customerId: invoice.customerId,
      direction,
      documentNumber: direction === form.direction ? form.documentNumber : reserveDocumentNumber(direction),
      checkId: undefined,
      amount: remaining,
    });
  };



  const submit = async () => {
    const result = await submission.run(() => addPayment(form), () => setOpen(false));
    setFormError(result.message || '');
  };

  const removePayment = async (payment: Payment) => {
    const otherPayments = payments.filter((item) => item.id !== payment.id);
    const impact = paymentAllocations(payment).flatMap(({ invoiceId }) => {
      const invoice = invoicesById.get(invoiceId);
      if (!invoice) return [];
      const nextBalance = invoiceOutstandingAmount(invoice, otherPayments, checks, returns, adjustments);
      return [`ماندهٔ فاکتور ${invoice.number} پس از حذف ${money(nextBalance, 4)} ${settings.currency} خواهد بود.`];
    }).join(' ');
    const reason = await promptDialog(
      `حذف سند ${payment.documentNumber}. ${impact} در صورت ثبت حسابداری، سند معکوس ایجاد می‌شود. دلیل حذف را وارد کنید.`,
      { title: 'حذف تراکنش', confirmLabel: 'حذف و ثبت دلیل', danger: true, placeholder: 'دلیل حذف...' },
    );
    if (!reason?.trim()) return;
    const result = await persistOperation(() => deletePayment(payment.id, reason));
    if (result.ok) setSelectedPayment(null);
    else notify(result.message || 'حذف تراکنش انجام نشد.', 'error');
  };

  const checksById = recordsById(checks);
  const rows = list.map((payment) => {
    const direction = directionOf(payment);
    const check = payment.checkId ? checksById.get(payment.checkId) : undefined;
    const effective = effectivePaymentAmount(payment, checks) > 0;
    const allocations = paymentAllocations(payment);
    const closedAmount = closedCredit.get(payment.id) ?? 0;
    const targetCount = allocations.length + Number(!!payment.openingAllocation) + Number(closedAmount > 0);
    const remaining = Math.max(0, payment.amount - allocatedAmountForPayment(payment) - closedAmount);
    return { payment, direction, check, effective, allocations, targetCount, remaining,
      canAllocate: payment.method !== 'opening-credit' && !payment.refundOfReturnId && !payment.returnCredit && (effective || check?.status === 'pending' || targetCount > 0) };
  });
  const columns: RecordColumn<typeof rows[number]>[] = [
    { id: 'number', title: 'سند', className: 'whitespace-nowrap', sortValue: ({ payment }) => payment.documentNumber, cell: ({ payment, direction }) => <>
      <span className={tint.marker}><RecordAction onOpen={() => setSelectedPayment(payment)}><bdi>{payment.documentNumber}</bdi></RecordAction></span>
      <span className="block text-xs text-slate-500">{payment.returnCredit || payment.method === 'opening-credit' ? 'تخصیص' : payment.refundOfReturnId ? 'استرداد مرجوعی' : direction === 'receipt' ? 'دریافت' : 'پرداخت'} · {paymentMethods[payment.method]}</span>
    </> },
    { id: 'date', title: 'تاریخ', className: 'whitespace-nowrap', sortValue: ({ payment }) => normalizeDateKey(payment.date), cell: ({ payment }) => formatPersianDate(payment.date) },
    { id: 'customer', title: 'طرف حساب', sortValue: ({ payment }) => customerName(payment.customerId), cell: ({ payment }) => <RecordAction href={buildViewHref('ledger', { customerId: payment.customerId })}>{customerName(payment.customerId)}</RecordAction> },
    { id: 'amount', title: 'مبلغ', sortValue: ({ payment }) => payment.amount, className: cn(tint.amount, 'whitespace-nowrap'), cell: ({ payment }) => <><bdi>{money(payment.amount, 4)}</bdi> <span className="text-xs font-normal text-slate-500">{settings.currency}</span></> },
    { id: 'allocations', title: 'تخصیص', className: 'whitespace-nowrap', cell: ({ payment, allocations, targetCount, remaining }) => {
      if (payment.refundOfReturnId) return <RecordAction href={buildViewHref('returns', { recordId: payment.refundOfReturnId })}>مرجوعی مبنا</RecordAction>;
      if (!targetCount) return <span className="text-xs font-semibold text-slate-600">تخصیص‌نیافته</span>;
      const invoice = targetCount === 1 && allocations.length === 1 ? invoicesById.get(allocations[0].invoiceId) : undefined;
      const summary = targetCount > 1
        ? `${toPersianDigits(targetCount)} ${allocations.length === targetCount ? 'فاکتور' : 'مقصد'}`
        : payment.openingAllocation ? 'اول دوره' : allocations.length ? '۱ فاکتور' : 'بستن بستانکاری';
      return <>
        {invoice
          ? <RecordAction href={invoiceViewHref(invoice.id, invoice.kind)} label={'فاکتور ' + invoice.number}><bdi>{invoice.number}</bdi></RecordAction>
          : <RecordAction onOpen={() => setSelectedPayment(payment)} label={`تخصیص‌های سند ${payment.documentNumber}، ${summary}`}>{summary}</RecordAction>}
        {remaining > PAYMENT_EPSILON && <span className="block text-xs text-amber-800">{money(remaining, 4)} {settings.currency} تخصیص‌نیافته</span>}
      </>;
    } },
    { id: 'status', title: 'وضعیت', className: 'whitespace-nowrap', cell: ({ payment, effective, check }) => {
      if (payment.method !== 'check') return <span className="text-xs text-slate-500">اعمال‌شده</span>;
      if (effective) return <Badge className="bg-emerald-50 text-emerald-700">وصول / پاس‌شده</Badge>;
      if (check?.status === 'bounced') return <Badge className="bg-rose-50 text-rose-700">برگشتی</Badge>;
      return <Badge className="bg-amber-50 text-amber-700">{check ? 'در انتظار' : 'چک نامعتبر'}</Badge>;
    } },
  ];

  return <div className="space-y-5">
    <AppNavbarContent
      title="دریافت و پرداخت"
      subtitle="دریافت از مشتری و پرداخت به تامین‌کننده با تسویه صحیح نقدی، کارت و چک"
      actions={<div className="flex gap-2"><Button variant="outline" onClick={() => start('payment')}><ArrowUpFromLine className="h-4 w-4" /> پرداخت جدید</Button><Button onClick={() => start('receipt')}><ArrowDownToLine className="h-4 w-4" /> دریافت جدید</Button></div>}
    />
    <Card>
      <TableToolbar choices={<FilterChoices label="نوع تراکنش" value={directionFilter} onChange={setDirectionFilter} options={[
        { value: 'all', label: 'همه' },
        { value: 'receipt', label: 'دریافت‌ها' },
        { value: 'payment', label: 'پرداخت‌ها' },
      ]} />}><FilterSearch value={q} onChange={setQ} /></TableToolbar>
      <RecordTable tableId="payments" rows={rows} columns={columns} resetKey={JSON.stringify([q, directionFilter])}
        rowId={({ payment }) => payment.id} onOpenRow={({ payment }) => setSelectedPayment(payment)}
        emptyText="تراکنشی مطابق جست‌وجو پیدا نشد."
        rowClassName={({ check, direction, effective }) => effective
          ? direction === 'receipt' ? tint.green : tint.orange
          : cn(tint.row, check?.status === 'bounced' ? tint.rose : tint.amber)}
        actions={({ payment, direction, canAllocate }) => canAllocate && <Button type="button" variant="outline" size="sm"
          aria-label={`تخصیص ${direction === 'receipt' ? 'دریافت' : 'پرداخت'} سند ${payment.documentNumber}`}
          onClick={() => setAllocatingId(payment.id)}><Split className="size-4" /> تخصیص</Button>} />
    </Card>

    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader>
          <DialogTitle className="text-lg font-black">{paymentProject ? 'دریافت علی‌الحساب پروژه' : form.direction === 'receipt' ? 'ثبت دریافت' : 'ثبت پرداخت'}</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">{paymentProject ? `پروژهٔ ${paymentProject.title} · پس از ذخیره، از همین سند می‌توانید مبلغ را به فاکتورهای طرف‌حساب تخصیص دهید.` : 'فاکتور فروش فقط با دریافت و فاکتور خرید فقط با پرداخت تسویه می‌شود. چک تا زمان وصول/پاس شدن روی تسویه اثر ندارد.'}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {formError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2">{formError}</p>}
          <Field label="نوع تراکنش">
            <Select disabled={!!paymentProject} value={form.direction} onChange={(e) => { const direction = e.target.value as Payment['direction']; setForm({ ...form, direction, documentNumber: reserveDocumentNumber(direction), invoiceId: '', checkId: undefined }); }}>
              <option value="receipt">دریافت</option><option value="payment">پرداخت</option>
            </Select>
          </Field>
          <Field label="شماره سند"><Input value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} /></Field>
          <Field label="طرف حساب *">
            <Select disabled={!!paymentProject} value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value, invoiceId: '', checkId: undefined })}>
              <option value="">انتخاب...</option>{customers.filter((customer) => customer.status !== 'archived' || customer.id === form.customerId).map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
            </Select>
          </Field>
          {!paymentProject && <Field label="فاکتور مرتبط">
            <Select value={form.invoiceId || ''} onChange={(e) => selectInvoice(e.target.value)}>
              <option value="">بدون اتصال</option>{invoiceOptions.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.kind === 'sale' ? 'فروش' : 'خرید'} {invoice.number} — مانده {money(invoiceOutstandingAmount(invoice, payments, checks, returns, adjustments))}</option>)}
            </Select>
          </Field>}
          <PaymentFields value={form} onChange={setForm} data={{ invoices, payments, checks, returns, adjustments }} currency={settings.currency} disabled={submission.busy} />
          <div className="flex justify-end gap-2 sm:col-span-2"><Button variant="outline" onClick={() => setOpen(false)}>انصراف</Button><Button disabled={submission.busy || !form.customerId || form.amount <= 0 || (capacity !== undefined && form.amount > capacity.available + 0.0001) || (form.method === 'check' && !form.checkId)} onClick={() => void submit()}>ثبت {form.direction === 'receipt' ? 'دریافت' : 'پرداخت'}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
    <RecordDetailsDialog
      open={!!selectedPayment}
      onOpenChange={(open) => !open && setSelectedPayment(null)}
      title={'سند ' + (selectedPayment?.documentNumber || '')}
      description={selectedPayment?.notes || undefined}
      fields={selectedPayment ? [
        { label: 'نوع', value: selectedPayment.method === 'opening-credit' ? 'تهاتر'
          : selectedPayment.returnCredit ? <RecordAction href={buildViewHref('returns', { recordId: selectedPayment.returnCredit.returnId })}>تخصیص از مرجوعی</RecordAction> : selectedPayment.refundOfReturnId ? 'استرداد مرجوعی' : directionOf(selectedPayment) === 'receipt' ? 'دریافت' : 'پرداخت' },
        { label: 'تاریخ', value: formatPersianDate(selectedPayment.date) },
        { label: 'طرف حساب', value: <RecordAction href={buildViewHref('ledger', { customerId: selectedPayment.customerId })}>{customerName(selectedPayment.customerId)}</RecordAction> },
        ...(selectedPayment.projectId ? [{ label: 'پروژه', value: <RecordAction href={buildViewHref('projects', { projectId: selectedPayment.projectId })}>{projects.find((item) => item.id === selectedPayment.projectId)?.title || 'باز کردن پروژه'}</RecordAction> }] : []),
        { label: 'روش', value: paymentMethods[selectedPayment.method] },
        { label: 'مبلغ', value: money(selectedPayment.amount) + ' ' + settings.currency },
        { label: 'شماره پیگیری / مرجع', value: selectedPayment.reference },
        { label: 'شماره چک', value: detailCheck && <RecordAction href={buildViewHref('checks', { checkId: detailCheck.id })}>{detailCheck.number}</RecordAction> },
        { label: 'تخصیص‌ها', className: 'sm:col-span-2', value: selectedPayment.refundOfReturnId
          ? <RecordAction href={buildViewHref('returns', { recordId: selectedPayment.refundOfReturnId })}>مرجوعی مبنا</RecordAction> : detailHasAllocations
          ? <PaymentAllocationLinks payment={selectedPayment} invoices={invoices} currency={settings.currency} closedCredit={selectedClosedCredit} /> : 'تخصیص‌نیافته' },
      ] : []}
    >
      {selectedPayment && <div className="flex flex-wrap gap-2">
        {detailCanAllocate && <Button type="button" variant="outline" size="sm" onClick={() => replaceUrlQuery((params) => {
          params.delete('recordId');
          params.set('allocateId', selectedPayment.id);
        })}><Split className="size-4" /> ویرایش تخصیص</Button>}
        <Button type="button" variant="danger" size="sm" onClick={() => void removePayment(selectedPayment)}><Trash2 className="size-4" /> {selectedPayment.method === 'opening-credit' ? 'لغو تخصیص' : 'حذف تراکنش'}</Button>
      </div>}
    </RecordDetailsDialog>
    {allocating && <LedgerInvoicePicker key={allocating.id} payment={allocating} currency={settings.currency} onClose={() => setAllocatingId('')} />}
  </div>;
}

