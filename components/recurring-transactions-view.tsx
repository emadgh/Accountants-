'use client';

import { useState } from 'react';
import { MoneyTransactionFields, type MoneyDraft } from '@/components/forms/money-transaction-fields';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { validBusinessDate } from '@/lib/domain/recurring-transactions';
import { settlementKind } from '@/lib/domain/settlement-accounts';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { RecurringTransaction } from '@/lib/types';
import { money, normalizeDateKey, uid } from '@/lib/utils';

export function RecurringTransactionsView({ creating, onClose }: { creating: boolean; onClose: () => void }) {
  const accounts = useAccountingStore((state) => state.accounts);
  const settings = useAccountingStore((state) => state.settings);
  const add = useAccountingStore((state) => state.addRecurringTransaction);
  const pause = useAccountingStore((state) => state.pauseRecurringTransaction);
  const post = useAccountingStore((state) => state.postRecurringTransaction);
  const { run, busy, error } = usePersistedAction();
  const allowedAccounts = accounts.filter((item) => item.type !== 'asset' || settlementKind(item));
  const [interval, setInterval] = useState('30');
  const [draft, setDraft] = useState<MoneyDraft>(() => ({
    kind: 'expense', description: '', amount: 0, date: todayIso(),
    settlementAccountId: allowedAccounts.find((item) => item.active && settlementKind(item))?.id || '',
    categoryAccountId: accounts.find((item) => item.active && item.type === 'expense')?.id || '',
  }));
  const nextDate = normalizeDateKey(draft.date);
  const due = todayIso();
  const columns: RecordColumn<RecurringTransaction>[] = [
    { id: 'description', title: 'شرح', sortValue: ({ transaction }) => transaction.description, cell: ({ transaction }) => transaction.description },
    { id: 'amount', title: 'مبلغ', sortValue: ({ transaction }) => transaction.amount, cell: ({ transaction }) => <bdi>{money(transaction.amount, 4)} {settings.currency}</bdi> },
    { id: 'due', title: 'نوبت بعد', sortValue: ({ nextDate }) => nextDate, cell: ({ nextDate }) => formatPersianDate(nextDate) },
    { id: 'interval', title: 'فاصله', sortValue: ({ intervalDays }) => intervalDays, cell: ({ intervalDays }) => intervalDays.toLocaleString('fa-IR') + ' روز' },
    { id: 'status', title: 'وضعیت', sortValue: ({ paused }) => Number(paused), cell: ({ paused }) => paused ? 'متوقف' : 'فعال' },
  ];
  return <section className="flex flex-col gap-3">
    <Card>
      <CardHeader><CardTitle>تراکنش‌های تکرارشونده</CardTitle></CardHeader>
      <CardContent>
        <p className="text-sm text-slate-600">نوبت‌های سررسیدشده با تأیید شما ثبت می‌شوند. پس از ثبت، تاریخ نوبت بعد بر اساس فاصلهٔ تکرار جلو می‌رود.</p>
        {creating && <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
          event.preventDefault();
          const { date: _date, ...transaction } = draft;
          void run(() => add({ id: uid('recurrence'), transaction, intervalDays: Number(interval), nextDate, paused: false }), () => {
            onClose();
            setDraft((current) => ({ ...current, amount: 0, description: '', reference: '' }));
          });
        }}>
          <MoneyTransactionFields value={draft} onChange={setDraft} accounts={allowedAccounts} currency={settings.currency} disabled={busy} allowTransfer={false} dateLabel="تاریخ اولین نوبت" />
          <Field label="فاصلهٔ تکرار (روز)"><Input type="number" min="1" max="366" step="1" required value={interval} onChange={(event) => setInterval(event.target.value)} disabled={busy} /></Field>
          <Button type="submit" className="self-end" disabled={busy || !validBusinessDate(nextDate)}>ذخیرهٔ الگو</Button>
        </form>}
      </CardContent>
    </Card>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <Card>
      <RecordTable tableId="recurring-transactions" rows={[...(settings.recurringTransactions || [])].sort((a, b) => a.nextDate.localeCompare(b.nextDate))}
        columns={columns} rowId={(item) => item.id} minWidth={610} emptyText="هنوز الگویی ثبت نشده است."
        actions={(item) => <>
          {!item.paused && <Button size="sm" disabled={busy || item.nextDate > due} onClick={() => void run(() => post(item.id, item.nextDate))}>ثبت این نوبت</Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => pause(item.id, !item.paused))}>{item.paused ? 'ادامهٔ تکرار' : 'توقف الگو'}</Button>
        </>} />
    </Card>
  </section>;
}
