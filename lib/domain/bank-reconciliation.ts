import type { AccountingData, BankReconciliation, JournalEntry } from '../types';
import { normalizeDateKey } from '../utils';
import { PAYMENT_EPSILON } from '../payment-allocations';
import { settlementKind } from './settlement-accounts';

export function bankLedgerRows(entries: readonly JournalEntry[], accountId: string) {
  return entries.flatMap((entry) => {
    const date = normalizeDateKey(entry.date);
    return entry.lines.filter((line) => line.accountId === accountId).map((line) => ({
      entry,
      key: entry.id + ':' + line.id,
      date: date === 'ابتدای دوره' ? '0000-00-00' : date,
      amount: line.debit - line.credit,
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

export function bankReconciliationPosition(records: readonly BankReconciliation[], entries: readonly JournalEntry[], accountId: string, through: string) {
  const active = records.filter((record) => record.accountId === accountId && !record.voidedAt);
  const last = active.at(-1);
  const matched = new Set(active.flatMap((record) => record.lineKeys));
  const candidates = bankLedgerRows(entries, accountId).filter((row) => row.date && row.date <= through && !matched.has(row.key));
  return { last, candidates, opening: last?.closingBalance ?? 0 };
}

export function bankReconciliationHistoryValid(data: AccountingData) {
  const records = data.settings.bankReconciliations;
  if (records === undefined) return true;
  if (!Array.isArray(records)) return false;
  const journalByAccount = new Map<string, Map<string, ReturnType<typeof bankLedgerRows>[number]>>();
  const previous = new Map<string, BankReconciliation>();
  const seen = new Set<string>();
  const reconciled = new Set<string>();
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || seen.has(record.id) || !record.id
      || settlementKind(data.accounts.find((account) => account.id === record.accountId)) !== 'bank'
      || typeof record.through !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.through) || !Number.isFinite(Date.parse(record.through))
      || new Date(record.through).toISOString().slice(0, 10) !== record.through || !Number.isFinite(record.closingBalance)
      || !Array.isArray(record.lineKeys) || new Set(record.lineKeys).size !== record.lineKeys.length
      || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))
      || (record.voidedAt && (!Number.isFinite(Date.parse(record.voidedAt)) || typeof record.voidReason !== 'string' || !record.voidReason.trim()))) return false;
    seen.add(record.id);
    if (record.voidedAt) continue;
    const last = previous.get(record.accountId);
    if (last && last.through >= record.through) return false;
    let rows = journalByAccount.get(record.accountId);
    if (!rows) {
      rows = new Map(bankLedgerRows(data.journalEntries, record.accountId).map((row) => [row.key, row]));
      journalByAccount.set(record.accountId, rows);
    }
    let closing = last?.closingBalance ?? 0;
    for (const key of record.lineKeys) {
      const row = rows.get(key);
      if (!row?.date || row.date > record.through || reconciled.has(key)) return false;
      reconciled.add(key);
      closing += row.amount;
    }
    if (Math.abs(closing - record.closingBalance) > PAYMENT_EPSILON) return false;
    previous.set(record.accountId, record);
  }
  return true;
}
