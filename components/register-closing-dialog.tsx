'use client';

import { useState } from 'react';
import { SettlementAccountSelect } from '@/components/forms/settlement-account-select';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyRow } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Textarea } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { systemAccountId } from '@/lib/accounting';
import { hasRegisterDifference, registerPosition } from '@/lib/domain/register-closing';
import { promptDialog } from '@/lib/feedback';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { money, normalizeDateKey } from '@/lib/utils';

export function RegisterClosingDialog({ defaultCash, defaultCard }: { defaultCash?: string; defaultCard?: string }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline">بستن روز صندوق</Button></DialogTrigger>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" dir="rtl">
      <DialogHeader><DialogTitle>بستن روز صندوق</DialogTitle><DialogDescription>موجودی شمارش‌شدهٔ صندوق و خالص گزارش کارت را با دفتر مقایسه کنید. اختلاف همراه با توضیح ذخیره می‌شود.</DialogDescription></DialogHeader>
      {open && <RegisterClosingForm defaultCash={defaultCash} defaultCard={defaultCard} />}
    </DialogContent>
  </Dialog>;
}

function RegisterClosingForm({ defaultCash, defaultCard }: { defaultCash?: string; defaultCard?: string }) {
  const accounts = useAccountingStore((state) => state.accounts);
  const journalEntries = useAccountingStore((state) => state.journalEntries);
  const payments = useAccountingStore((state) => state.payments);
  const settings = useAccountingStore((state) => state.settings);
  const close = useAccountingStore((state) => state.closeRegister);
  const reverse = useAccountingStore((state) => state.reverseRegisterClosing);
  const { run, busy, error } = usePersistedAction();
  const [date, setDate] = useState(todayIso);
  const [cash, setCash] = useState(defaultCash);
  const [card, setCard] = useState(defaultCard);
  const [countedCash, setCountedCash] = useState<number | null>(null);
  const [countedCard, setCountedCard] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const dateKey = normalizeDateKey(date);
  const cashId = cash || systemAccountId(accounts, 'cash');
  const cardId = card || systemAccountId(accounts, 'bank');
  const position = registerPosition({ journalEntries, payments }, dateKey, cashId, cardId);
  const history = (settings.registerClosings || []).filter((item) => item.date === dateKey && (item.cashAccountId === cashId || item.cardAccountId === cardId)).toReversed();
  const active = history.find((item) => !item.voidedAt);
  const input = { date: dateKey, cashAccountId: cashId, cardAccountId: cardId, countedCash: countedCash ?? 0, countedCard: countedCard ?? 0, note };
  const requiresNote = countedCash !== null && countedCard !== null && hasRegisterDifference(input, position);
  const amount = (value: number) => `${money(value, 4)} ${settings.currency}`;
  return <div className="space-y-4">
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
      event.preventDefault();
      if (countedCash === null || countedCard === null || active || (requiresNote && !note.trim())) return;
      void run(() => close(input), () => { setCountedCash(null); setCountedCard(null); setNote(''); });
    }}>
      <Field label="روز کاری" className="sm:col-span-2"><JalaliDatePicker value={date} onChange={setDate} disabled={busy} /></Field>
      <Field label="صندوق"><SettlementAccountSelect method="cash" value={cash} onChange={setCash} disabled={busy} /></Field>
      <Field label="حساب کارت"><SettlementAccountSelect method="card" value={card} onChange={setCard} disabled={busy} /></Field>
      <div className="rounded-lg bg-slate-50 p-3 text-sm">ماندهٔ مورد انتظار صندوق <b>{amount(position.expectedCash)}</b><p className="mt-1 text-xs text-slate-600">ابتدا {amount(position.opening)} · ورودی {amount(position.cashIn)} · خروجی {amount(position.cashOut)}</p></div>
      <div className="rounded-lg bg-slate-50 p-3 text-sm">خالص گردش کارت در دفتر <b>{amount(position.expectedCard)}</b></div>
      <Field label="موجودی شمارش‌شدهٔ صندوق"><FormattedInput min={0} value={countedCash} onValueChange={setCountedCash} onClear={() => setCountedCash(null)} disabled={busy || !!active} /></Field>
      <Field label="خالص گزارش کارت"><FormattedInput value={countedCard} onValueChange={setCountedCard} onClear={() => setCountedCard(null)} disabled={busy || !!active} /></Field>
      <Field label={requiresNote ? 'توضیح اختلاف (الزامی)' : 'توضیح'} className="sm:col-span-2"><Textarea value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} disabled={busy || !!active} /></Field>
      <Button type="submit" className="sm:col-span-2" disabled={busy || !!active || countedCash === null || countedCard === null || (requiresNote && !note.trim())}>ثبت بستن صندوق</Button>
    </form>
    {active && active.cashAccountId === cashId && active.cardAccountId === cardId && hasRegisterDifference({ ...input, countedCash: active.expectedCash, countedCard: active.expectedCard }, position) &&
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">گردش دفتر از زمان بستن صندوق تغییر کرده است. برای ثبت شمارش تازه، رکورد قبلی را لغو کنید.</p>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <DataTable>
      <thead><tr><th>روز</th><th>صندوق و کارت</th><th>اختلاف صندوق / کارت</th><th>توضیح</th><th>عملیات</th></tr></thead>
      <tbody>{history.map((item) => <tr key={item.id}>
        <td>{formatPersianDate(item.date)}</td><td>{accounts.find((account) => account.id === item.cashAccountId)?.name} / {accounts.find((account) => account.id === item.cardAccountId)?.name}</td>
        <td>{amount(item.countedCash - item.expectedCash)} / {amount(item.countedCard - item.expectedCard)}</td><td>{item.voidReason || item.note || '—'}</td>
        <td>{item.voidedAt ? 'لغوشده' : <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
          const reason = await promptDialog('دلیل لغو ثبت بستن صندوق را وارد کنید.', { title: 'لغو بستن صندوق', confirmLabel: 'لغو ثبت' });
          if (reason?.trim()) await run(() => reverse(item.id, reason));
        }}>لغو ثبت</Button>}</td>
      </tr>)}
      {!history.length && <EmptyRow cols={5} text="برای این روز و این حساب‌ها سابقه‌ای ثبت نشده است." />}</tbody>
    </DataTable>
  </div>;
}
