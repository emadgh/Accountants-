'use client';

import { useState } from 'react';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Textarea, Select } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { creditClosureLabels } from '@/lib/balance-closures';
import { unappliedReceipts } from '@/lib/domain/payment-capacity';
import { notify } from '@/lib/feedback';
import { PAYMENT_EPSILON } from '@/lib/payment-allocations';
import { todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { CreditClosureKind } from '@/lib/types';
import { money } from '@/lib/utils';

export function CreditClosureDialog({ customerId, balance, currency, onClose }: {
  customerId: string; balance: number; currency: string; onClose: () => void;
}) {
  const payments = useAccountingStore((state) => state.payments);
  const checks = useAccountingStore((state) => state.checks);
  const adjustments = useAccountingStore((state) => state.adjustments);
  const closeCustomerCredit = useAccountingStore((state) => state.closeCustomerCredit);
  const { run, busy, error } = usePersistedAction();
  const [kind, setKind] = useState<CreditClosureKind>('tip');
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const credit = Math.max(0, -balance);
  const unapplied = unappliedReceipts(payments, checks, adjustments).get(customerId) ?? 0;
  const limit = Math.min(credit, unapplied);
  const [amount, setAmount] = useState(limit);
  const amountError = amount > limit + PAYMENT_EPSILON ? 'مبلغ از بستانکاری یا دریافت تخصیص‌نیافته بیشتر است.' : undefined;
  const formatted = (value: number) => money(value, 4) + ' ' + currency;

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <AccountingRecoveryNotice />
      <DialogHeader>
        <DialogTitle>بستن بستانکاری</DialogTitle>
        <DialogDescription>بستانکاری فعلی {formatted(credit)} است. مبلغ انتخابی از دریافت‌های مؤثر و تخصیص‌نیافته به حساب سایر درآمدها منتقل می‌شود.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="sm:grid-cols-2">
        <Field label="بابت"><Select value={kind} disabled={busy} onChange={(event) => setKind(event.target.value as CreditClosureKind)}>
          {Object.entries(creditClosureLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select></Field>
        <Field label="تاریخ سند"><JalaliDatePicker value={date} onChange={setDate} required disabled={busy} /></Field>
      </FieldGroup>
      <Field label={'مبلغ بستن بستانکاری (' + currency + ')'} error={amountError} description={'حداکثر مبلغ قابل ثبت ' + formatted(limit)}>
        <FormattedInput value={amount || null} min={0} max={limit} disabled={busy || limit <= PAYMENT_EPSILON} onValueChange={setAmount} onClear={() => setAmount(0)} />
      </Field>
      {limit <= PAYMENT_EPSILON && <p className="text-sm text-amber-800">برای ثبت انعام یا اضافه‌دریافت، دریافت مؤثر و تخصیص‌نیافته لازم است.</p>}
      <Field label="دلیل ثبت"><Textarea value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} placeholder="مثلاً تأیید مشتری برای ثبت اضافه‌واریزی به‌عنوان انعام" /></Field>
      <p className="text-sm" aria-live="polite">بستانکاری پس از ثبت <strong>{formatted(Math.max(0, credit - amount))}</strong></p>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <DialogFooter>
        <Button disabled={busy || !date || !note.trim() || amount <= PAYMENT_EPSILON || !!amountError} onClick={() => void run(
          () => closeCustomerCredit({ customerId, date, kind, note, amount }),
          () => { notify('سند بستن بستانکاری ثبت شد.', 'success'); onClose(); },
        )}>{busy ? 'در حال ثبت…' : 'ثبت بستن بستانکاری'}</Button>
        <Button variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
