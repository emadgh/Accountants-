import type { Account, JournalEntry } from '../types';
import { normalizeDateKey } from '../utils';

export function financialStatements(accounts: readonly Account[], entries: readonly JournalEntry[], from: string, to: string) {
  const totals = new Map<string, { opening: number; debit: number; credit: number }>();
  const periodEntries: JournalEntry[] = [];
  for (const entry of entries) {
    const openingEntry = entry.date === 'ابتدای دوره';
    const date = openingEntry ? '0000-00-00' : normalizeDateKey(entry.date);
    if (!date || (to && date > to)) continue;
    const before = openingEntry || (!!from && date < from);
    if (!before) periodEntries.push(entry);
    for (const line of entry.lines) {
      const current = totals.get(line.accountId) ?? { opening: 0, debit: 0, credit: 0 };
      if (before) current.opening += line.debit - line.credit;
      else {
        current.debit += line.debit;
        current.credit += line.credit;
      }
      totals.set(line.accountId, current);
    }
  }
  const rows = accounts.map((account) => {
    const { opening, debit, credit } = totals.get(account.id) ?? { opening: 0, debit: 0, credit: 0 };
    return { account, opening, debit, credit, closing: opening + debit - credit };
  }).filter((row) => row.opening || row.debit || row.credit);
  const periodRevenue = rows.filter(({ account }) => account.type === 'revenue').reduce((sum, row) => sum + row.credit - row.debit, 0);
  const periodExpense = rows.filter(({ account }) => account.type === 'expense').reduce((sum, row) => sum + row.debit - row.credit, 0);
  const assets = rows.filter(({ account }) => account.type === 'asset').reduce((sum, row) => sum + row.closing, 0);
  const liabilities = rows.filter(({ account }) => account.type === 'liability').reduce((sum, row) => sum - row.closing, 0);
  const equity = rows.filter(({ account }) => account.type === 'equity').reduce((sum, row) => sum - row.closing, 0);
  const unclosedResult = rows.filter(({ account }) => account.type === 'revenue' || account.type === 'expense').reduce((sum, row) => sum - row.closing, 0);
  return { rows, periodEntries, periodRevenue, periodExpense, profit: periodRevenue - periodExpense, assets, liabilities, equity, unclosedResult };
}
