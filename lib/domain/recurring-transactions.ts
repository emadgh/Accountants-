import type { Account, RecurringTransaction } from '../types';
import { settlementKind } from './settlement-accounts';

export function validRecurringTransaction(item: RecurringTransaction, accounts: Account[], requireActive = false) {
  if (!item || typeof item.id !== 'string' || !item.id || !item.transaction || typeof item.paused !== 'boolean'
    || !Number.isInteger(item.intervalDays) || item.intervalDays < 1 || item.intervalDays > 366
    || !validBusinessDate(item.nextDate)) return false;
  const { transaction } = item;
  if (!['income', 'expense'].includes(transaction.kind) || !Number.isFinite(transaction.amount) || transaction.amount <= 0
    || typeof transaction.description !== 'string' || !transaction.description.trim()) return false;
  const source = accounts.find((account) => account.id === transaction.settlementAccountId);
  const category = accounts.find((account) => account.id === transaction.categoryAccountId);
  return !!settlementKind(source) && !!category && (!requireActive || (source?.active && category.active))
    && category.type === (transaction.kind === 'income' ? 'revenue' : 'expense');
}

export function validBusinessDate(date: unknown): date is string {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

export function nextRecurringDate(date: string, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
