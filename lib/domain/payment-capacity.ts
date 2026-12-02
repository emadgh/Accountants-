import type { AccountAdjustment, AccountingData, Customer, Invoice, Payment } from '../types';
import { checkPaymentEvents, effectivePaymentAmount, invoiceNetDue, invoiceReservedByPendingChecks, normalizeDateKey, paymentIsEffective, settledForInvoice } from '../utils';
import { closedCreditByReceipt } from '../balance-closures';
import { recordsByField, recordsById } from './indexes';
import { allocatedAmountForPayment, PAYMENT_EPSILON, paymentsByInvoice } from '../payment-allocations';

export function openingPaymentCapacity(customer: Pick<Customer, 'id' | 'openingBalance'>, data: Pick<AccountingData, 'payments' | 'checks'>, excludePaymentId?: string) {
  let applied = 0;
  let reserved = 0;
  for (const payment of data.payments) {
    if (payment.id === excludePaymentId || payment.customerId !== customer.id || payment.direction !== 'receipt' || !payment.openingAllocation) continue;
    if (paymentIsEffective(payment, data.checks)) applied += payment.openingAllocation;
    else if (payment.method === 'check' && data.checks.some((check) => check.id === payment.checkId && check.status === 'pending')) reserved += payment.openingAllocation;
  }
  const outstanding = Math.max(0, Number(customer.openingBalance || 0) - applied);
  return { applied, reserved, outstanding, available: Math.max(0, outstanding - reserved) };
}

export function openingCreditPosition(customer: Pick<Customer, 'id' | 'openingBalance'>, payments: readonly Payment[]) {
  const credit = Math.max(0, -Number(customer.openingBalance || 0));
  const applied = payments.reduce((sum, payment) => payment.customerId === customer.id && payment.method === 'opening-credit'
    ? sum + payment.amount : sum, 0);
  return { credit, applied, available: Math.max(0, credit - applied) };
}

export function receiptEffectiveDate(payment: Payment, checks: AccountingData['checks']) {
  const check = payment.method === 'check' ? recordsById(checks).get(payment.checkId || '') : undefined;
  return checkPaymentEvents(payment, check).at(-1)?.date ?? normalizeDateKey(payment.date);
}

export function unappliedReceiptAmount(payment: Payment, checks: AccountingData['checks'], closedCredit: number) {
  return Math.max(0, effectivePaymentAmount(payment, checks) - allocatedAmountForPayment(payment) - closedCredit);
}

const unappliedCache = new WeakMap<readonly Payment[], WeakMap<AccountingData['checks'], WeakMap<readonly AccountAdjustment[], ReadonlyMap<string, number>>>>();

export function unappliedReceipts(payments: readonly Payment[], checks: AccountingData['checks'], adjustments: readonly AccountAdjustment[]): ReadonlyMap<string, number> {
  let byChecks = unappliedCache.get(payments);
  if (!byChecks) { byChecks = new WeakMap(); unappliedCache.set(payments, byChecks); }
  let byAdjustments = byChecks.get(checks);
  if (!byAdjustments) { byAdjustments = new WeakMap(); byChecks.set(checks, byAdjustments); }
  const cached = byAdjustments.get(adjustments);
  if (cached) return cached;
  const totals = new Map<string, number>();
  const closed = closedCreditByReceipt(adjustments);
  for (const payment of payments) {
    if (payment.direction !== 'receipt') continue;
    const remaining = unappliedReceiptAmount(payment, checks, closed.get(payment.id) ?? 0);
    if (remaining > PAYMENT_EPSILON) totals.set(payment.customerId, (totals.get(payment.customerId) || 0) + remaining);
  }
  byAdjustments.set(adjustments, totals);
  return totals;
}

export function invoicePaymentPosition(invoice: Invoice, data: Pick<AccountingData, 'payments' | 'checks' | 'returns'> & Partial<Pick<AccountingData, 'adjustments'>>, excludePaymentId?: string) {
  const linkedPayments = paymentsByInvoice(data.payments).get(invoice.id) || [];
  const payments = linkedPayments.filter(item => item.id !== excludePaymentId);
  const checkIndex = recordsById(data.checks);
  const checks = [...new Set(payments.map(item => item.checkId).filter(Boolean))].flatMap(id => { const check = checkIndex.get(id!); return check ? [check] : []; });
  const returns = [...(recordsByField(data.returns, 'originalInvoiceId').get(invoice.id) || [])];
  const due = invoiceNetDue(invoice, returns, data.adjustments);
  const paid = settledForInvoice(invoice, payments, checks);
  const outstanding = Math.max(0, due - paid);
  const reserved = invoiceReservedByPendingChecks(invoice, payments, checks);
  return { outstanding, reserved, available: Math.max(0, outstanding - reserved), paid, excess: Math.max(0, paid - due), excessWithReserved: Math.max(0, paid + reserved - due) };
}

export function paymentCapacity(...args: Parameters<typeof invoicePaymentPosition>) {
  const { outstanding, reserved, available } = invoicePaymentPosition(...args);
  return { outstanding, reserved, available };
}

export function eligiblePaymentChecks(form: Pick<Payment, 'customerId' | 'direction'>, data: Pick<AccountingData, 'payments' | 'checks'>, available = Infinity) {
  const used = new Set(data.payments.map((payment) => payment.checkId).filter(Boolean));
  return data.checks.filter((check) => check.status !== 'bounced'
    && check.direction === (form.direction === 'receipt' ? 'received' : 'issued')
    && (!form.customerId || check.customerId === form.customerId)
    && !used.has(check.id) && check.amount <= available + 0.0001);
}
