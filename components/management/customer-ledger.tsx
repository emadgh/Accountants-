'use client';
import { AppNavbarContent } from '@/components/app-navbar';
import { useUrlValue } from '@/hooks/use-url-value';
import { CustomerOptions } from '@/components/ui/customer-options';
import { LedgerEntryDetails } from './movement-details';
import { LedgerInvoicePicker } from './ledger-invoice-picker';
import { BalanceClosureDialog } from './balance-closure-dialog';
import { CreditClosureDialog } from './credit-closure-dialog';
import { RecordAction, RecordRow } from '@/components/ui/record-row';
import { buildViewHref, ledgerSourceHref, withInvoiceReturn } from '@/components/app-routes';
import Link from 'next/link';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useAsyncSubmission } from '@/hooks/use-persisted-action';
import { useShallow } from 'zustand/react/shallow';

import { FilterDate, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { DataTable, EmptyRow } from '@/components/ui/data-table';

import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Textarea, Select } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { MetricCard } from '@/components/ui/metric-card';
import { confirmDialog, notify, promptDialog } from '@/lib/feedback';
import { persistOperation } from '@/lib/operation-result';
import { formatPersianDate, todayIso, toPersianDigits } from '@/lib/standards';
import { flushAccountingPersistence } from '@/lib/storage';
import { paymentAllocations } from '@/lib/payment-allocations';
import { recordsById } from '@/lib/domain/indexes';
import { openingCreditPosition, openingPaymentCapacity } from '@/lib/domain/payment-capacity';
import { useAccountingStore } from '@/lib/store';
import type { CustomerLedgerEntry, InvoiceKind } from '@/lib/types';
import { buildCustomerLedger, cn, money, normalizeDateKey, uid } from '@/lib/utils';
import {
  ArrowDownToLine, ArrowUpFromLine,
  ChevronDown, CircleDollarSign,
  FileText,
  Plus
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { LedgerStatus } from './shared';
import styles from './customer-ledger.module.css';
import tint from '@/components/ui/tinted-table.module.css';

const ledgerTones = {
  opening: undefined,
  sale: tint.blue,
  purchase: tint.indigo,
  receipt: tint.green,
  payment: tint.orange,
  check: tint.amber,
  adjustment: tint.violet,
  'balance-closure': tint.violet,
  'sale-return': tint.cyan,
  'purchase-return': tint.pink,
  void: tint.rose,
} satisfies Record<CustomerLedgerEntry['kind'], string | undefined>;

function ledgerRowKind(entry: CustomerLedgerEntry): CustomerLedgerEntry['kind'] {
  return (entry.kind === 'receipt' || entry.kind === 'payment') && entry.status && entry.status !== 'effective'
    ? 'check' : entry.kind;
}
export function CustomerLedgerView({
  onOpenInvoice,
}: {
  onOpenInvoice?: (invoiceId: string, kind: InvoiceKind) => void;
}) {
  const submission = useAsyncSubmission();
  const { customers, invoices, returns, payments, checks, adjustments, addAdjustment, settings } = useAccountingStore(useShallow((state) => ({ customers: state.customers, invoices: state.invoices, returns: state.returns, payments: state.payments, checks: state.checks, adjustments: state.adjustments, addAdjustment: state.addAdjustment, settings: state.settings })));
  const defaultCustomerId = customers.find((item) => item.status !== 'archived')?.id ?? customers[0]?.id ?? '';
  const [selectedId, setSelectedId] = useUrlValue<string>('customerId', defaultCustomerId);
  const [fromDate, setFromDate] = useUrlValue<string>('from', '');
  const [toDate, setToDate] = useUrlValue<string>('to', '');
  const [filter, setFilter] = useUrlValue<'all' | 'invoice' | 'money' | 'check' | 'adjustment'>('type', 'all', (value) => value === 'invoice' || value === 'money' || value === 'check' || value === 'adjustment' ? value : 'all');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [entryDetail, setEntryDetail] = useState<CustomerLedgerEntry | null>(null);
  const [linkPaymentId, setLinkPaymentId] = useState<string | null>(null);
  const [closureMode, setClosureMode] = useState<'debit' | 'credit' | null>(null);
  const reversalIds = new Set(adjustments.flatMap((item) => {
    const original = (item.closure ?? item.creditClosure)?.reversalOf;
    return original ? [original] : [];
  }));
  const adjustmentsById = recordsById(adjustments);
  const reverseBalanceClosure = useAccountingStore((state) => state.reverseBalanceClosure);
  const paymentsById = recordsById(payments);
  const paymentToLink = linkPaymentId ? paymentsById.get(linkPaymentId) : undefined;
  const [adjustDirection, setAdjustDirection] = useState<'debit' | 'credit'>('debit');
  const [adjustAmount, setAdjustAmount] = useState(0);
  const [adjustDate, setAdjustDate] = useState(todayIso());
  const [adjustNote, setAdjustNote] = useState('');

  const customer = customers.find((item) => item.id === selectedId);
  const ledgerHref = buildViewHref('ledger', { customerId: customer?.id, from: fromDate, to: toDate, type: filter === 'all' ? undefined : filter });
  const opening = customer && (customer.openingBalance ?? 0) > 0 ? openingPaymentCapacity(customer, { payments, checks }) : null;
  const openingCredit = customer && customer.openingBalance < 0 ? openingCreditPosition(customer, payments) : null;
  const ledger = useMemo(
    () => customer ? buildCustomerLedger(customer, invoices, payments, checks, adjustments, returns) : [],
    [customer, invoices, returns, payments, checks, adjustments]
  );
  const fromKey = fromDate.trim() ? normalizeDateKey(fromDate) : '';
  const toKey = toDate.trim() ? normalizeDateKey(toDate) : '';
  const visible = ledger.filter((entry) => {
    if (entry.kind === 'opening' && fromKey) return false;
    const dateKey = entry.kind === 'opening' ? '0000-00-00' : normalizeDateKey(entry.date);
    if (fromKey && dateKey < fromKey) return false;
    if (toKey && dateKey > toKey) return false;
    if (filter === 'all') return true;
    if (filter === 'invoice') return entry.kind === 'sale' || entry.kind === 'purchase' || entry.kind === 'void';
    if (filter === 'money') return entry.kind === 'receipt' || entry.kind === 'payment';
    if (filter === 'check') return entry.kind === 'check' || ((entry.kind === 'receipt' || entry.kind === 'payment') && !!entry.status && entry.status !== 'effective');
    return entry.kind === 'adjustment' || entry.kind === 'balance-closure' || entry.kind === 'opening';
  });
  const currentBalance = ledger.length ? ledger[ledger.length - 1].balance : 0;
  const visibleDebit = visible.reduce((sum, entry) => sum + entry.debit, 0);
  const visibleCredit = visible.reduce((sum, entry) => sum + entry.credit, 0);

  const submitAdjustment = () => submission.run(async () => {
    if (!customer) return;
    const amount = Math.abs(Number(adjustAmount || 0));
    if (amount <= 0 || !adjustNote.trim()) return;
    const effect = adjustDirection === 'debit' ? amount : -amount;
    const approved = await confirmDialog(
      `اصلاحیه ${adjustDirection === 'debit' ? 'بدهکار' : 'بستانکار'} به مبلغ ${money(amount)} ${settings.currency} برای «${customer.name}» ثبت می‌شود. مانده از ${money(Math.abs(currentBalance))} ${currentBalance > 0 ? 'بدهکار' : currentBalance < 0 ? 'بستانکار' : 'تسویه'} به ${money(Math.abs(currentBalance + effect))} ${currentBalance + effect > 0 ? 'بدهکار' : currentBalance + effect < 0 ? 'بستانکار' : 'تسویه'} تغییر می‌کند. ادامه می‌دهید؟`,
      { title: 'تأیید اصلاحیه حساب', confirmLabel: 'ثبت اصلاحیه' }
    );
    if (!approved) return;
    const result = addAdjustment({
      id: uid('adj'),
      customerId: customer.id,
      date: adjustDate,
      amount: adjustDirection === 'debit' ? amount : -amount,
      note: adjustNote,
      createdAt: new Date().toISOString(),
    });
    if (!result.ok) {
      notify(result.message || 'ثبت اصلاحیه انجام نشد.', 'error');
      return;
    }
    try { await flushAccountingPersistence(); } catch (error) { notify(error instanceof Error ? error.message : 'ذخیره انجام نشد؛ فرم حفظ شد.', 'error'); return; }
    setAdjustAmount(0);
    setAdjustNote('');
    setAdjustDate(todayIso());
    setAdjustOpen(false);
  });

  return <div className="space-y-5">
    <AppNavbarContent title="دفتر حساب طرف حساب" subtitle="گردش بدهکار/بستانکار، مانده جاری، اسناد مبنا و اصلاحیه‌های قابل ردیابی" actions={<div className="flex flex-wrap gap-2">
      {customer && Math.abs(currentBalance) > 0.0001 && <Button variant="outline" onClick={() => setClosureMode(currentBalance < 0 ? 'credit' : 'debit')}>{currentBalance < 0 ? 'بستن بستانکاری' : 'بستن مانده'}</Button>}
      {customer && <details key={customer.id} className="relative">
        <summary className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 focus-visible:outline focus-visible:outline-sky-500 [&::-webkit-details-marker]:hidden">
          <Plus className="h-4 w-4" /> ثبت سند <ChevronDown className="h-4 w-4" />
        </summary>
        <div className="absolute end-0 top-full z-20 mt-2 grid w-44 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          {customer.status !== 'archived' && customer.kind !== 'supplier' && <Button asChild size="sm" variant="ghost"><Link href={withInvoiceReturn(buildViewHref('sale-new', { customerId: customer.id }), ledgerHref)}>فاکتور فروش جدید</Link></Button>}
          {customer.status !== 'archived' && customer.kind !== 'customer' && <Button asChild size="sm" variant="ghost"><Link href={withInvoiceReturn(buildViewHref('purchase-new', { customerId: customer.id }), ledgerHref)}>فاکتور خرید جدید</Link></Button>}
          <Button asChild size="sm" variant="ghost"><Link href={buildViewHref('payments', { customerId: customer.id, newPayment: 'receipt' })}>دریافت جدید</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link href={buildViewHref('payments', { customerId: customer.id, newPayment: 'payment' })}>پرداخت جدید</Link></Button>
          <Button type="button" size="sm" variant="ghost" onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            setAdjustOpen(true);
          }}>ثبت اصلاحیه</Button>
        </div>
      </details>}
    </div>} />

    <Card>
      <TableToolbar>
        <Field label="طرف حساب">
          <FilterSelect value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="">انتخاب...</option><CustomerOptions customers={customers} label={(item) => item.code + ' — ' + item.name} />
          </FilterSelect>
        </Field>
        <Field label="از تاریخ"><FilterDate clearable value={fromDate} onChange={setFromDate} placeholder="از تاریخ" /></Field>
        <Field label="تا تاریخ"><FilterDate clearable value={toDate} onChange={setToDate} placeholder="تا تاریخ" /></Field>
        <Field label="نوع گردش"><FilterSelect value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">همه</option><option value="invoice">فاکتورها</option><option value="money">دریافت / پرداخت</option><option value="check">چک‌ها</option><option value="adjustment">اول دوره / اصلاحیه</option></FilterSelect></Field>
      </TableToolbar>
    </Card>

    {customer ? <>
      <div className="grid gap-4 sm:grid-cols-3">
        <MetricCard icon={CircleDollarSign} title="مانده جاری" value={currentBalance === 0 ? '0 ' + settings.currency : money(Math.abs(currentBalance)) + ' ' + settings.currency + ' ' + (currentBalance > 0 ? 'بدهکار' : 'بستانکار')} tone={currentBalance > 0 ? 'danger' : currentBalance < 0 ? 'success' : 'neutral'} />
        <MetricCard icon={ArrowDownToLine} title="جمع بدهکار بازه" value={money(visibleDebit) + ' ' + settings.currency} />
        <MetricCard icon={ArrowUpFromLine} title="جمع بستانکار بازه" value={money(visibleCredit) + ' ' + settings.currency} />
      </div>

      <Card>
        <CardHeader>
          <div><CardTitle>{customer.name}</CardTitle><div className="mt-1 text-xs text-slate-500">کد شخص {customer.code} · {visible.length} گردش در فیلتر فعلی</div></div>
          <Badge className={currentBalance > 0 ? 'bg-rose-50 text-rose-700' : currentBalance < 0 ? 'bg-emerald-50 text-emerald-700' : ''}>{currentBalance > 0 ? 'بدهکار' : currentBalance < 0 ? 'بستانکار' : 'تسویه'}</Badge>
        </CardHeader>
        <DataTable className={styles.table}>
          <colgroup>
            <col className={styles.dateColumn} />
            <col className={styles.descriptionColumn} />
            <col />
            <col span={2} className={styles.amountColumn} />
            <col className={styles.balanceColumn} />
            <col className={styles.documentColumn} />
          </colgroup>
          <thead><tr><th>تاریخ</th><th>شرح</th><th>مرجع</th><th>بدهکار</th><th>بستانکار</th><th>مانده</th><th>وضعیت / سند</th></tr></thead>
          <tbody>
            {visible.map((entry) => {
              const href = ledgerSourceHref(entry);
              const open = () => setEntryDetail(entry);
              const { paymentId } = entry;
              const payment = paymentId ? paymentsById.get(paymentId) : undefined;
              const allocationCount = payment ? paymentAllocations(payment).length : 0;
              const hasOpeningAllocation = !!payment?.openingAllocation;
              const canAllocate = payment && payment.method !== 'opening-credit' && !payment.refundOfReturnId && (entry.effective || entry.status === 'pending' || allocationCount > 0 || hasOpeningAllocation);
              const allocationAction = payment?.direction === 'receipt' ? 'تخصیص دریافت' : 'تخصیص پرداخت';
              const allocationSummary = [allocationCount ? `${toPersianDigits(allocationCount)} فاکتور` : '', hasOpeningAllocation ? 'اول دوره' : ''].filter(Boolean).join(' و ');
              const reference = entry.reference || (href ? 'نمایش سند' : 'جزئیات');
              const closureId = entry.adjustmentId;
              const adjustment = closureId ? adjustmentsById.get(closureId) : undefined;
              const closure = adjustment?.closure ?? adjustment?.creditClosure;
              const canReverse = closureId && closure && !closure.reversalOf && !reversalIds.has(closureId);
              return <RecordRow key={entry.id} href={href} onOpen={open} className={cn(tint.row, ledgerTones[ledgerRowKind(entry)])} data-ledger-kind={ledgerRowKind(entry)}>
              <td className="whitespace-nowrap">{entry.date === 'ابتدای دوره' ? entry.date : formatPersianDate(entry.date)}</td>
              <td>
                <div className={cn(tint.marker, styles.kindLabel)}>{entry.title}</div>
                {entry.note && <div className="mt-1 max-w-[360px] text-[11px] leading-5 text-slate-500">{entry.note}</div>}
                {entry.kind === 'opening' && opening && <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  ماندهٔ پرداخت‌نشده {money(opening.outstanding, 4)} {settings.currency}
                </div>}
                {entry.kind === 'opening' && openingCredit && <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  بستانکاری قابل تخصیص {money(openingCredit.available, 4)} {settings.currency}
                </div>}
                {payment?.method === 'opening-credit' && <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  مبلغ تخصیص {money(payment.amount, 4)} {settings.currency}
                </div>}
                {!entry.effective && entry.nominalAmount ? <div className="mt-1 text-[10px] text-amber-600">مبلغ اسمی {money(entry.nominalAmount)}؛ بدون اثر در مانده</div> : null}
              </td>
              <td><div className="truncate" title={reference}><RecordAction href={href} onOpen={open}>{reference}</RecordAction></div></td>
              <td className={entry.debit ? cn(tint.amount, styles.debit) : styles.emptyAmount}>{entry.debit ? money(entry.debit) : '—'}</td>
              <td className={entry.credit ? cn(tint.amount, styles.credit) : styles.emptyAmount}>{entry.credit ? money(entry.credit) : '—'}</td>
              <td className={cn(tint.amount, styles.balance)}>{money(Math.abs(entry.balance))}{entry.balance > 0 ? ' بدهکار' : entry.balance < 0 ? ' بستانکار' : ''}</td>
              <td><div className="flex items-center gap-1.5 whitespace-nowrap">
                <LedgerStatus status={entry.status} effective={entry.effective} kind={entry.kind} creditClosure={!!adjustment?.creditClosure} />
                {!payment && !closureId && entry.invoiceId && entry.invoiceKind && onOpenInvoice && <Button variant="ghost" size="sm" onClick={() => onOpenInvoice(entry.invoiceId!, entry.invoiceKind!)}><FileText className="h-3.5 w-3.5" /> سند مبنا</Button>}
                {canReverse && <Button type="button" variant="outline" size="sm" disabled={submission.busy} onClick={() => void submission.run(async () => {
                  const reason = await promptDialog(adjustment?.creditClosure ? 'با ثبت برگشت، مبلغ دوباره به‌عنوان اعتبار تخصیص‌نیافتهٔ طرف‌حساب در دسترس قرار می‌گیرد. دلیل را وارد کنید.' : 'با ثبت برگشت، این مبلغ دوباره به ماندهٔ فاکتور اضافه می‌شود. دلیل را وارد کنید.', { title: adjustment?.creditClosure ? 'برگشت سند بستن بستانکاری' : 'برگشت سند بستن مانده', confirmLabel: 'ثبت برگشت' });
                  if (!reason?.trim()) return;
                  const result = await persistOperation(() => reverseBalanceClosure(closureId, reason));
                  notify(result.ok ? 'سند برگشت ثبت شد.' : result.message || 'ثبت برگشت انجام نشد.', result.ok ? 'success' : 'error');
                })}>ثبت برگشت</Button>}
                {canAllocate && <Button type="button" variant="outline" size="sm" title={allocationSummary || undefined} aria-label={allocationSummary ? `${allocationAction}، ${allocationSummary}` : allocationAction}
                  onClick={() => setLinkPaymentId(payment.id)}>{allocationCount ? `تخصیص · ${toPersianDigits(allocationCount)} فاکتور` : hasOpeningAllocation ? 'تخصیص · اول دوره' : allocationAction}</Button>}
                {entry.invoiceId && entry.invoiceKind && (entry.kind === 'sale' || entry.kind === 'purchase' || entry.kind === 'void') && <InvoicePaymentHistoryButton invoiceId={entry.invoiceId} />}
              </div></td>
            </RecordRow>;
            })}
            {!visible.length && <EmptyRow cols={7} text="گردشی مطابق فیلتر فعلی وجود ندارد." />}
          </tbody>
        </DataTable>
      </Card>
    </> : <Card><CardContent className="py-16 text-center text-slate-400">برای مشاهده دفتر حساب، یک طرف حساب انتخاب کنید.</CardContent></Card>}

    <LedgerEntryDetails entry={entryDetail} currency={settings.currency} onClose={() => setEntryDetail(null)} />
    {closureMode === 'debit' && customer && <BalanceClosureDialog key={customer.id} customerId={customer.id} balance={currentBalance} currency={settings.currency} onClose={() => setClosureMode(null)} />}
    {closureMode === 'credit' && customer && <CreditClosureDialog key={customer.id} customerId={customer.id} balance={currentBalance} currency={settings.currency} onClose={() => setClosureMode(null)} />}
    {paymentToLink && <LedgerInvoicePicker key={paymentToLink.id} payment={paymentToLink} currency={settings.currency} onClose={() => setLinkPaymentId(null)} />}
    <Dialog open={adjustOpen} onOpenChange={setAdjustOpen}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader><DialogTitle className="text-lg font-black">ثبت اصلاحیه حساب</DialogTitle><DialogDescription className="text-sm text-slate-500">اصلاحیه به‌عنوان یک گردش مستقل ذخیره می‌شود و مانده اول دوره یا اسناد قبلی را بازنویسی نمی‌کند.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="نوع اصلاحیه"><Select value={adjustDirection} onChange={(e) => setAdjustDirection(e.target.value as 'debit' | 'credit')}><option value="debit">بدهکار</option><option value="credit">بستانکار</option></Select></Field>
          <Field label={'مبلغ (' + settings.currency + ')'}><FormattedInput min={0} value={adjustAmount} onValueChange={setAdjustAmount} /></Field>
          <Field label="تاریخ"><JalaliDatePicker value={adjustDate} onChange={setAdjustDate} /></Field>
          <Field label="طرف حساب"><Input value={customer?.name || ''} readOnly className="bg-slate-100" /></Field>
          <Field label="دلیل اصلاحیه *" className="sm:col-span-2"><Textarea value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} placeholder="مثلاً اصلاح مانده انتقالی طبق سند..." /></Field>
          <div className="flex justify-end gap-2 sm:col-span-2"><Button variant="outline" onClick={() => setAdjustOpen(false)}>انصراف</Button><Button disabled={submission.busy || !customer || adjustAmount <= 0 || !adjustNote.trim()} onClick={submitAdjustment}>ثبت اصلاحیه</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

