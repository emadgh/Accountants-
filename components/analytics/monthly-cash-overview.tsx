'use client';

import { useShallow } from 'zustand/react/shallow';
import { MetricCard } from '@/components/ui/metric-card';
import { lastJalaliMonthsRange } from '@/lib/chart-data';
import { todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { normalizeDateKey } from '@/lib/utils';
import { settlementKind } from '@/lib/domain/settlement-accounts';

export function MonthlyCashOverview() {
  const { accounts, entries, currency } = useAccountingStore(useShallow((state) => ({
    accounts: state.accounts, entries: state.journalEntries, currency: state.settings.currency,
  })));
  const { fromDate, toDate } = lastJalaliMonthsRange(todayIso(), 1);
  const cashIds = new Set(accounts.filter((account) => settlementKind(account)).map(({ id }) => id));
  let inflow = 0;
  let outflow = 0;
  let balance = 0;
  for (const entry of entries) {
    const date = normalizeDateKey(entry.date);
    if (date > toDate && date !== 'ابتدای دوره') continue;
    const net = entry.lines.reduce((sum, line) => sum + (cashIds.has(line.accountId) ? line.debit - line.credit : 0), 0);
    balance += net;
    if (date < fromDate || date === 'ابتدای دوره') continue;
    if (net > 0) inflow += net;
    else outflow -= net;
  }
  return <section aria-label="گردش نقدی" className="grid gap-3 sm:grid-cols-3">
    <MetricCard title="ورود وجه" value={inflow} unit={currency} subtitle="ماه شمسی جاری" tone="success" />
    <MetricCard title="خروج وجه" value={outflow} unit={currency} subtitle="ماه شمسی جاری" tone="warning" />
    <MetricCard title="ماندهٔ بانک و صندوق" value={balance} unit={currency} subtitle="تا امروز بر اساس سند حسابداری" tone="info" />
  </section>;
}
