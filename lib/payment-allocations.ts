import type { Payment, PaymentAllocation } from './types';

export function paymentAllocations(payment: Payment): readonly PaymentAllocation[] {
  if (Array.isArray(payment.allocations)) return payment.allocations.filter((item) => item && typeof item.invoiceId === 'string');
  return payment.invoiceId ? [{ invoiceId: payment.invoiceId, amount: payment.amount }] : [];
}

export function paymentShare(payment: Payment, invoiceId: string) {
  return Number(paymentAllocations(payment).find((item) => item.invoiceId === invoiceId)?.amount || 0);
}

export const PAYMENT_EPSILON = 0.0001;

export function allocatedPaymentAmount(allocations: readonly PaymentAllocation[]) {
  return allocations.reduce((sum, allocation) => sum + allocation.amount, 0);
}
export function allocatedAmountForPayment(payment: Payment) {
  return allocatedPaymentAmount(paymentAllocations(payment)) + (payment.openingAllocation ?? 0);
}

export function validPaymentAllocations(value: unknown, amount: number): value is PaymentAllocation[] {
  if (!Array.isArray(value) || !value.every((item) => item && typeof item.invoiceId === 'string' && item.invoiceId
    && Number.isFinite(item.amount) && item.amount > 0)) return false;
  return new Set(value.map((item) => item.invoiceId)).size === value.length
    && allocatedPaymentAmount(value) <= amount + PAYMENT_EPSILON;
}

const invoiceIndexCache = new WeakMap<readonly Payment[], Map<string, Payment[]>>();

export function paymentsByInvoice(payments: readonly Payment[]): ReadonlyMap<string, readonly Payment[]> {
  let index = invoiceIndexCache.get(payments);
  if (index) return index;
  index = new Map();
  for (const payment of payments) {
    const invoiceIds = paymentAllocations(payment).map((item) => item.invoiceId);
    if (payment.returnCredit && !invoiceIds.includes(payment.returnCredit.sourceInvoiceId)) invoiceIds.push(payment.returnCredit.sourceInvoiceId);
    for (const invoiceId of invoiceIds) {
      const group = index.get(invoiceId);
      if (group) group.push(payment);
      else index.set(invoiceId, [payment]);
    }
  }
  invoiceIndexCache.set(payments, index);
  return index;
}
