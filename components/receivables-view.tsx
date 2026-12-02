'use client';

import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CircleDollarSign } from 'lucide-react';
import { AppNavbarContent } from '@/components/app-navbar';
import { buildViewHref, invoiceViewHref, installmentHref, withInvoiceReturn } from '@/components/app-routes';
import { InvoicePaymentDialog } from '@/components/invoice-payment-dialog';
import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { FilterChoices, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { CustomerOptions } from '@/components/ui/customer-options';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import tint from '@/components/ui/tinted-table.module.css';
import { replaceUrlQuery, useUrlValue } from '@/hooks/use-url-value';
import { paymentCapacity, unappliedReceiptAmount, unappliedReceipts } from '@/lib/domain/payment-capacity';
import { recordsById } from '@/lib/domain/indexes';
import { getOpenReceivableItems, receivableAgingByCustomer } from '@/lib/receivables';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { cn, money, normalizeDateKey } from '@/lib/utils';
import { PAYMENT_EPSILON } from '@/lib/payment-allocations';
import { closedCreditByReceipt } from '@/lib/balance-closures';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import type { Invoice } from '@/lib/types';

const filters = [
  { value: 'all', label: 'همه مطالبات' },
  { value: 'overdue', label: 'سررسید گذشته' },
  { value: 'upcoming', label: 'تا ۷ روز آینده' },
  { value: 'undated', label: 'بدون سررسید' },
  { value: 'aging', label: 'خلاصهٔ سنی' },
  { value: 'follow-up', label: 'موعد پیگیری' },
  { value: 'unallocated', label: 'دریافت تخصیص‌نیافته' },
] as const;
type Filter = typeof filters[number]['value'];

const dueStyles = {
  overdue: { label: 'سررسید گذشته', row: tint.rose, badge: 'bg-rose-100 text-rose-800' },
  upcoming: { label: 'نزدیک سررسید', row: tint.amber, badge: 'bg-amber-100 text-amber-800' },
  scheduled: { label: 'دارای سررسید', row: tint.blue, badge: 'bg-sky-100 text-sky-800' },
  undated: { label: 'بدون سررسید', row: tint.violet, badge: 'bg-violet-100 text-violet-800' },
};

function customerReceivablesHref(customerId: string, filter: 'all' | 'unallocated') {
  const query = new URLSearchParams({ customerId });
  if (filter !== 'all') query.set('filter', filter);
  return buildViewHref('receivables') + '?' + query;
}

export function ReceivablesView() {
  const router = useRouter();
  const search = useSearchParams();
  const [requestedFilter, setFilter] = useUrlValue<Filter>('filter', 'all', (value) => filters.find((option) => option.value === value)?.value ?? 'all');
  const [customerId, setCustomerId] = useUrlValue<string>('customerId', '');
  const [kind] = useUrlValue<'sale' | 'purchase'>('kind', 'sale', (value) => value === 'purchase' ? 'purchase' : 'sale');
  const purchase = kind === 'purchase';
  const filter = purchase && (requestedFilter === 'unallocated' || requestedFilter === 'follow-up') ? 'all' : requestedFilter;
  const changeKind = (value: typeof kind) => replaceUrlQuery((params) => {
    if (value === 'purchase') params.set('kind', value);
    else params.delete('kind');
    if (params.get('filter') === 'unallocated') params.delete('filter');
    params.delete('customerId');
  });
  const [dueInvoiceId, setDueInvoiceId] = useState<string | null>(null);
  const [followUpInvoiceId, setFollowUpInvoiceId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ invoiceId: string; amount: number } | null>(null);
  const { invoices, payments, checks, returns, adjustments, customers, currency } = useAccountingStore(useShallow((state) => ({
    invoices: state.invoices, payments: state.payments, checks: state.checks, returns: state.returns, adjustments: state.adjustments, customers: state.customers, currency: state.settings.currency,
  })));
  const today = todayIso();
  const through = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const customersById = recordsById(customers);
  const allRows = useMemo(() => {
    const invoicesById = recordsById(invoices);
    const capacities = new Map<string, ReturnType<typeof paymentCapacity>>();
    const capacityFor = (invoice: typeof invoices[number]) => {
      const cached = capacities.get(invoice.id);
      if (cached) return cached;
      const capacity = paymentCapacity(invoice, { payments, checks, returns, adjustments });
      capacities.set(invoice.id, capacity);
      return capacity;
    };
    return getOpenReceivableItems(invoices, payments, checks, returns, adjustments, kind).flatMap((row) => {
      const invoice = invoicesById.get(row.invoiceId);
      return invoice ? [{ ...row, customerId: invoice.customerId, dueKey: normalizeDateKey(row.dueDate), capacity: capacityFor(invoice), followUp: invoice.collectionFollowUp }] : [];
    });
  }, [invoices, payments, checks, returns, adjustments, kind]);
  const customerRows = allRows.filter((row) => !customerId || row.customerId === customerId);
  const rows = customerRows.filter((row) => {
    if (filter === 'follow-up') return !!row.followUp?.nextDate && row.followUp.nextDate <= today;
    if (filter === 'undated') return !row.dueKey;
    if (filter === 'overdue') return !!row.dueKey && row.dueKey < today;
    if (filter === 'upcoming') return row.dueKey >= today && row.dueKey <= through;
    return true;
  });
  const agingRows = filter === 'aging' ? receivableAgingByCustomer(customerRows, today) : [];
  const creditByCustomer = unappliedReceipts(payments, checks, adjustments);
  const closed = closedCreditByReceipt(adjustments);
  const unallocated = payments.filter((payment) => payment.direction === 'receipt' && (!customerId || payment.customerId === customerId)).map((payment) => ({
    id: payment.id, number: payment.documentNumber, date: payment.date, customerId: payment.customerId,
    customerName: customersById.get(payment.customerId)?.name || '—',
    available: unappliedReceiptAmount(payment, checks, closed.get(payment.id) ?? 0),
  })).filter((row) => row.available > PAYMENT_EPSILON);
  const ledgerHref = (id: string) => id ? buildViewHref('ledger', { customerId: id }) : undefined;
  const agingColumns: RecordColumn<typeof agingRows[number]>[] = [
    { id: 'customer', title: 'طرف حساب', sortValue: ({ customerId }) => customersById.get(customerId)?.name ?? '', cell: ({ customerId }) => {
      const details = new URLSearchParams({ customerId });
      if (purchase) details.set('kind', 'purchase');
      return <RecordAction href={buildViewHref('receivables') + '?' + details}>{customersById.get(customerId)?.name || 'طرف حساب'}</RecordAction>;
    } },
    ...([
      ['due', 'سررسید نرسیده یا امروز'], ['overdue30', '۱ تا ۳۰ روز گذشته'], ['overdue60', '۳۱ تا ۶۰ روز گذشته'],
      ['overdueOlder', 'بیش از ۶۰ روز گذشته'], ['undated', 'بدون سررسید'],
    ] as const).map(([id, title]) => ({
      id, title, sortValue: (row: typeof agingRows[number]) => row[id],
      cell: (row: typeof agingRows[number]) => <span className="whitespace-nowrap">{money(row[id], 4)} {currency}</span>,
    })),
  ];
  const allocationHref = (row: typeof unallocated[number]) => buildViewHref('payments', { allocateId: row.id });
  const unallocatedColumns: RecordColumn<typeof unallocated[number]>[] = [
    { id: 'number', title: 'شماره دریافت', sortValue: (row) => row.number, cell: (row) => <span className={tint.marker}><RecordAction href={buildViewHref('payments', { recordId: row.id })}>{row.number}</RecordAction></span> },
    { id: 'customer', title: 'طرف حساب', sortValue: (row) => row.customerName, cell: (row) => <RecordAction href={ledgerHref(row.customerId)}>{row.customerName}</RecordAction> },
    { id: 'date', title: 'تاریخ سند', sortValue: (row) => normalizeDateKey(row.date), cell: (row) => formatPersianDate(row.date) },
    { id: 'available', title: 'مبلغ تخصیص‌نیافته', sortValue: (row) => row.available, className: 'whitespace-nowrap', cell: (row) => <span className={cn(tint.amount, 'text-emerald-800')}>{money(row.available, 4)} {currency}</span> },
  ];
  type Row = typeof rows[number];
  const sourceHref = buildViewHref('receivables') + (search.size ? '?' + search.toString() : '');
  const invoiceHref = (row: Row) => withInvoiceReturn(invoiceViewHref(row.invoiceId, kind), sourceHref);
  const isInstallment = (row: Row) => !!(row.installmentNumber || row.downPayment);
  const dueHref = (row: Row) => withInvoiceReturn(installmentHref(row.invoiceId, isInstallment(row) ? row.installmentId : undefined) + '&from=receivables', sourceHref);
  const statusOf = (row: Row) => !row.dueKey ? 'undated' : row.dueKey < today ? 'overdue' : row.dueKey <= through ? 'upcoming' : 'scheduled';
  const customerName = (row: Row) => customersById.get(row.customerId)?.name || row.customerName || '—';
  const columns: RecordColumn<Row>[] = [
    { id: 'invoice', title: 'فاکتور', sortValue: (row) => row.invoiceNumber, cell: (row) => <span className={tint.marker}><RecordAction href={invoiceHref(row)}>{row.invoiceNumber}</RecordAction></span> },
    { id: 'customer', title: 'طرف حساب', sortValue: customerName, cell: (row) => <div className="space-y-1">
      <RecordAction href={ledgerHref(row.customerId)}>{customerName(row)}</RecordAction>
      {!purchase && (creditByCustomer.get(row.customerId) ?? 0) > PAYMENT_EPSILON && <div className="text-xs"><RecordAction href={customerReceivablesHref(row.customerId, 'unallocated')}>دریافت تخصیص‌نیافته</RecordAction></div>}
    </div> },
    { id: 'due', title: 'سررسید', sortValue: (row) => row.dueKey || null, className: 'whitespace-nowrap', cell: (row) => {
      const label = row.dueDate ? formatPersianDate(row.dueDate) : 'تعیین سررسید';
      return purchase ? <RecordAction href={isInstallment(row) ? invoiceHref(row) : undefined}
        onOpen={!isInstallment(row) ? () => setDueInvoiceId(row.invoiceId) : undefined}>{label}</RecordAction> : <RecordAction href={dueHref(row)}>{label}</RecordAction>;
    } },
    { id: 'kind', title: 'نوع', cell: (row) => row.downPayment ? 'پیش‌پرداخت' : row.installmentNumber ? `قسط ${row.installmentNumber}` : 'ماندهٔ فاکتور' },
    { id: 'status', title: 'وضعیت', cell: (row) => {
      const status = dueStyles[statusOf(row)];
      return <Badge className={cn('whitespace-nowrap', status.badge)}>{status.label}</Badge>;
    } },
    { id: 'amount', title: purchase ? 'ماندهٔ پرداخت' : 'ماندهٔ دریافت', sortValue: (row) => row.amount, className: 'whitespace-nowrap', cell: (row) => <span className={cn(tint.amount, statusOf(row) === 'overdue' && 'text-rose-700')}>{money(row.amount, 4)} {currency}</span> },
  ];
  if (!purchase) columns.push({
    id: 'follow-up', title: 'پیگیری', sortValue: (row) => row.followUp?.nextDate || null,
    cell: (row) => <div className="min-w-24">
      <RecordAction onOpen={() => setFollowUpInvoiceId(row.invoiceId)}>
        {row.followUp?.nextDate ? formatPersianDate(row.followUp.nextDate) : row.followUp?.note ? 'ویرایش یادداشت' : 'ثبت پیگیری'}
      </RecordAction>
      {row.followUp?.note && <p className="line-clamp-2 max-w-48 break-words text-xs">{row.followUp.note}</p>}
    </div>,
  });
  const dueInvoice = invoices.find((invoice) => invoice.id === dueInvoiceId);
  const followUpInvoice = invoices.find((invoice) => invoice.id === followUpInvoiceId);

  return <div className="grid gap-4">
    <AppNavbarContent title={purchase ? 'پرداختنی‌های خرید' : 'مطالبات فروش'} subtitle={purchase ? 'ماندهٔ پرداخت تأمین‌کنندگان به تفکیک سررسید' : 'ماندهٔ دریافت فاکتورها و اقساط به تفکیک سررسید'} />
    <Card>
      <TableToolbar choices={<>
        <FilterChoices label="نوع سررسید" value={kind} onChange={changeKind} options={[{ value: 'sale', label: 'مطالبات فروش' }, { value: 'purchase', label: 'پرداختنی‌های خرید' }]} />
        <FilterChoices label="فیلتر سررسید" value={filter} options={purchase ? filters.filter((option) => option.value !== 'unallocated' && option.value !== 'follow-up').map((option) =>
          option.value === 'all' ? { ...option, label: 'همه پرداختنی‌ها' } : option) : filters} onChange={setFilter} />
      </>}>
        <FilterSelect aria-label="فیلتر طرف حساب" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
          <option value="">همهٔ طرف‌حساب‌ها</option>
          <CustomerOptions customers={customers} label={(customer) => customer.name + ' · ' + customer.code} />
        </FilterSelect>
      </TableToolbar>
      {!purchase && filter === 'unallocated'
        ? <RecordTable tableId="unallocated-receipts" key="unallocated" resetKey={customerId} rows={unallocated} columns={unallocatedColumns} rowId={(row) => row.id} rowClassName={() => cn(tint.row, tint.green)}
          onOpenRow={(row) => router.push(buildViewHref('payments', { recordId: row.id }))} emptyText="دریافت تخصیص‌نیافته‌ای وجود ندارد."
          actions={(row) => <>
            <Button asChild size="sm" variant="outline"><Link href={allocationHref(row)} prefetch={false}>تخصیص دریافت</Link></Button>
            <RecordAction href={customerReceivablesHref(row.customerId, 'all')}>مطالبات طرف‌حساب</RecordAction>
          </>} />
        : filter === 'aging' ? <RecordTable tableId={purchase ? 'payables-aging' : 'receivables-aging'} resetKey={customerId}
          rows={agingRows} columns={agingColumns} rowId={(row) => row.customerId} emptyText="مانده‌ای برای نمایش وجود ندارد." />
        : <RecordTable tableId={purchase ? 'purchase-payables' : 'sale-receivables'} key="invoices" resetKey={JSON.stringify([kind, filter, customerId])} rows={rows} columns={columns} rowId={(row) => row.id}
          rowClassName={(row) => cn(tint.row, dueStyles[statusOf(row)].row)}
          onOpenRow={(row) => router.push(!purchase && isInstallment(row) ? dueHref(row) : invoiceHref(row))} emptyText={purchase ? 'بدهی خریدی با این فیلتر پیدا نشد.' : 'مطالبه‌ای با این فیلتر وجود ندارد.'}
          actions={(row) => <>
            <InvoicePaymentHistoryButton invoiceId={row.invoiceId} />
            {row.capacity.available > PAYMENT_EPSILON
              ? <Button size="sm" variant="outline" onClick={() => setReceipt({ invoiceId: row.invoiceId, amount: row.amount })}><CircleDollarSign className="h-4 w-4" /> {purchase ? 'پرداخت' : 'دریافت'}</Button>
              : row.capacity.reserved > PAYMENT_EPSILON && <span className="whitespace-nowrap text-xs text-amber-800">رزرو چک</span>}
          </>} />}
    </Card>
    {receipt && <InvoicePaymentDialog invoiceId={receipt.invoiceId} suggestedAmount={receipt.amount} open onOpenChange={(open) => { if (!open) setReceipt(null); }} />}
    {purchase && dueInvoice && <PurchaseDueDateDialog key={dueInvoice.id} invoice={dueInvoice} onClose={() => setDueInvoiceId(null)} />}
    {!purchase && followUpInvoice && <CollectionFollowUpDialog key={followUpInvoice.id} invoice={followUpInvoice} onClose={() => setFollowUpInvoiceId(null)} />}
  </div>;
}

function CollectionFollowUpDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const save = useAccountingStore((state) => state.setCollectionFollowUp);
  const [note, setNote] = useState(invoice.collectionFollowUp?.note ?? '');
  const [date, setDate] = useState(invoice.collectionFollowUp?.nextDate ?? '');
  const { run, busy, error } = usePersistedAction();
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>پیگیری مطالبه</DialogTitle>
        <DialogDescription>فاکتور {invoice.number} · {invoice.customerName}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field label="نتیجهٔ آخرین تماس"><Textarea maxLength={500} disabled={busy} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        <Field label="تاریخ پیگیری بعدی"><JalaliDatePicker clearable disabled={busy} value={date} onChange={setDate} /></Field>
      </FieldGroup>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <DialogFooter>
        <Button type="button" disabled={busy} onClick={() => void run(() => save(invoice.id, { note, nextDate: date || undefined }), onClose)}>ذخیره پیگیری</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function PurchaseDueDateDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const setDueDate = useAccountingStore((state) => state.setPurchaseDueDate);
  const [date, setDate] = useState(invoice.dueDate || '');
  const { run, busy, error } = usePersistedAction();
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>سررسید فاکتور خرید</DialogTitle>
        <DialogDescription>فاکتور {invoice.number} · {invoice.customerName}</DialogDescription>
      </DialogHeader>
      <JalaliDatePicker clearable disabled={busy} value={date} onChange={setDate} minDate={normalizeDateKey(invoice.date)} placeholder="سررسید پرداخت" />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <DialogFooter>
        <Button type="button" disabled={busy || date === (invoice.dueDate || '')} onClick={() => void run(() => setDueDate(invoice.id, date), onClose)}>ذخیره سررسید</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
