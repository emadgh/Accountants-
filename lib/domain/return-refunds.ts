import type { AccountingData, ReturnDocument } from '../types';
import { invoiceNetDue, paidForInvoice, refundedForInvoice, returnCreditsUsedFrom } from '../utils';
import { PAYMENT_EPSILON } from '../payment-allocations';

export function returnRefundCapacity(document: ReturnDocument, data: Pick<AccountingData, 'invoices' | 'returns' | 'payments' | 'checks'>) {
  const invoice = data.invoices.find((item) => item.id === document.originalInvoiceId);
  if (!invoice || invoice.status === 'void' || invoice.status === 'draft' || document.status !== 'final') return { available: 0, refunded: 0 };
  const refunded = data.payments.filter((payment) => payment.refundOfReturnId === document.id).reduce((sum, payment) => sum + payment.amount, 0);
  const applied = data.payments.filter((payment) => payment.returnCredit?.returnId === document.id).reduce((sum, payment) => sum + payment.amount, 0);
  const remaining = paidForInvoice(invoice, data.payments.filter((payment) => payment.method !== 'return-credit'), data.checks)
    - refundedForInvoice(invoice.id, data.payments) - returnCreditsUsedFrom(invoice.id, data.payments) - invoiceNetDue(invoice, data.returns);
  const available = Math.min(document.totalAmount - refunded - applied, remaining);
  return { refunded, available: available > PAYMENT_EPSILON ? available : 0 };
}
