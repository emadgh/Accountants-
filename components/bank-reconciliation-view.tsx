'use client';

import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input } from '@/components/ui/input';
import { MetricCard } from '@/components/ui/metric-card';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { FilterDate, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { bankReconciliationPosition } from '@/lib/domain/bank-reconciliation';
import { readBankStatementCsv, suggestBankMatches } from '@/lib/domain/bank-statement-csv';
import { settlementKind } from '@/lib/domain/settlement-accounts';
import { notify, promptDialog } from '@/lib/feedback';
import { PAYMENT_EPSILON } from '@/lib/payment-allocations';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { money } from '@/lib/utils';

export function BankReconciliationView({ onOpenJournal }: { onOpenJournal: (journalId: string) => void }) {
  const { accounts, entries, history, currency, reconcileBank, reverseBankReconciliation } = useAccountingStore(useShallow((state) => ({
    accounts: state.accounts, entries: state.journalEntries, history: state.settings.bankReconciliations,
    currency: state.settings.currency, reconcileBank: state.reconcileBank, reverseBankReconciliation: state.reverseBankReconciliation,
  })));
  const banks = accounts.filter((account) => settlementKind(account) === 'bank');
  const [selection, select] = useState('');
  const account = banks.find((item) => item.id === selection) ?? banks.find((item) => item.active) ?? banks[0];
  const [through, setThrough] = useState(todayIso);
  const [closing, setClosing] = useState<number | null>(null);
  const [reference, setReference] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [csvStatus, setCsvStatus] = useState('');
  const { run, busy, error, setError } = usePersistedAction();
  const accountId = account?.id ?? '';
  const { last, candidates, opening } = useMemo(() => bankReconciliationPosition(history ?? [], entries, accountId, through), [history, entries, accountId, through]);
  const effectiveSelection = selected.filter((key) => candidates.some((row) => row.key === key));
  const selectionSet = new Set(effectiveSelection);
  const ledgerClosing = opening + candidates.reduce((sum, row) => sum + (selectionSet.has(row.key) ? row.amount : 0), 0);
  const difference = closing === null ? null : closing - ledgerClosing;
  const reset = () => { setClosing(null); setSelected([]); setReference(''); setCsvStatus(''); setError(''); };
  const invalid = !account?.active || !through || (last && last.through >= through) || difference === null || Math.abs(difference) > PAYMENT_EPSILON;
  const columns: RecordColumn<typeof candidates[number]>[] = [
    { id: 'selection', title: 'تطبیق', cell: (row) => <input type="checkbox" checked={selectionSet.has(row.key)} disabled={busy}
      aria-label={'تطبیق سند ' + row.entry.description} onChange={(event) => {
        const checked = event.target.checked;
        setSelected((previous) => checked ? [...previous, row.key] : previous.filter((key) => key !== row.key));
      }} /> },
    { id: 'date', title: 'تاریخ', sortValue: (row) => row.date, cell: ({ entry }) => formatPersianDate(entry.date) },
    { id: 'journal', title: 'سند روزنامه', cell: ({ entry }) => <RecordAction onOpen={() => onOpenJournal(entry.id)}>{entry.description}</RecordAction> },
    { id: 'amount', title: 'گردش بانک', sortValue: (row) => row.amount, cell: (row) => <bdi>{money(row.amount, 4)} {currency}</bdi> },
  ];
  type Reconciliation = NonNullable<typeof history>[number];
  const historyColumns: RecordColumn<Reconciliation>[] = [
    { id: 'date', title: 'پایان دوره', sortValue: (row) => row.through, cell: (row) => formatPersianDate(row.through) },
    { id: 'balance', title: 'ماندهٔ تطبیق‌شده', cell: (row) => <bdi>{money(row.closingBalance, 4)} {currency}</bdi> },
    { id: 'count', title: 'تعداد ردیف', cell: (row) => row.lineKeys.length },
    { id: 'status', title: 'وضعیت', cell: (row) => row.voidedAt ? 'برگشت: ' + row.voidReason : 'قطعی' },
    { id: 'ref', title: 'مرجع', cell: (row) => row.reference || '—' },
  ];
  return <section className="space-y-4">
    <AccountingRecoveryNotice />
    <Card>
      <CardHeader><CardTitle>تطبیق با صورتحساب بانک</CardTitle></CardHeader>
      <TableToolbar>
        <Field label="حساب"><FilterSelect value={accountId} disabled={busy} onChange={(event) => { select(event.target.value); reset(); }}>
          {banks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </FilterSelect></Field>
        <Field label="تاریخ پایان صورتحساب"><FilterDate value={through} maxDate={todayIso()} disabled={busy} onChange={(value) => { setThrough(value); setSelected([]); setCsvStatus(''); }} /></Field>
        <Field label={'ماندهٔ پایان (' + currency + ')'}><FormattedInput allowNegative value={closing} onValueChange={setClosing} onClear={() => setClosing(null)} disabled={busy} /></Field>
        <Field label="مرجع صورتحساب"><Input value={reference} onChange={(event) => setReference(event.target.value)} disabled={busy} /></Field>
        <Field label="CSV صورتحساب (date و amount)"><Input type="file" accept=".csv,text/csv" disabled={busy} onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          try {
            if (file.size > 2 * 1024 * 1024) throw new Error('حجم CSV بیشتر از ۲ مگابایت است.');
            const statement = readBankStatementCsv(await file.text());
            const suggested = suggestBankMatches(statement, candidates);
            setSelected(suggested);
            setCsvStatus(`${suggested.length} تطبیق یکتا از ${statement.length} ردیف پیشنهاد شد. پیشنهادها را مرور کنید.`);
          } catch (issue) { setCsvStatus(issue instanceof Error ? issue.message : 'خواندن CSV انجام نشد.'); }
        }} /></Field>
      </TableToolbar>
      <div className="grid gap-3 p-4 sm:grid-cols-3">
        <MetricCard title="ماندهٔ تطبیق قبلی" value={opening} unit={currency} />
        <MetricCard title="مانده با ردیف‌های انتخاب‌شده" value={ledgerClosing} unit={currency} />
        <MetricCard title="اختلاف با صورتحساب" value={difference ?? '—'} unit={currency} tone={difference !== null && Math.abs(difference) > PAYMENT_EPSILON ? 'danger' : 'neutral'} />
      </div>
      {csvStatus && <p className="px-4 pb-2 text-sm text-slate-600" role="status">{csvStatus}</p>}
      {last && through <= last.through && <p className="px-4 pb-2 text-sm text-amber-800">تاریخ باید پس از {formatPersianDate(last.through)} باشد.</p>}
      <RecordTable tableId="bank-reconciliation-candidates" rows={candidates} columns={columns} rowId={(row) => row.key} resetKey={JSON.stringify([accountId, through])} emptyText="ردیف بانکی تطبیق‌نیافته‌ای تا این تاریخ پیدا نشد." />
      <div className="space-y-2 p-4">
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <Button type="button" disabled={busy || invalid} onClick={() => void run(
          () => reconcileBank({ accountId, through, closingBalance: closing!, lineKeys: effectiveSelection, reference }),
          () => { reset(); notify('مغایرت‌گیری ثبت شد.', 'success'); },
        )}>ثبت تطبیق</Button>
      </div>
    </Card>
    <Card><CardHeader><CardTitle>سابقهٔ مغایرت‌گیری</CardTitle></CardHeader>
      <RecordTable tableId="bank-reconciliation-history" rows={(history ?? []).filter((record) => record.accountId === accountId).slice().reverse()} columns={historyColumns}
        rowId={(row) => row.id} resetKey={accountId} actions={(row) => row.id === last?.id && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={async () => {
          const reason = await promptDialog('دلیل برگشت مغایرت‌گیری را وارد کنید.', { title: 'برگشت مغایرت‌گیری', confirmLabel: 'ثبت برگشت' });
          if (reason?.trim()) await run(() => reverseBankReconciliation(row.id, reason), reset);
        }}>برگشت</Button>} />
    </Card>
  </section>;
}
