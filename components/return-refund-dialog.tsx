'use client';

import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { SettlementAccountSelect } from '@/components/forms/settlement-account-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { returnRefundCapacity } from '@/lib/domain/return-refunds';
import { paymentCapacity } from '@/lib/domain/payment-capacity';
import { notify } from '@/lib/feedback';
import { PAYMENT_EPSILON } from '@/lib/payment-allocations';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { ReturnDocument } from '@/lib/types';
import { money, normalizeDateKey } from '@/lib/utils';

export function ReturnRefundDialog({ document, onClose, credit = false }: { document: ReturnDocument; onClose: () => void; credit?: boolean }) {
  const { invoices, returns, payments, checks, adjustments, refundReturn, applyReturnCredit, currency } = useAccountingStore(useShallow((state) => ({
    invoices: state.invoices, returns: state.returns, payments: state.payments, checks: state.checks,
    adjustments: state.adjustments, refundReturn: state.refundReturn, applyReturnCredit: state.applyReturnCredit, currency: state.settings.currency,
  })));
  const { available } = returnRefundCapacity(document, { invoices, returns, payments, checks });
  const [amount, setAmount] = useState(available);
  const [date, setDate] = useState(todayIso);
  const [method, setMethod] = useState<'cash' | 'card'>('card');
  const [accountId, setAccountId] = useState<string>();
  const [reference, setReference] = useState('');
  const [targetId, setTargetId] = useState('');
  const { run, busy, error } = usePersistedAction();
  const today = todayIso();
  const targets = credit ? invoices.filter((invoice) => invoice.id !== document.originalInvoiceId && invoice.customerId === document.customerId
    && invoice.kind === (document.kind === 'sale-return' ? 'sale' : 'purchase') && invoice.status !== 'draft' && invoice.status !== 'void'
    && normalizeDateKey(invoice.date) <= today)
    .map((invoice) => ({ invoice, available: paymentCapacity(invoice, { returns, payments, checks, adjustments }).available }))
    .filter((row) => row.available > PAYMENT_EPSILON) : [];
  const maximum = credit ? Math.min(available, targets.find((row) => row.invoice.id === targetId)?.available ?? 0) : available;
  const invalid = amount <= PAYMENT_EPSILON || amount > maximum + PAYMENT_EPSILON;
  return <Dialog open onOpenChange={(value) => { if (!value && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <AccountingRecoveryNotice />
      <DialogHeader>
        <DialogTitle>{credit ? 'تخصیص اعتبار مرجوعی' : 'ثبت استرداد وجه'}</DialogTitle>
        <DialogDescription>مرجوعی {document.number} · {document.customerName} · ماندهٔ اعتبار {money(available, 4)} {currency}</DialogDescription>
      </DialogHeader>
      <FieldGroup className="sm:grid-cols-2">
        {credit && <Field label="فاکتور مقصد" className="sm:col-span-2"><select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" disabled={busy} value={targetId} onChange={(event) => {
          setTargetId(event.target.value);
          setAmount(Math.min(available, targets.find((row) => row.invoice.id === event.target.value)?.available ?? 0));
        }}><option value="">{targets.length ? 'انتخاب فاکتور…' : 'فاکتور مانده‌دار پیدا نشد'}</option>
          {targets.map(({ invoice, available: remaining }) => <option key={invoice.id} value={invoice.id}>{invoice.number} · {formatPersianDate(invoice.date)} · مانده {money(remaining, 4)} {currency}</option>)}
        </select></Field>}
        <Field label="مبلغ"><FormattedInput min={0} max={maximum} value={amount} onValueChange={setAmount} disabled={busy || (credit && !targetId)} /></Field>
        {!credit && <>
        <Field label="روش"><select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" disabled={busy} value={method} onChange={(event) => {
          setMethod(event.target.value === 'cash' ? 'cash' : 'card');
          setAccountId(undefined);
        }}><option value="card">واریز بانکی</option><option value="cash">نقد</option></select></Field>
        <Field label="حساب تسویه"><SettlementAccountSelect method={method} value={accountId} onChange={setAccountId} disabled={busy} /></Field>
        <Field label="تاریخ استرداد"><JalaliDatePicker minDate={normalizeDateKey(document.date)} value={date} onChange={setDate} disabled={busy} required /></Field>
        <Field label="شماره پیگیری"><Input value={reference} onChange={(event) => setReference(event.target.value)} disabled={busy} /></Field>
        </>}
      </FieldGroup>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <DialogFooter>
        <Button type="button" disabled={busy || invalid || (credit ? !targetId : !date)} onClick={() => void run(
          () => credit ? applyReturnCredit(document.id, targetId, amount) : refundReturn(document.id, { method, amount, date, reference, settlementAccountId: accountId }),
          () => { notify(credit ? 'اعتبار به فاکتور تخصیص یافت.' : 'سند استرداد ثبت شد.', 'success'); onClose(); },
        )}>{credit ? 'ثبت تخصیص' : 'ثبت استرداد'}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
