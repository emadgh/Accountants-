import type { AccountAdjustment, CheckRecord, Invoice, InvoiceKind, Payment, ReturnDocument } from './types';
import { invoiceOutstandingAmount, invoiceTotal, normalizeDateKey, settledForInvoice } from './utils';
import { closedInvoiceAmount } from './balance-closures';
import { validBusinessDate } from './domain/recurring-transactions';

export interface ReceivableDueItem {
  id: string;
  invoiceId: string;
  installmentId: string;
  invoiceNumber: string;
  customerName: string;
  dueDate: string;
  amount: number;
  installmentNumber?: number;
  downPayment?: boolean;
}

function invoiceDueItems(invoice: Invoice, payments: Payment[], checks: CheckRecord[], returns: ReturnDocument[], adjustments: readonly AccountAdjustment[]) {
  let installmentNumber = 0;
  const installments = invoice.installments?.length
    ? invoice.installments.map((item) => {
      const downPayment = item.id === `installment-down-${invoice.id}`;
      return { id: item.id, dueDate: item.dueDate, amount: Number(item.amount), installmentNumber: downPayment ? undefined : ++installmentNumber, downPayment };
    })
    : invoice.dueDate
      ? [{ id: 'invoice-due', dueDate: invoice.dueDate, amount: invoiceTotal(invoice), installmentNumber: undefined, downPayment: false }]
      : [];
  installments.sort((left, right) => normalizeDateKey(left.dueDate).localeCompare(normalizeDateKey(right.dueDate)) || (left.installmentNumber || 0) - (right.installmentNumber || 0));

  const finalReturns = returns.filter((document) => document.originalInvoiceId === invoice.id && document.status === 'final');
  let returnRemainder = finalReturns.reduce((sum, document) => sum + Number(document.totalAmount || 0), 0);
  for (let index = installments.length - 1; index >= 0 && returnRemainder > 0; index -= 1) {
    const amount = Math.min(installments[index].amount, returnRemainder);
    installments[index].amount -= amount;
    returnRemainder -= amount;
  }

  const collected = settledForInvoice(invoice, payments, checks) + closedInvoiceAmount(invoice.id, adjustments);
  let collectionRemainder = collected;
  return installments.map((installment) => {
    const allocated = Math.min(installment.amount, collectionRemainder);
    collectionRemainder -= allocated;
    const amount = Math.max(0, installment.amount - allocated);
    return {
      id: `${invoice.id}:${installment.id}`,
      invoiceId: invoice.id,
      installmentId: installment.id,
      invoiceNumber: invoice.number,
      customerName: invoice.customerName,
      dueDate: installment.dueDate,
      amount,
      installmentNumber: installment.installmentNumber,
      downPayment: installment.downPayment,
    } satisfies ReceivableDueItem;
  }).filter((item) => item.amount > 0.01);
}

export function getReceivableDueItems(invoices: Invoice[], payments: Payment[], checks: CheckRecord[], returns: ReturnDocument[], adjustments: readonly AccountAdjustment[] = [], kind: InvoiceKind = 'sale') {
  return invoices
    .filter((invoice) => invoice.kind === kind && invoice.status !== 'draft' && invoice.status !== 'void')
    .flatMap((invoice) => invoiceDueItems(invoice, payments, checks, returns, adjustments))
    .sort((left, right) => normalizeDateKey(left.dueDate).localeCompare(normalizeDateKey(right.dueDate)));
}

type OpenReceivableItem = Omit<ReceivableDueItem, 'installmentId'> & { installmentId?: string };

export function getOpenReceivableItems(invoices: Invoice[], payments: Payment[], checks: CheckRecord[], returns: ReturnDocument[], adjustments: readonly AccountAdjustment[] = [], kind: InvoiceKind = 'sale'): OpenReceivableItem[] {
  const dated = getReceivableDueItems(invoices, payments, checks, returns, adjustments, kind);
  const undated = invoices
    .filter((invoice) => invoice.kind === kind && (invoice.status === 'final' || invoice.status === 'partial')
      && !invoice.dueDate && !invoice.installments?.length)
    .map((invoice) => ({
      id: invoice.id, invoiceId: invoice.id, invoiceNumber: invoice.number, customerName: invoice.customerName,
      dueDate: '', amount: invoiceOutstandingAmount(invoice, payments, checks, returns, adjustments),
    }))
    .filter((item) => item.amount > 0.01);
  return [...dated, ...undated];
}

export function getReceivableDueBuckets(
  invoices: Invoice[],
  payments: Payment[],
  checks: CheckRecord[],
  returns: ReturnDocument[],
  today: string,
  throughDate: string,
  adjustments: readonly AccountAdjustment[] = [],
) {
  const todayKey = normalizeDateKey(today);
  const throughKey = normalizeDateKey(throughDate);
  const buckets: Record<'overdue' | 'upcoming' | 'scheduled' | 'undated', OpenReceivableItem[]> = {
    overdue: [], upcoming: [], scheduled: [], undated: [],
  };
  for (const item of getOpenReceivableItems(invoices, payments, checks, returns, adjustments)) {
    const dueKey = normalizeDateKey(item.dueDate);
    if (!dueKey) buckets.undated.push(item);
    else if (dueKey < todayKey) buckets.overdue.push(item);
    else if (dueKey <= throughKey) buckets.upcoming.push(item);
    else buckets.scheduled.push(item);
  }
  return buckets;
}
export function validCollectionFollowUp(value: NonNullable<Invoice['collectionFollowUp']>) {
  return value && typeof value.note === 'string' && value.note.length <= 500
    && (value.nextDate === undefined || validBusinessDate(value.nextDate));
}

export function receivableAgingByCustomer(
  rows: ReadonlyArray<{ customerId: string; dueKey: string; amount: number }>,
  today: string,
) {
  const grouped = new Map<string, { customerId: string; due: number; overdue30: number; overdue60: number; overdueOlder: number; undated: number }>();
  const todayTime = Date.parse(today);
  for (const { customerId, dueKey, amount } of rows) {
    const row = grouped.get(customerId) ?? { customerId, due: 0, overdue30: 0, overdue60: 0, overdueOlder: 0, undated: 0 };
    const daysLate = (todayTime - Date.parse(dueKey)) / 86_400_000;
    if (!Number.isFinite(daysLate)) row.undated += amount;
    else if (daysLate <= 0) row.due += amount;
    else if (daysLate <= 30) row.overdue30 += amount;
    else if (daysLate <= 60) row.overdue60 += amount;
    else row.overdueOlder += amount;
    grouped.set(customerId, row);
  }
  return [...grouped.values()];
}
