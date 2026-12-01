'use client';

import { useMemo, useState } from 'react';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { invoiceViewHref } from '@/components/app-routes';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input } from '@/components/ui/input';
import { RecordAction } from '@/components/ui/record-row';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { closedCreditByReceipt } from '@/lib/balance-closures';
import { invoicePaymentPosition, openingPaymentCapacity, paymentCapacity } from '@/lib/domain/payment-capacity';
import { notify } from '@/lib/feedback';
import { allocatedPaymentAmount, PAYMENT_EPSILON, paymentAllocations, validPaymentAllocations } from '@/lib/payment-allocations';
import { formatPersianDate, toEnglishDigits } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Payment, PaymentAllocation } from '@/lib/types';
import { cn, expectedPaymentDirection, invoiceTotal, money, normalizeDateKey } from '@/lib/utils';

function allocationAmounts(payment: Payment) {
  return Object.fromEntries(paymentAllocations(payment).map(({ invoiceId, amount }) => [invoiceId, amount]));
}

export function LedgerInvoicePicker({ payment, currency, onClose }: {
  payment: Payment;
  currency: string;
  onClose: () => void;
}) {
  const invoices = useAccountingStore((state) => state.invoices);
  const payments = useAccountingStore((state) => state.payments);
  const checks = useAccountingStore((state) => state.checks);
  const returns = useAccountingStore((state) => state.returns);
  const adjustments = useAccountingStore((state) => state.adjustments);
  const closedCredit = closedCreditByReceipt(adjustments).get(payment.id) ?? 0;
  const allocatable = payment.amount - closedCredit;
  const customer = useAccountingStore((state) => state.customers.find((item) => item.id === payment.customerId));
  const allocatePayment = useAccountingStore((state) => state.allocatePayment);
  const [original] = useState(() => allocationAmounts(payment));
  const [amounts, setAmounts] = useState(original);
  const [originalOpening] = useState(payment.openingAllocation ?? 0);
  const [openingAmount, setOpeningAmount] = useState(originalOpening);
  const [search, setSearch] = useState('');
  const { run, busy, error, setError } = usePersistedAction();
  const action = payment.direction === 'receipt' ? 'دریافت' : 'پرداخت';
  const check = checks.find((item) => item.id === payment.checkId);
  const canAssign = payment.method !== 'check' || (!!check && check.status !== 'bounced');
  const candidates = useMemo(() => invoices
    .filter((invoice) => invoice.customerId === payment.customerId && expectedPaymentDirection(invoice) === payment.direction
      && invoice.status !== 'draft' && invoice.status !== 'void')
    .map((invoice) => ({
      invoice,
      capacity: paymentCapacity(invoice, { payments, checks, returns, adjustments }, payment.id),
      position: invoicePaymentPosition(invoice, { payments, checks, returns, adjustments }),
    }))
    .filter(({ invoice, capacity }) => capacity.available > PAYMENT_EPSILON || original[invoice.id] !== undefined)
    .sort((a, b) => normalizeDateKey(a.invoice.date).localeCompare(normalizeDateKey(b.invoice.date))
      || a.invoice.number.localeCompare(b.invoice.number, 'en', { numeric: true })),
    [invoices, payments, checks, returns, adjustments, payment, original]);
  const query = toEnglishDigits(search).trim().toLowerCase();
  const visible = candidates.filter(({ invoice }) => toEnglishDigits(invoice.number).toLowerCase().includes(query));
  const allocations: PaymentAllocation[] = Object.entries(amounts)
    .filter(([, amount]) => amount > 0)
    .map(([invoiceId, amount]) => ({ invoiceId, amount }));
  const openingCapacity = customer && payment.direction === 'receipt'
    ? openingPaymentCapacity(customer, { payments, checks }, payment.id).available : 0;
  const showOpening = openingCapacity > PAYMENT_EPSILON || originalOpening > 0;
  const openingOver = openingAmount > openingCapacity + PAYMENT_EPSILON;
  const total = allocatedPaymentAmount(allocations) + openingAmount;
  const remaining = Math.max(0, allocatable - total);
  const changed = new Set([...Object.keys(original), ...Object.keys(amounts)]);
  const hasChanges = openingAmount !== originalOpening || [...changed].some((id) => (original[id] || 0) !== (amounts[id] || 0));
  const overTotal = total > allocatable + PAYMENT_EPSILON;
  const invalidShare = allocations.some(({ invoiceId, amount }) =>
    amount > (candidates.find(({ invoice }) => invoice.id === invoiceId)?.capacity.available ?? 0) + PAYMENT_EPSILON);
  const canSave = hasChanges && validPaymentAllocations(allocations, allocatable - openingAmount) && !invalidShare && !openingOver
    && (canAssign || total === 0);
  const formatted = (amount: number) => money(amount, 4) + ' ' + currency;

  const updateAmount = (invoiceId: string, amount: number) => {
    setAmounts((current) => ({ ...current, [invoiceId]: amount }));
    setError('');
  };

  const suggest = () => {
    const openingShare = Math.min(allocatable, openingCapacity);
    setOpeningAmount(openingShare);
    let available = allocatable - openingShare;
    const next: Record<string, number> = {};
    for (const { invoice, capacity } of candidates) {
      if (available <= PAYMENT_EPSILON) break;
      const share = Math.min(available, capacity.available);
      if (share > PAYMENT_EPSILON) next[invoice.id] = share;
      available -= share;
    }
    setAmounts(next);
    setError('');
  };

  const submit = () => {
    if (!canSave || busy) return;
    void run(() => allocatePayment(payment.id, allocations, openingAmount), () => {
      notify('تخصیص سند ' + payment.documentNumber + ' ذخیره شد.', 'success');
      onClose();
    });
  };

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="w-[min(42rem,calc(100vw-2rem))]" showCloseButton={!busy}>
      <AccountingRecoveryNotice />
      <DialogHeader>
        <DialogTitle className="pe-8 text-lg font-black">تخصیص {action}</DialogTitle>
        <DialogDescription className="text-sm text-slate-500">
          سند <bdi>{payment.documentNumber}</bdi> · {formatPersianDate(payment.date)} · {formatted(payment.amount)}
          {closedCredit > 0 && <> · بسته‌شده به‌عنوان بستانکاری {formatted(closedCredit)}</>}
        </DialogDescription>
      </DialogHeader>
      {(candidates.length > 0 || showOpening) && <div className="flex flex-wrap items-center gap-2">
        {candidates.length > 0 && <Input aria-label="جستجوی شماره فاکتور" placeholder="جستجوی شماره فاکتور" className="flex-1 basis-40" value={search} disabled={busy} onChange={(event) => setSearch(event.target.value)} />}
        <Button type="button" variant="outline" disabled={busy || !canAssign} onClick={suggest}>پیشنهاد از قدیمی‌ترین</Button>
        {(total > 0 || originalOpening > 0 || Object.keys(original).length > 0) && <Button type="button" variant="ghost" disabled={busy || total === 0} onClick={() => { setAmounts({}); setOpeningAmount(0); setError(''); }}>پاک‌کردن سهم‌ها</Button>}
      </div>}
      {!canAssign && <p className="text-sm text-slate-600">برای چک برگشتی یا نامعتبر می‌توانید تخصیص‌های قبلی را بردارید.</p>}
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2 overflow-y-auto sm:max-h-[45dvh]">
        <legend className="sr-only">سهم فاکتورهای طرف‌حساب</legend>
        {showOpening && <div className={cn('grid items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm sm:grid-cols-[1fr_11rem]', openingAmount > 0 && 'border-sky-300 bg-sky-50/60')}>
          <div className="flex flex-col gap-1">
            <strong>ماندهٔ اول دوره</strong>
            <button type="button" className="self-start text-xs text-sky-700 underline decoration-dotted underline-offset-4 disabled:text-slate-600 disabled:no-underline"
              disabled={!canAssign || openingCapacity <= PAYMENT_EPSILON || allocatable - total + openingAmount <= PAYMENT_EPSILON}
              onClick={() => { setOpeningAmount(Math.min(openingCapacity, Math.max(0, allocatable - total + openingAmount))); setError(''); }}>
              قابل تخصیص {formatted(openingCapacity)}
            </button>
          </div>
          <Field label="سهم ماندهٔ اول دوره" error={openingOver ? 'بیشتر از ماندهٔ قابل تخصیص' : undefined}>
            <FormattedInput min={0} max={openingCapacity} disabled={!canAssign} value={openingAmount || null} placeholder="۰"
              className={cn(openingAmount > 0 && 'border-sky-500 font-semibold ring-1 ring-sky-200', openingOver && 'border-rose-500 ring-rose-200')}
              onValueChange={(value) => { setOpeningAmount(value); setError(''); }} onClear={() => setOpeningAmount(0)} />
          </Field>
        </div>}
        {visible.map(({ invoice, capacity, position }) => {
          const amount = amounts[invoice.id] || 0;
          const exceedsCapacity = amount > capacity.available + PAYMENT_EPSILON;
          const over = position.excessWithReserved > PAYMENT_EPSILON;
          const settled = position.outstanding <= PAYMENT_EPSILON;
          const partial = !settled && position.paid > PAYMENT_EPSILON;
          const status = over ? 'اضافه‌تخصیص' : settled ? 'تسویه‌شده' : partial ? 'پرداخت ناقص' : 'بدون پرداخت مؤثر';
          const quickAmount = Math.min(capacity.available, Math.max(0, allocatable - total + amount));
          const canFill = canAssign && quickAmount > PAYMENT_EPSILON && Math.abs(quickAmount - amount) > PAYMENT_EPSILON;
          return <div key={invoice.id} className={cn(
            'grid items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm sm:grid-cols-[1fr_11rem]',
            over ? 'border-rose-300 bg-rose-50/60' : settled ? 'border-emerald-300 bg-emerald-50/60' :
              partial ? 'border-amber-300 bg-amber-50/60' : amount > 0 && 'border-sky-300 bg-sky-50/60'
          )}>
            <div className="flex flex-col gap-1">
              <strong><RecordAction href={invoiceViewHref(invoice.id, invoice.kind)}>فاکتور <bdi>{invoice.number}</bdi></RecordAction> · {formatPersianDate(invoice.date)}</strong>
              <span className={cn('text-xs font-semibold', over ? 'text-rose-800' : settled ? 'text-emerald-800' : partial ? 'text-amber-800' : 'text-slate-500')}>
                {status}{over ? ' · ' + formatted(position.excessWithReserved) : ''}
              </span>
              <span className="text-xs text-slate-600">کل {formatted(invoiceTotal(invoice))} · ماندهٔ فعلی {formatted(position.outstanding)}</span>
              <span className="text-xs text-slate-600">
                <button type="button" disabled={!canFill} onClick={() => updateAmount(invoice.id, quickAmount)}
                  aria-label={`وارد کردن ${formatted(quickAmount)} برای فاکتور ${invoice.number}`}
                  title={canFill ? `وارد کردن ${formatted(quickAmount)} در سهم فاکتور` : undefined}
                  className="rounded text-sky-700 underline decoration-dotted underline-offset-4 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600 disabled:text-slate-600 disabled:no-underline">
                  حداکثر سهم این سند {formatted(capacity.available)}
                </button>
              </span>
            </div>
            <Field label={'سهم فاکتور ' + invoice.number} error={exceedsCapacity ? 'بیشتر از ماندهٔ قابل تخصیص' : undefined}>
              <FormattedInput min={0} max={capacity.available} value={amount || null} placeholder="۰" disabled={!canAssign}
                className={cn(amount > 0 && 'border-sky-500 font-semibold tabular-nums ring-1 ring-sky-200',
                  exceedsCapacity && 'border-rose-500 ring-rose-200')}
                onValueChange={(value) => updateAmount(invoice.id, value)}
                onClear={() => updateAmount(invoice.id, 0)} />
            </Field>
          </div>;
        })}
        {!visible.length && (!showOpening || query) && <p className="py-4 text-center text-sm text-slate-500">
          {candidates.length ? 'فاکتوری با این شماره پیدا نشد.' : 'فاکتوری با ماندهٔ قابل تخصیص برای این طرف‌حساب وجود ندارد.'}
        </p>}
      </fieldset>
      <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-slate-50 p-3 text-sm" aria-live="polite">
        <span>تخصیص‌شده <b>{formatted(total)}</b></span>
        {overTotal ? <span className="text-rose-700">بیشتر از مبلغ قابل تخصیص سند</span> : <span>تخصیص‌نیافته <b>{formatted(remaining)}</b></span>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <DialogFooter>
        <Button type="button" disabled={!canSave || busy} onClick={submit}>{busy ? 'در حال ثبت…' : 'ثبت تخصیص'}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
