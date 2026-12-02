import type { Account, RecurringSchedule, RecurringTransaction } from '../types';
import { jalaliDateParts, jalaliMonthStartIso } from '../standards';
import { settlementKind } from './settlement-accounts';

export function validRecurringTransaction(item: RecurringTransaction, accounts: Account[], requireActive = false) {
  if (!item || typeof item.id !== 'string' || !item.id || !item.transaction || typeof item.paused !== 'boolean'
    || !validRecurringSchedule(item)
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

export function validRecurringSchedule(schedule: RecurringSchedule) {
  return schedule.jalaliMonthDay === undefined
    ? Number.isInteger(schedule.intervalDays) && schedule.intervalDays >= 1 && schedule.intervalDays <= 366
    : schedule.intervalDays === undefined && Number.isInteger(schedule.jalaliMonthDay) && schedule.jalaliMonthDay >= 1 && schedule.jalaliMonthDay <= 31;
}

export function nextRecurringDate(date: string, schedule: RecurringSchedule) {
  const next = new Date(date);
  if (schedule.jalaliMonthDay === undefined) {
    next.setUTCDate(next.getUTCDate() + schedule.intervalDays);
  } else {
    const parts = jalaliDateParts(date);
    if (!parts) return '';
    const ordinal = parts.jy * 12 + parts.jm;
    const startOfMonth = (month: number) => Date.parse(jalaliMonthStartIso(Math.floor(month / 12), month % 12 + 1));
    const start = startOfMonth(ordinal);
    const monthLength = (startOfMonth(ordinal + 1) - start) / 86_400_000;
    next.setTime(start + (Math.min(schedule.jalaliMonthDay, monthLength) - 1) * 86_400_000);
  }
  if (!Number.isFinite(next.getTime())) return '';
  return next.toISOString().slice(0, 10);
}
