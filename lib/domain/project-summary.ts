import { projectPurchaseInvoiceAllocation, projectPurchaseReturnAllocation } from '../accounting';
import type { AccountingData } from '../types';
import { invoiceTotal, settledForInvoice } from '../utils';
import { balanceClosureTotals, closedCreditByReceipt } from '../balance-closures';
import { projectInvoicePortion, projectLineOwners } from './project-invoice-lines';
import { unappliedReceiptAmount } from './payment-capacity';

export function projectFinancialSummary(store: Pick<AccountingData, 'invoices' | 'returns' | 'products' | 'stockMovements' | 'moneyTransactions' | 'payments' | 'checks'> & Partial<Pick<AccountingData, 'adjustments' | 'projects'>>, projectId?: string) {
  const owners = projectLineOwners(store.projects ?? []);
  const salePortions = projectId ? store.invoices
    .filter((invoice) => invoice.kind === 'sale' && (invoice.projectId === projectId || owners.has(invoice.id)))
    .map((invoice) => ({ invoice, portion: projectInvoicePortion(invoice, projectId, owners.get(invoice.id)) }))
    .filter(({ portion }) => portion.lines.length > 0) : [];
  const posted = salePortions.filter(({ invoice }) => invoice.status !== 'draft' && invoice.status !== 'void');
  const projectInvoices = posted.map(({ invoice }) => invoice);
  const portionsById = new Map(posted.map(({ invoice, portion }) => [invoice.id, portion]));
  const finalReturns = store.returns.filter((document) => document.status === 'final' && portionsById.has(document.originalInvoiceId));
  const returnsById = new Map(finalReturns.map((document) => [document.id, document]));
  const projectReturns = finalReturns.filter((document) => portionsById.get(document.originalInvoiceId)!.returnRatio(document) > 0);
  const receiptRatios = new Map<string, number>();
  const income = Math.max(0, posted.reduce((sum, { invoice, portion }) => {
    const gross = invoiceTotal(invoice);
    const documents = finalReturns.filter((document) => document.originalInvoiceId === invoice.id);
    const returned = documents.reduce((total, document) => total + document.totalAmount, 0);
    const projectReturned = documents.reduce((total, document) => total + document.totalAmount * portion.returnRatio(document), 0);
    const projectRemaining = Math.max(0, portion.total - projectReturned);
    receiptRatios.set(invoice.id, portion.ratio === 1 ? 1 : gross > returned ? Math.min(1, projectRemaining / (gross - returned)) : 0);
    const returnedTax = gross > 0 ? projectReturned * Number(invoice.tax || 0) / gross : 0;
    return sum + portion.total - portion.tax - projectReturned + returnedTax;
  }, 0));
  const saleCost = store.stockMovements.filter((movement) => movement.sourceType === 'invoice' && movement.sourceKind === 'sale')
    .reduce((sum, movement) => {
      const portion = portionsById.get(movement.sourceId);
      const share = movement.sourceLineId ? Number(!!portion?.lines.some((line) => line.id === movement.sourceLineId)) : portion?.stockRatio(movement.productId) ?? 0;
      return sum - movement.quantity * movement.unitCost * share;
    }, 0);
  const returnedCost = store.stockMovements.filter((movement) => movement.sourceType === 'return' && movement.sourceKind === 'sale-return')
    .reduce((sum, movement) => {
      const document = returnsById.get(movement.sourceId);
      if (!document) return sum;
      const portion = portionsById.get(document.originalInvoiceId)!;
      const originalId = movement.sourceLineId && document.items.find((line) => line.id === movement.sourceLineId)?.originalItemId;
      const share = originalId ? Number(portion.lines.some((line) => line.id === originalId)) : portion.stockRatio(movement.productId, document);
      return sum + movement.quantity * movement.unitCost * share;
    }, 0);
  const costOfGoodsSold = Math.max(0, saleCost - returnedCost);
  const expenses = projectId ? store.moneyTransactions.filter((transaction) => transaction.projectId === projectId && transaction.status === 'final' && transaction.kind === 'expense') : [];
  const purchaseInvoices = projectId ? store.invoices.filter((invoice) => invoice.projectId === projectId && invoice.kind === 'purchase' && invoice.status !== 'draft' && invoice.status !== 'void') : [];
  const purchaseInvoiceIds = new Set(purchaseInvoices.map((invoice) => invoice.id));
  const purchaseReturns = projectId ? store.returns.filter((document) => document.kind === 'purchase-return' && document.status === 'final' && purchaseInvoiceIds.has(document.originalInvoiceId)) : [];
  const purchaseExpense = purchaseInvoices.reduce((sum, invoice) => sum + projectPurchaseInvoiceAllocation(invoice, store.products).service, 0);
  const returnedPurchaseExpense = purchaseReturns.reduce((sum, document) => {
    const invoice = purchaseInvoices.find((item) => item.id === document.originalInvoiceId);
    return invoice ? sum + projectPurchaseReturnAllocation(document, invoice, store.products).service : sum;
  }, 0);
  const purchaseInventory = purchaseInvoices.reduce((sum, invoice) => sum + projectPurchaseInvoiceAllocation(invoice, store.products).product, 0);
  const returnedPurchaseInventory = purchaseReturns.reduce((sum, document) => {
    const invoice = purchaseInvoices.find((item) => item.id === document.originalInvoiceId);
    return invoice ? sum + projectPurchaseReturnAllocation(document, invoice, store.products).product : sum;
  }, 0);
  const materialCost = projectId ? store.stockMovements.filter((movement) => movement.projectId === projectId)
    .reduce((sum, movement) => sum - movement.quantity * movement.unitCost, 0) : 0;
  const cost = expenses.reduce((sum, transaction) => sum + transaction.amount, 0) + Math.max(0, purchaseExpense - returnedPurchaseExpense) + materialCost;
  const inventoryPurchases = Math.max(0, purchaseInventory - returnedPurchaseInventory);
  const closures = balanceClosureTotals((store.adjustments || []).flatMap((item) => {
    const ratio = item.closure && receiptRatios.get(item.closure.invoiceId);
    return ratio ? [{ ...item, amount: item.amount * ratio }] : [];
  }));
  const estimatedProfit = income - cost - costOfGoodsSold - closures.forgiveness - closures['small-difference'] - closures['bad-debt'];
  const received = projectInvoices.reduce((sum, invoice) => sum + settledForInvoice(invoice, store.payments, store.checks) * (receiptRatios.get(invoice.id) ?? 0), 0);
  const closed = closedCreditByReceipt(store.adjustments || []);
  const projectAdvances = projectId ? store.payments.filter((payment) => payment.projectId === projectId).map((payment) => ({
    payment, remaining: unappliedReceiptAmount(payment, store.checks, closed.get(payment.id) ?? 0),
  })) : [];
  return { projectInvoices, projectReturns, salePortions, income, expenses, purchaseInvoices, purchaseReturns, cost, materialCost, costOfGoodsSold, inventoryPurchases, estimatedProfit, received, closures, projectAdvances };
}
