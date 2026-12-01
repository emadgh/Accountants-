import { PAYMENT_EPSILON } from '../payment-allocations';
import type { AccountingData, RegisterClosing } from '../types';
import { normalizeDateKey } from '../utils';
import { validBusinessDate } from './recurring-transactions';
import { settlementKind } from './settlement-accounts';

type RegisterData = Pick<AccountingData, 'journalEntries' | 'payments'>;
export type RegisterCount = Pick<RegisterClosing, 'date' | 'cashAccountId' | 'cardAccountId' | 'countedCash' | 'countedCard' | 'note'>;

export function registerPosition({ journalEntries, payments }: RegisterData, date: string, cashAccountId: string, cardAccountId: string) {
  const cardPaymentIds = new Set(payments.filter((item) => item.method === 'card').map((item) => item.id));
  const entriesById = new Map(journalEntries.map((entry) => [entry.id, entry]));
  let opening = 0;
  let cashIn = 0;
  let cashOut = 0;
  let card = 0;
  for (const entry of journalEntries) {
    const businessDate = entry.date === 'ابتدای دوره' ? '' : normalizeDateKey(entry.date);
    if (businessDate > date) continue;
    const original = entry.reversalOf ? entriesById.get(entry.reversalOf) : entry;
    const cardPayment = entry.sourceType === 'payment' && (cardPaymentIds.has(entry.sourceId) || original?.action === 'post');
    for (const line of entry.lines) {
      if (line.accountId === cashAccountId) {
        if (businessDate < date) opening += line.debit - line.credit;
        else { cashIn += line.debit; cashOut += line.credit; }
      }
      if (businessDate === date && line.accountId === cardAccountId && cardPayment) {
        card += line.debit - line.credit;
      }
    }
  }
  return { opening, cashIn, cashOut, expectedCash: opening + cashIn - cashOut, expectedCard: card };
}

export function hasRegisterDifference(count: RegisterCount, expected: Pick<RegisterClosing, 'expectedCash' | 'expectedCard'>) {
  return Math.abs(count.countedCash - expected.expectedCash) > PAYMENT_EPSILON || Math.abs(count.countedCard - expected.expectedCard) > PAYMENT_EPSILON;
}

export function validRegisterCount(item: RegisterCount, accounts: AccountingData['accounts'], requireActive = false) {
  if (!item || !validBusinessDate(item.date) || !Number.isFinite(item.countedCash) || item.countedCash < 0
    || !Number.isFinite(item.countedCard) || typeof item.note !== 'string' || item.note.length > 1000) return false;
  const cash = accounts.find((account) => account.id === item.cashAccountId);
  const bank = accounts.find((account) => account.id === item.cardAccountId);
  return settlementKind(cash) === 'cash' && settlementKind(bank) === 'bank' && (!requireActive || (cash?.active && bank?.active));
}

export function registerHistoryValid(rows: unknown, accounts: AccountingData['accounts']) {
  if (rows === undefined) return true;
  if (!Array.isArray(rows)) return false;
  const ids = new Set<string>();
  const openKeys = new Set<string>();
  return rows.every((item: RegisterClosing) => {
    if (!validRegisterCount(item, accounts) || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || !Number.isFinite(item.expectedCash) || !Number.isFinite(item.expectedCard) || !Number.isFinite(Date.parse(item.createdAt))
      || (hasRegisterDifference(item, item) && !item.note.trim())) return false;
    ids.add(item.id);
    if (item.voidedAt !== undefined) return Number.isFinite(Date.parse(item.voidedAt)) && typeof item.voidReason === 'string' && !!item.voidReason.trim();
    const cashKey = JSON.stringify([item.date, item.cashAccountId]);
    const cardKey = JSON.stringify([item.date, item.cardAccountId]);
    if (openKeys.has(cashKey) || openKeys.has(cardKey)) return false;
    openKeys.add(cashKey);
    openKeys.add(cardKey);
    return true;
  });
}
