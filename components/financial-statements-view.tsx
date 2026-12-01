'use client';

import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { FinancialPeriodLock } from '@/components/financial-period-lock';
import { FilterDate, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { MetricCard } from '@/components/ui/metric-card';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { useUrlValue } from '@/hooks/use-url-value';
import { financialStatements } from '@/lib/domain/financial-statements';
import { asOfInventory } from '@/lib/domain/report-calculations';
import { recordsByField } from '@/lib/domain/indexes';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { money, normalizeDateKey } from '@/lib/utils';

export function FinancialStatementsView({ onOpenJournal }: { onOpenJournal: (id: string) => void }) {
  const { accounts, entries, products, movements, currency } = useAccountingStore(useShallow((state) => ({
    accounts: state.accounts, entries: state.journalEntries, products: state.products, movements: state.stockMovements, currency: state.settings.currency,
  })));
  const today = todayIso();
  const [from, setFrom] = useUrlValue<string>('from', '');
  const [to, setTo] = useUrlValue<string>('to', today);
  const [accountId, setAccountId] = useUrlValue<string>('accountId', '');
  const start = normalizeDateKey(from);
  const end = normalizeDateKey(to || today);
  const report = useMemo(() => financialStatements(accounts, entries, start, end), [accounts, entries, start, end]);
  const stockValue = useMemo(() => {
    const byProduct = recordsByField(movements, 'productId');
    return products.reduce((sum, product) => {
      const { stock, averageCost } = asOfInventory(product, [...(byProduct.get(product.id) ?? [])], end);
      return sum + stock * averageCost;
    }, 0);
  }, [products, movements, end]);
  const postedStockValue = report.rows.find(({ account }) => account.systemKey === 'inventory')?.closing ?? 0;
  const inventoryDifference = stockValue - postedStockValue;
  const ledger = report.periodEntries.flatMap((entry) => entry.lines.filter((line) => line.accountId === accountId).map((line) => ({ entry, line })));
  const amount = (value: number) => <bdi>{money(value, 4)} {currency}</bdi>;
  const balance = (value: number) => <span className="whitespace-nowrap">{amount(Math.abs(value))}{value > 0 ? ' بدهکار' : value < 0 ? ' بستانکار' : ''}</span>;
  const columns: RecordColumn<typeof report.rows[number]>[] = [
    { id: 'account', title: 'حساب', sortValue: ({ account }) => account.code, cell: ({ account }) => <RecordAction onOpen={() => setAccountId(account.id)}>{account.code} · {account.name}</RecordAction> },
    { id: 'opening', title: 'مانده ابتدای بازه', sortValue: (row) => row.opening, cell: (row) => balance(row.opening) },
    { id: 'debit', title: 'گردش بدهکار', sortValue: (row) => row.debit, cell: (row) => amount(row.debit) },
    { id: 'credit', title: 'گردش بستانکار', sortValue: (row) => row.credit, cell: (row) => amount(row.credit) },
    { id: 'closing', title: 'مانده پایان بازه', sortValue: (row) => row.closing, cell: (row) => balance(row.closing) },
  ];
  const ledgerColumns: RecordColumn<typeof ledger[number]>[] = [
    { id: 'date', title: 'تاریخ', sortValue: ({ entry }) => normalizeDateKey(entry.date), cell: ({ entry }) => formatPersianDate(entry.date) },
    { id: 'entry', title: 'سند روزنامه', cell: ({ entry }) => <RecordAction onOpen={() => onOpenJournal(entry.id)}>{entry.description}</RecordAction> },
    { id: 'debit', title: 'بدهکار', sortValue: ({ line }) => line.debit, cell: ({ line }) => amount(line.debit) },
    { id: 'credit', title: 'بستانکار', sortValue: ({ line }) => line.credit, cell: ({ line }) => amount(line.credit) },
  ];
  return <section className="space-y-4">
    <FinancialPeriodLock />
    <Card>
      <TableToolbar>
        <FilterDate clearable value={from} onChange={setFrom} placeholder="از تاریخ" />
        <FilterDate value={to || today} onChange={setTo} placeholder="تا تاریخ" minDate={start || undefined} />
      </TableToolbar>
    </Card>
    {start > end ? <p role="alert" className="text-sm text-rose-700">تاریخ پایان باید پس از تاریخ شروع یا برابر آن باشد.</p> : <>
      <Card><CardHeader><CardTitle>سود و زیان دوره بر مبنای روزنامه</CardTitle></CardHeader>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <MetricCard title="درآمد دوره" value={report.periodRevenue} unit={currency} />
          <MetricCard title="هزینه دوره" value={report.periodExpense} unit={currency} />
          <MetricCard title="سود / زیان دوره" value={report.profit} unit={currency} />
        </div>
      </Card>
      <Card><CardHeader><CardTitle>ترازنامه تا {formatPersianDate(end)}</CardTitle></CardHeader>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <MetricCard title="دارایی‌ها" value={report.assets} unit={currency} />
          <MetricCard title="بدهی‌ها" value={report.liabilities} unit={currency} />
          <MetricCard title="حقوق مالکانه با نتیجهٔ بسته‌نشده" value={report.equity + report.unclosedResult} unit={currency} />
        </div>
      </Card>
      <Card><CardHeader><CardTitle>تطبیق انبار با دفتر کل</CardTitle></CardHeader>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <MetricCard title="ارزش کاردکس" value={stockValue} unit={currency} />
          <MetricCard title="ماندهٔ حساب موجودی" value={postedStockValue} unit={currency} />
          <MetricCard title="اختلاف ارزش" value={inventoryDifference} unit={currency} tone={Math.abs(inventoryDifference) > 0.01 ? 'danger' : 'success'} />
        </div>
      </Card>
      <Card><CardHeader><CardTitle>تراز آزمایشی</CardTitle></CardHeader>
        <RecordTable tableId="financial-statements-trial-balance" rows={report.rows} columns={columns} rowId={({ account }) => account.id} resetKey={JSON.stringify([start, end])} onOpenRow={({ account }) => setAccountId(account.id)} />
      </Card>
      <Card><CardHeader><CardTitle>دفتر کل حساب</CardTitle></CardHeader>
        <TableToolbar><FilterSelect aria-label="حساب دفتر کل" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
          <option value="">انتخاب حساب</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
        </FilterSelect></TableToolbar>
        {accountId && <RecordTable tableId="financial-statements-account-ledger" rows={ledger} columns={ledgerColumns} rowId={({ entry, line }) => entry.id + ':' + line.id}
          resetKey={JSON.stringify([accountId, start, end])} emptyText="گردشی برای این حساب در بازه پیدا نشد." />}
      </Card>
    </>}
  </section>;
}
