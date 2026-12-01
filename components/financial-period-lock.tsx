'use client';

import { useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';

export function FinancialPeriodLock() {
  const history = useAccountingStore((state) => state.settings.financialPeriodLock);
  const setLock = useAccountingStore((state) => state.setFinancialPeriodLock);
  const latest = history?.at(-1);
  const lockedThrough = latest?.through ?? '';
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const { run, busy, error, setError } = usePersistedAction();
  return <Card>
    <CardHeader className="flex-wrap">
      <div>
        <CardTitle>قفل دورهٔ مالی</CardTitle>
        <p className="text-sm text-slate-600">{lockedThrough ? 'بسته تا ' + formatPersianDate(lockedThrough) : 'دورهٔ مالی باز است'}</p>
        {latest && <p className="text-xs text-slate-500">{formatPersianDate(latest.at)} · {latest.reason}</p>}
      </div>
      <Button size="sm" variant="outline" type="button" onClick={() => {
        setDate(lockedThrough || todayIso());
        setReason('');
        setError('');
        setOpen(true);
      }}><LockKeyhole className="size-4" /> {lockedThrough ? 'تغییر قفل' : 'بستن دوره'}</Button>
    </CardHeader>
    <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
      <DialogContent showCloseButton={!busy}>
        <AccountingRecoveryNotice />
        <DialogHeader>
          <DialogTitle>تاریخ قفل دورهٔ مالی</DialogTitle>
          <DialogDescription>ثبت یا تغییر سند روزنامه و گردش انبار در تاریخ قفل و قبل از آن مسدود می‌شود. برای بازکردن دوره تاریخ را پاک کنید و دلیل را بنویسید.</DialogDescription>
        </DialogHeader>
        <Field label="قفل تا تاریخ"><JalaliDatePicker value={date} onChange={setDate} maxDate={todayIso()} clearable disabled={busy} /></Field>
        <Field label="دلیل تغییر"><Textarea value={reason} onChange={(event) => setReason(event.target.value)} disabled={busy} /></Field>
        {!!history?.length && <ul aria-label="تاریخچهٔ قفل" className="max-h-36 space-y-1 overflow-y-auto text-xs text-slate-600">
          {[...history].reverse().map((entry, index) => <li key={entry.at + ':' + index}>
            {formatPersianDate(entry.at)} · {entry.through ? 'بسته تا ' + formatPersianDate(entry.through) : 'بازگشایی'} · {entry.reason}
          </li>)}
        </ul>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <DialogFooter>
          <Button type="button" disabled={busy || date === lockedThrough || !reason.trim()} onClick={() => void run(() => setLock(date, reason), () => setOpen(false))}>{date ? 'ذخیره قفل' : 'بازکردن دوره'}</Button>
          <Button variant="outline" type="button" disabled={busy} onClick={() => setOpen(false)}>انصراف</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Card>;
}
