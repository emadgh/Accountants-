import { ACCOUNTING_COLLECTIONS } from '../accounting-commands';
import type { AccountingData } from '../types';
import { paymentAllocations } from '../payment-allocations';

/** Validate changed records and their dependants while retaining full lookup data. */
export function validationScope(data: AccountingData, previous?: AccountingData) {
  if (!previous) return data;
  const ids = Object.fromEntries(ACCOUNTING_COLLECTIONS.map((key) => {
    const before = new Map((previous[key] as Array<{ id: string }>).map((row) => [row.id, JSON.stringify(row)]));
    const after = data[key] as Array<{ id: string }>;
    const changed = new Set(after.filter((row) => before.get(row.id) !== JSON.stringify(row)).map((row) => row.id));
    const remaining = new Set(after.map((row) => row.id));
    for (const id of before.keys()) if (!remaining.has(id)) changed.add(id);
    return [key, changed];
  })) as Record<typeof ACCOUNTING_COLLECTIONS[number], Set<string>>;
  const allPayments = [...previous.payments, ...data.payments];
  const allReturns = [...previous.returns, ...data.returns];
  for (const payment of allPayments) if (ids.payments.has(payment.id) || (payment.checkId && ids.checks.has(payment.checkId))) {
    ids.payments.add(payment.id);
    if (payment.returnCredit) ids.invoices.add(payment.returnCredit.sourceInvoiceId);
    for (const { invoiceId } of paymentAllocations(payment)) ids.invoices.add(invoiceId);
  }
  for (const document of allReturns) if (ids.returns.has(document.id)) ids.invoices.add(document.originalInvoiceId);
  for (const adjustment of [...previous.adjustments, ...data.adjustments]) {
    if (adjustment.closure && ids.adjustments.has(adjustment.id)) ids.invoices.add(adjustment.closure.invoiceId);
    if (Array.isArray(adjustment.creditClosure?.receipts) && adjustment.creditClosure.receipts.some((share) => share && ids.payments.has(share.paymentId))) {
      ids.adjustments.add(adjustment.id);
    }
  }
  // Catalogue reclassification preserves posting-time kinds; only deletion breaks links.
  for (const invoice of data.invoices) {
    const removedCustomer = ids.customers.has(invoice.customerId) && !data.customers.some((row) => row.id === invoice.customerId);
    const affectedProduct = invoice.items.some((line) => line.productId && ids.products.has(line.productId)
      && !data.products.some((row) => row.id === line.productId));
    if (removedCustomer || affectedProduct || (invoice.projectId && ids.projects.has(invoice.projectId) && !data.projects.some((row) => row.id === invoice.projectId))) ids.invoices.add(invoice.id);
  }
  for (const payment of allPayments) if ((payment.returnCredit && ids.invoices.has(payment.returnCredit.sourceInvoiceId))
    || paymentAllocations(payment).some(({ invoiceId }) => ids.invoices.has(invoiceId))) ids.payments.add(payment.id);
  for (const document of allReturns) if (ids.invoices.has(document.originalInvoiceId)) ids.returns.add(document.id);
  for (const entry of data.journalEntries) {
    const source = entry.sourceType === 'invoice' ? ids.invoices : entry.sourceType === 'return' ? ids.returns
      : entry.sourceType === 'payment' ? ids.payments : entry.sourceType === 'money-transaction' ? ids.moneyTransactions
        : entry.sourceType === 'system' ? ids.adjustments : undefined;
    if (source?.has(entry.sourceId) || entry.lines.some((line) => ids.accounts.has(line.accountId) && !data.accounts.some((account) => account.id === line.accountId))) ids.journalEntries.add(entry.id);
  }
  for (const movement of data.stockMovements) if ((ids.products.has(movement.productId) && !data.products.some((row) => row.id === movement.productId))
    || (movement.projectId && ids.projects.has(movement.projectId) && !data.projects.some((row) => row.id === movement.projectId))
    || (movement.sourceType === 'invoice' && ids.invoices.has(movement.sourceId))
    || (movement.sourceType === 'return' && ids.returns.has(movement.sourceId))) ids.stockMovements.add(movement.id);
  for (const project of data.projects) if ((ids.customers.has(project.customerId) && !data.customers.some((row) => row.id === project.customerId))
    || project.milestones?.some((item) => item.invoiceId && ids.invoices.has(item.invoiceId))
    || (Array.isArray(project.invoiceAllocations) && project.invoiceAllocations.some((item) => item && ids.invoices.has(item.invoiceId)))) ids.projects.add(project.id);
  for (const quote of data.quotes) if (ids.customers.has(quote.customerId) && !data.customers.some((row) => row.id === quote.customerId)
    || (quote.projectId && ids.projects.has(quote.projectId) && !data.projects.some((row) => row.id === quote.projectId))
    || quote.items.some((item) => item.productId && ids.products.has(item.productId) && !data.products.some((row) => row.id === item.productId))) ids.quotes.add(quote.id);
  for (const payment of data.payments) if (ids.customers.has(payment.customerId) && !data.customers.some((row) => row.id === payment.customerId)) ids.payments.add(payment.id);
  for (const payment of data.payments) if ((payment.openingAllocation || payment.method === 'opening-credit') && ids.customers.has(payment.customerId)) ids.payments.add(payment.id);
  for (const payment of data.payments) if (payment.settlementAccountId && ids.accounts.has(payment.settlementAccountId)) ids.payments.add(payment.id);
  for (const payment of data.payments) if (payment.projectId && ids.projects.has(payment.projectId)
    && !data.projects.some((item) => item.id === payment.projectId && item.customerId === payment.customerId)) ids.payments.add(payment.id);
  for (const attachment of data.attachments) if (ids.projects.has(attachment.projectId) && !data.projects.some((row) => row.id === attachment.projectId)) ids.attachments.add(attachment.id);
  return { ...data, ...Object.fromEntries(ACCOUNTING_COLLECTIONS.map((key) => [key, (data[key] as Array<{ id: string }>).filter((row) => ids[key].has(row.id))])) } as AccountingData;
}
