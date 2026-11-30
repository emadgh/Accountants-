'use client';

import { useState } from 'react';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Textarea } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { balanceClosureLabels } from '@/lib/balance-closures';
import { paymentCapacity } from '@/lib/domain/payment-capacity';
import { notify } from '@/lib/feedback';
import { allocatedPaymentAmount, paymentAllocations, PAYMENT_EPSILON } from '@/lib/payment-allocations';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { BalanceClosureKind } from '@/lib/types';
import { effectivePaymentAmount, money, normalizeDateKey } from '@/lib/utils';

export function BalanceClosureDialog({ customerId, balance, currency, onClose }: {
  customerId: string; balance: number; currency: string; onClose: () => void;
}) {
  const invoices = useAccountingStore((state) => state.invoices);
  const payments = useAccountingStore((state) => state.payments);
  const checks = useAccountingStore((state) => state.checks);
  const returns = useAccountingStore((state) => state.returns);
  const adjustments = useAccountingStore((state) => state.adjustments);
  const closeInvoiceBalances = useAccountingStore((state) => state.closeInvoiceBalances);
  const { run, busy, error } = usePersistedAction();
  const [kind, setKind] = useState<BalanceClosureKind>('small-difference');
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const rows = invoices.filter((invoice) => invoice.customerId === customerId && invoice.kind === 'sale'
    && invoice.status !== 'draft' && invoice.status !== 'void')
    .map((invoice) => ({ invoice, ...paymentCapacity(invoice, { payments, checks, returns, adjustments }) }))
    .filter((row) => row.outstanding > PAYMENT_EPSILON || (amounts[row.invoice.id] || 0) > 0);
  const allocations = Object.entries(amounts).filter(([, amount]) => amount > PAYMENT_EPSILON)
    .map(([invoiceId, amount]) => ({ invoiceId, amount }));
  const total = allocatedPaymentAmount(allocations);
  const unapplied = payments.filter((item) => item.customerId === customerId && item.direction === 'receipt')
    .reduce((sum, item) => sum + Math.max(0, effectivePaymentAmount(item, checks) - allocatedPaymentAmount(paymentAllocations(item))), 0);
  const invalid = !date || !note.trim() || total <= PAYMENT_EPSILON || total > balance + PAYMENT_EPSILON
    || allocations.some(({ invoiceId, amount }) => {
      const row = rows.find(({ invoice }) => invoice.id === invoiceId);
      return !row || amount > row.available + PAYMENT_EPSILON || date < normalizeDateKey(row.invoice.date);
    });
  const formatted = (amount: number) => money(amount, 4) + ' ' + currency;
  const setAmount = (id: string, amount: number) => setAmounts((previous) => ({ ...previous, [id]: amount }));

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="w-[min(43rem,calc(100vw-2rem))]" showCloseButton={!busy}>
      <AccountingRecoveryNotice />
      <DialogHeader>
        <DialogTitle className="pe-8 text-lg font-bold">بستن ماندهٔ فاکتورها</DialogTitle>
        <DialogDescription>ماندهٔ بدهی طرف‌حساب {formatted(balance)}. مبلغ هر فاکتور با سند جداگانه از مطالبات کم می‌شود.</DialogDescription>
      </DialogHeader>
      {unapplied > PAYMENT_EPSILON && <p className="text-sm text-amber-800">{formatted(unapplied)} دریافت تخصیص‌نیافته وجود دارد. سهم فاکتورها را پیش از بستن مانده بررسی کن.</p>}
      <FieldGroup className="sm:grid-cols-2">
        <Field label="نوع بستن مانده"><select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={kind} disabled={busy} onChange={(event) => setKind(event.target.value as BalanceClosureKind)}>
          {Object.entries(balanceClosureLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></Field>
        <Field label="تاریخ سند"><JalaliDatePicker value={date} onChange={setDate} required disabled={busy} /></Field>
      </FieldGroup>
      <div className="grid max-h-[35dvh] gap-2 overflow-y-auto">
        {rows.map(({ invoice, outstanding, available }) => {
          const amount = amounts[invoice.id] || 0;
          const quickAmount = Math.min(available, Math.max(0, balance - total + amount));
          return <div key={invoice.id} className="grid items-center gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_11rem]">
            <div className="flex flex-col gap-1 text-sm">
              <strong>فاکتور <bdi>{invoice.number}</bdi> · {formatPersianDate(invoice.date)}</strong>
              <button type="button" className="self-start text-xs text-sky-700 underline decoration-dotted underline-offset-4 disabled:text-slate-500 disabled:no-underline" disabled={busy || quickAmount <= PAYMENT_EPSILON || date < normalizeDateKey(invoice.date)} onClick={() => setAmount(invoice.id, quickAmount)}>ماندهٔ قابل بستن {formatted(available)}</button>
              {outstanding - available > PAYMENT_EPSILON && <span className="text-xs text-amber-800">رزرو چک {formatted(outstanding - available)}</span>}
            </div>
            <Field label={'مبلغ بستن فاکتور ' + invoice.number} error={amount > available + PAYMENT_EPSILON ? 'بیشتر از ماندهٔ آزاد' : amount > 0 && date < normalizeDateKey(invoice.date) ? 'تاریخ سند قبل از فاکتور است.' : undefined}>
              <FormattedInput value={amount || null} min={0} max={available} placeholder="۰" disabled={busy || available <= PAYMENT_EPSILON}
                onValueChange={(value) => setAmount(invoice.id, value)} onClear={() => setAmount(invoice.id, 0)} />
            </Field>
          </div>;
        })}
        {!rows.length && <p className="text-sm text-slate-500">فاکتور فروش دارای مانده پیدا نشد.</p>}
      </div>
      <Field label="دلیل ثبت"><Textarea value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} /></Field>
      <p className="text-sm" aria-live="polite">جمع بستن مانده <strong>{formatted(total)}</strong>{total > balance + PAYMENT_EPSILON && ' · بیشتر از بدهی طرف‌حساب'}</p>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <DialogFooter>
        <Button disabled={invalid || busy} onClick={() => void run(() => closeInvoiceBalances({ customerId, date, kind, note, allocations }), () => { notify('سند بستن مانده ثبت شد.', 'success'); onClose(); })}>{busy ? 'در حال ثبت…' : 'ثبت بستن مانده'}</Button>
        <Button variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
