import { describe, expect, it } from 'vitest';
import { createEmptyAccountingData, createSeedData } from '../lib/data';
import { createAccountingBackup, parseAccountingBackup } from '../lib/backup';
import { nextRecurringDate } from '../lib/domain/recurring-transactions';
import { normalizeAccountingData } from '../lib/domain/shared';
import { executeDomainOperation } from '../lib/domain/engine';
import { paymentCapacity, eligiblePaymentChecks } from '../lib/domain/payment-capacity';
import { projectFinancialSummary } from '../lib/domain/project-summary';
import { invoiceRelatedProjects } from '../lib/domain/project-invoice-lines';
import { projectPurchaseInvoiceAllocation } from '../lib/accounting';
import { productKindForInvoice } from '../lib/domain/product-kind';
import { documentList } from '../lib/domain/document-list';
import { validateAccountingData, validateAccountingTransition } from '../lib/accounting-validation';
import { getReceivableDueItems, receivableAgingByCustomer } from '../lib/receivables';
import { customerReceiptEvents, invoiceAmountForProduct, returnAmountForProduct } from '../lib/domain/report-calculations';
import { financialStatements } from '../lib/domain/financial-statements';
import { retailWalkInCustomer } from '../lib/domain/retail-customer';
import { returnRefundCapacity } from '../lib/domain/return-refunds';
import { customerNetBalance } from '../lib/utils';
import { bankReconciliationPosition } from '../lib/domain/bank-reconciliation';
import { readBankStatementCsv, suggestBankMatches } from '../lib/domain/bank-statement-csv';
import { formatDocumentNumber, normalizeStoredDate } from '../lib/standards';
import { documentsAliasHref } from '../lib/document-routes';
import { buildViewHref, getViewForPathname, invoiceReturnHref, projectHref } from '../components/app-routes';
import type { CheckRecord, Invoice, Payment, Project, ReturnDocument } from '../lib/types';

function fixture() {
  const data = createEmptyAccountingData();
  data.customers.push({ id: 'customer', code: 'C1', name: 'مشتری', kind: 'customer', status: 'active', phone: '', address: '', nationalId: '', economicCode: '', postalCode: '', openingBalance: 0 });
  data.products.push({ id: 'product', code: 'P1', name: 'کالا', kind: 'product', unit: 'عدد', stock: 10, minStock: 0, salePrice: 100, buyPrice: 20, averageCost: 20 });
  const invoice: Invoice = { id: 'invoice', number: '300001', kind: 'sale', status: 'draft', businessProfileId: 'business_default', templateId: 'classic', paperSize: 'A4', date: '2026-01-01', dueDate: '2026-12-01', customerId: 'customer', customerName: 'مشتری', customerPhone: '', customerAddress: '', items: [{ id: 'line', productId: 'product', description: 'کالا', unit: 'عدد', qty: 2, unitPrice: 100, discount: 0 }], discount: 0, tax: 0, shipping: 0, notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  return { data: normalizeAccountingData(data), invoice };
}
const filters = { q: '', status: 'all', from: '', to: '', customerId: '', projectId: '', balance: 'all' };

describe('shared accounting domain', () => {
  it('attributes invoice and return totals using the original line discounts', () => {
    const { invoice } = fixture();
    const first = { ...invoice.items[0], productId: 'free-service', qty: 1, unitPrice: 100_000, discount: 100_000 };
    const second = { ...first, id: 'second', productId: 'paid-service', discount: 0 };
    const sale = { ...invoice, items: [first, second], discount: 10_000, tax: 5_000, shipping: 0 };
    expect(invoiceAmountForProduct(sale, 'free-service')).toBe(0);
    expect(invoiceAmountForProduct(sale, 'paid-service')).toBe(95_000);
    const document = { totalAmount: 95_000, items: sale.items.map((item) => ({ ...item, originalItemId: item.id })) };
    expect(returnAmountForProduct(document, 'free-service', sale)).toBe(0);
    expect(returnAmountForProduct(document, 'paid-service', sale)).toBe(95_000);
  });

  it('counts project advances once and uses check events, while excluding supplier refunds and non-cash credits', () => {
    const payment: Payment = { id: 'advance', documentNumber: 'R-1', customerId: 'c1', date: '2026-01-01', direction: 'receipt',
      amount: 100, method: 'cash', projectId: 'project', allocations: [{ invoiceId: 'one', amount: 40 }, { invoiceId: 'two', amount: 20 }] };
    const check: CheckRecord = { id: 'check', documentNumber: 'C-1', customerId: 'c1', direction: 'received', amount: 20, dueDate: '2026-01-05',
      number: '1', bank: '', owner: '', status: 'bounced', statusHistory: [{ date: '2026-01-01', status: 'pending' },
        { date: '2026-01-09', status: 'cleared' }, { date: '2026-02-01', status: 'bounced' }] };
    const payments: Payment[] = [payment,
      { ...payment, id: 'supplier-refund', customerId: 'supplier', refundOfReturnId: 'return' },
      { ...payment, id: 'opening-credit', method: 'opening-credit' },
      { ...payment, id: 'return-credit', method: 'return-credit' },
      { ...payment, id: 'check-receipt', method: 'check', amount: 20, checkId: check.id },
      { ...payment, id: 'pending-receipt', method: 'check', checkId: 'pending' },
      { ...payment, id: 'future', date: '2026-03-01' },
    ];
    const checks: CheckRecord[] = [check, { ...check, id: 'pending', status: 'pending', statusHistory: undefined }];
    const january = customerReceiptEvents(payments, checks, '', '2026-01-31');
    expect([...january.keys()]).toEqual(['c1']);
    expect(january.get('c1')?.map(({ amount, date }) => [date, amount])).toEqual([['2026-01-01', 100], ['2026-01-09', 20]]);
    expect(customerReceiptEvents(payments, checks, '2026-02-01', '2026-02-28').get('c1')?.map(({ amount }) => amount)).toEqual([-20]);
  });

  it('groups outstanding receivables by customer at aging boundaries', () => {
    const rows = [
      ...['2026-04-02', '2026-04-01', '2026-03-31', '2026-03-02', '2026-03-01', '2026-01-31', '2026-01-30', '']
        .map((dueKey) => ({ customerId: 'c1', dueKey, amount: 1 })),
      { customerId: 'c2', dueKey: '', amount: 23 },
    ];
    expect(receivableAgingByCustomer(rows, '2026-04-01')).toEqual([
      { customerId: 'c1', due: 2, overdue30: 2, overdue60: 2, overdueOlder: 1, undated: 1 },
      { customerId: 'c2', due: 0, overdue30: 0, overdue60: 0, overdueOlder: 0, undated: 23 },
    ]);
  });
  it('links an approved project milestone when the invoice posts and rejects a second invoice', () => {
    const { data, invoice } = fixture();
    const stage = { id: 'phase', title: 'تحویل سایت', billingAmount: 200 };
    const project: Project = { id: 'design', customerId: invoice.customerId, title: 'طراحی', status: 'in-progress', agreedAmount: 200, costBudget: 50, notes: '', createdAt: invoice.date, updatedAt: invoice.date, milestones: [stage] };
    data.projects.push(project);
    const draft = { ...invoice, projectId: project.id, projectMilestoneId: stage.id };
    expect(executeDomainOperation(data, 'finalizeInvoice', [draft]).result).toMatchObject({ ok: false });
    project.milestones = [{ ...stage, approvedAt: invoice.date }];
    const posted = executeDomainOperation(data, 'finalizeInvoice', [draft]);
    expect(posted.result).toMatchObject({ ok: true });
    expect(posted.data.projects[0].milestones?.[0].invoiceId).toBe(invoice.id);
    expect(validateAccountingData(posted.data, data)).toEqual({ ok: true });
    const another = { ...draft, id: 'duplicate-phase-invoice', number: 'S-DUPLICATE' };
    expect(executeDomainOperation(posted.data, 'finalizeInvoice', [another]).result).toMatchObject({ ok: false });
  });
  it('keeps project advances separate from revenue and counts them once after settlement', () => {
    const { data, invoice } = fixture();
    const project: Project = { id: 'website', customerId: invoice.customerId, title: 'وب‌سایت', status: 'in-progress', agreedAmount: 200, notes: '', createdAt: invoice.date, updatedAt: invoice.date };
    data.projects.push(project);
    const receipt: Payment = { id: 'advance', documentNumber: 'R-ADVANCE', customerId: invoice.customerId, projectId: project.id,
      direction: 'receipt', method: 'cash', amount: 75, date: invoice.date };
    const received = executeDomainOperation(data, 'addPayment', [receipt]);
    expect(received.result).toMatchObject({ ok: true });
    expect(projectFinancialSummary(received.data, project.id)).toMatchObject({ income: 0, received: 0, projectAdvances: [{ remaining: 75 }] });
    const posted = executeDomainOperation(received.data, 'finalizeInvoice', [{ ...invoice, projectId: project.id }]).data;
    const allocated = executeDomainOperation(posted, 'allocatePayment', [receipt.id, [{ invoiceId: invoice.id, amount: 75 }]]);
    expect(allocated.result).toMatchObject({ ok: true });
    expect(validateAccountingData(allocated.data, posted)).toEqual({ ok: true });
    expect(projectFinancialSummary(allocated.data, project.id)).toMatchObject({ income: 200, received: 75, projectAdvances: [{ remaining: 0 }] });
    expect(allocated.data.journalEntries).toEqual(posted.journalEntries);
  });
  it('posts one due occurrence at a time and advances the template without duplicate journal entries', () => {
    const { data } = fixture();
    const template = { id: 'template', nextDate: '2026-01-01', intervalDays: 30, paused: false,
      transaction: { kind: 'expense', amount: 25, description: 'اجاره', settlementAccountId: 'acct_cash', categoryAccountId: 'acct_general_expense' } };
    const added = executeDomainOperation(data, 'addRecurringTransaction', [template]);
    expect(added.result).toMatchObject({ ok: true });
    expect(added.data.moneyTransactions).toHaveLength(0);
    const posted = executeDomainOperation(added.data, 'postRecurringTransaction', [template.id, template.nextDate]);
    expect(posted.result).toMatchObject({ ok: true });
    expect(posted.data.moneyTransactions).toHaveLength(1);
    expect(posted.data.settings.recurringTransactions?.[0].nextDate).toBe('2026-01-31');
    expect(validateAccountingData(posted.data, added.data)).toEqual({ ok: true });
    expect(executeDomainOperation(posted.data, 'postRecurringTransaction', [template.id, template.nextDate]).result).toMatchObject({ ok: false });
  });
  it('uses the requested Jalali day, clamps short months and restores the requested day in the next month', async () => {
    const { data } = fixture();
    const date = normalizeStoredDate;
    const schedule = { jalaliMonthDay: 31 };
    expect(nextRecurringDate(date('1404/06/31'), schedule)).toBe(date('1404/07/30'));
    expect(nextRecurringDate(date('1404/11/30'), schedule)).toBe(date('1404/12/29'));
    expect(nextRecurringDate(date('1403/11/30'), schedule)).toBe(date('1403/12/30'));
    expect(nextRecurringDate(date('1404/12/29'), schedule)).toBe(date('1405/01/31'));
    const template = { id: 'monthly', ...schedule, nextDate: date('1404/06/31'), paused: false,
      transaction: { kind: 'expense', amount: 25, description: 'اجاره', settlementAccountId: 'acct_cash', categoryAccountId: 'acct_general_expense' } };
    for (const invalid of [{ ...template, jalaliMonthDay: 32 }, { ...template, intervalDays: 30 }]) {
      expect(executeDomainOperation(data, 'addRecurringTransaction', [invalid]).result).toMatchObject({ ok: false });
    }
    const added = executeDomainOperation(data, 'addRecurringTransaction', [template]);
    expect(added.result).toMatchObject({ ok: true });
    const posted = executeDomainOperation(added.data, 'postRecurringTransaction', [template.id, template.nextDate]);
    expect(posted.result).toMatchObject({ ok: true });
    expect(posted.data.moneyTransactions).toHaveLength(1);
    const backup = await parseAccountingBackup(await createAccountingBackup(posted.data));
    expect(backup.data.settings.recurringTransactions?.[0]).toMatchObject({ jalaliMonthDay: 31, nextDate: date('1404/07/30') });
    expect(validateAccountingData(backup.data)).toEqual({ ok: true });
  });
  it('closes a register against cash journals, preserves differences and can reverse a closing', () => {
    const { data, invoice } = fixture();
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice]);
    const paid = executeDomainOperation(posted.data, 'addPayment', [{
      id: 'receipt-for-close', documentNumber: 'R-CLOSE', invoiceId: invoice.id, customerId: invoice.customerId,
      direction: 'receipt', date: invoice.date, method: 'cash', amount: 50,
    }]);
    expect(paid.result).toMatchObject({ ok: true });
    const input = { date: invoice.date, cashAccountId: 'acct_cash', cardAccountId: 'acct_bank', countedCash: 48, countedCard: 0, note: '' };
    expect(executeDomainOperation(paid.data, 'closeRegister', [input]).result).toMatchObject({ ok: false });
    const closed = executeDomainOperation(paid.data, 'closeRegister', [{ ...input, note: 'اختلاف شمارش' }]);
    expect(closed.result).toMatchObject({ ok: true });
    const record = closed.data.settings.registerClosings?.[0];
    expect(record).toMatchObject({ expectedCash: 50, countedCash: 48, expectedCard: 0 });
    expect(closed.data.journalEntries).toEqual(paid.data.journalEntries);
    expect(validateAccountingData(closed.data, paid.data)).toEqual({ ok: true });
    expect(executeDomainOperation(closed.data, 'closeRegister', [input]).result).toMatchObject({ ok: false });
    expect(executeDomainOperation(closed.data, 'reverseRegisterClosing', [record?.id, 'شمارش دوباره']).data.settings.registerClosings?.[0].voidReason).toBe('شمارش دوباره');
  });
  it('charges only consumed materials to a project and returns unused stock at the original cost', () => {
    const { data, invoice } = fixture();
    const project = { id: 'build', customerId: invoice.customerId, title: 'ساخت', status: 'in-progress' as const, agreedAmount: 0, notes: '', createdAt: invoice.date, updatedAt: invoice.date };
    data.projects.push(project);
    const input = { productId: 'product', quantity: 3, date: invoice.date, note: 'مصرف در پروژه' };
    const consumed = executeDomainOperation(data, 'postProjectMaterial', [project.id, input]);
    expect(consumed.result).toMatchObject({ ok: true });
    expect(validateAccountingData(consumed.data, data)).toEqual({ ok: true });
    expect(validateAccountingTransition(data, consumed.data)).toEqual({ ok: true });
    expect(consumed.data.products[0].stock).toBe(7);
    expect(projectFinancialSummary(consumed.data, project.id)).toMatchObject({ materialCost: 60, cost: 60, estimatedProfit: -60 });
    const movement = consumed.data.stockMovements.at(-1)!;
    const returned = executeDomainOperation(consumed.data, 'postProjectMaterial', [project.id, { ...input, quantity: 1, returnFromMovementId: movement.id, note: 'برگشت اضافه' }]);
    expect(returned.result).toMatchObject({ ok: true });
    expect(validateAccountingData(returned.data, consumed.data)).toEqual({ ok: true });
    expect(returned.data.products[0].stock).toBe(8);
    expect(projectFinancialSummary(returned.data, project.id)).toMatchObject({ materialCost: 40, cost: 40, estimatedProfit: -40 });
    expect(executeDomainOperation(returned.data, 'postProjectMaterial', [project.id, { ...input, returnFromMovementId: movement.id }]).result).toMatchObject({ ok: false });
  });
  it('uses the selected bank, records transfer without income, and reconciles matching statement lines', () => {
    const { data, invoice } = fixture();
    const bank = { id: 'alternate-bank', code: '1110', name: 'بانک دوم', type: 'asset' as const, normalBalance: 'debit' as const, settlementKind: 'bank' as const, active: true };
    const added = executeDomainOperation(data, 'upsertAccount', [bank]).data;
    const posted = executeDomainOperation(added, 'finalizeInvoice', [invoice]).data;
    const received = executeDomainOperation(posted, 'addPayment', [{
      id: 'bank-receipt', documentNumber: 'R-BANK', invoiceId: invoice.id, customerId: invoice.customerId, direction: 'receipt',
      method: 'card', amount: 200, date: invoice.date, settlementAccountId: bank.id,
    }]);
    expect(received.result).toMatchObject({ ok: true });
    const transfer = executeDomainOperation(received.data, 'addMoneyTransaction', [{
      id: 'transfer', kind: 'transfer', amount: 50, settlementAccountId: bank.id, categoryAccountId: 'acct_cash',
      date: '2026-01-02', description: 'انتقال به صندوق',
    }]);
    expect(transfer.result).toMatchObject({ ok: true });
    expect(validateAccountingData(transfer.data, received.data)).toEqual({ ok: true });
    expect(financialStatements(transfer.data.accounts, transfer.data.journalEntries, '', '2026-01-02').periodRevenue).toBe(200);
    const position = bankReconciliationPosition([], transfer.data.journalEntries, bank.id, '2026-01-31');
    const csv = readBankStatementCsv('\uFEFFdate,amount\r\n2026-01-01,"۲۰۰"\r\n2026-01-02,-50\r\n');
    const lineKeys = suggestBankMatches(csv, position.candidates);
    expect(lineKeys).toHaveLength(2);
    expect(suggestBankMatches([...csv, csv[0]], position.candidates)).toHaveLength(1);
    const request = { accountId: bank.id, through: '2026-01-31', closingBalance: 150, lineKeys };
    expect(executeDomainOperation(transfer.data, 'reconcileBank', [{ ...request, closingBalance: 151 }]).result).toMatchObject({ ok: false });
    const reconciled = executeDomainOperation(transfer.data, 'reconcileBank', [request]);
    expect(reconciled.result).toMatchObject({ ok: true });
    expect(reconciled.data.journalEntries).toEqual(transfer.data.journalEntries);
    expect(validateAccountingData(reconciled.data, transfer.data)).toEqual({ ok: true });
    const record = reconciled.data.settings.bankReconciliations![0];
    expect(bankReconciliationPosition([record], transfer.data.journalEntries, bank.id, request.through)).toMatchObject({ opening: 150, candidates: [] });
    const reversed = executeDomainOperation(reconciled.data, 'reverseBankReconciliation', [record.id, 'اصلاح مرجع']);
    expect(reversed.result).toMatchObject({ ok: true });
    expect(validateAccountingData(reversed.data, reconciled.data)).toEqual({ ok: true });
  });
  it('uses the same purchase cost in journals and inventory and separates sales components', () => {
    const { data, invoice } = fixture();
    const purchase = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, kind: 'purchase', discount: 30, shipping: 10, tax: 18 }]).data;
    expect(purchase.invoices[0].postingVersion).toBe(2);
    const stock = purchase.stockMovements.find((movement) => movement.sourceId === invoice.id)!;
    expect(stock.unitCost).toBe(90);
    const keyed = (state: typeof data, entries: typeof data.journalEntries) => Object.fromEntries(entries.flatMap(({ lines }) => lines)
      .map((line) => [state.accounts.find((account) => account.id === line.accountId)?.systemKey, line.debit - line.credit]));
    expect(keyed(purchase, purchase.journalEntries.filter((entry) => entry.sourceId === invoice.id))).toMatchObject({
      'inventory': 180, 'purchase-tax': 18, 'accounts-payable': -198,
    });
    const sale = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, tax: 20, shipping: 10, items: [
      ...invoice.items, { ...invoice.items[0], id: 'installment-financing-' + invoice.id, productId: undefined, qty: 1, unitPrice: 15 },
    ] }]).data;
    expect(keyed(sale, sale.journalEntries.filter((entry) => entry.sourceId === invoice.id))).toMatchObject({
      'accounts-receivable': 245, 'sales-revenue': -200, 'sale-tax': -20, 'shipping-revenue': -10, 'installment-income': -15,
    });
  });

  it('keeps purchase return stock value aligned and receives and restores a supplier refund against payables', async () => {
    const { data, invoice } = fixture();
    const purchase: Invoice = { ...invoice, kind: 'purchase', discount: 30, shipping: 10, tax: 18 };
    const posted = executeDomainOperation(data, 'finalizeInvoice', [purchase]).data;
    const paid = executeDomainOperation(posted, 'addPayment', [{
      id: 'vendor-payment', documentNumber: 'PY-1', invoiceId: purchase.id, customerId: purchase.customerId,
      direction: 'payment', method: 'cash', amount: 198, date: purchase.date,
    }]);
    expect(paid.result).toMatchObject({ ok: true });
    const document: ReturnDocument = {
      id: 'vendor-return', number: 'RP-1', status: 'draft', kind: 'purchase-return', originalInvoiceId: purchase.id,
      originalInvoiceNumber: purchase.number, customerId: purchase.customerId, customerName: purchase.customerName, date: '2026-01-02',
      items: [{ ...purchase.items[0], id: 'vendor-return-line', originalItemId: 'line', qty: 1 }],
      totalAmount: 0, notes: '', createdAt: purchase.date, updatedAt: purchase.date,
    };
    const returned = executeDomainOperation(paid.data, 'finalizeReturn', [document]);
    expect(returned.result).toMatchObject({ ok: true });
    const movement = returned.data.stockMovements.find((item) => item.sourceId === document.id);
    expect(movement?.unitCost).toBeCloseTo(380 / 12);
    const inventoryLine = returned.data.journalEntries.find((item) => item.sourceId === document.id)?.lines
      .find((line) => line.accountId === 'acct_inventory');
    expect(inventoryLine?.credit).toBeCloseTo(380 / 12);
    const refunded = executeDomainOperation(returned.data, 'refundReturn', [document.id, { method: 'cash', amount: 99, date: document.date }]);
    expect(refunded.result).toMatchObject({ ok: true });
    expect(validateAccountingData(refunded.data, returned.data)).toEqual({ ok: true });
    expect(refunded.data.payments[0].direction).toBe('receipt');
    expect(normalizeAccountingData(refunded.data).payments[0].direction).toBe('receipt');
    const restored = await parseAccountingBackup(await createAccountingBackup(refunded.data));
    expect(restored.data.payments[0].direction).toBe('receipt');
    expect(validateAccountingData(restored.data)).toEqual({ ok: true });
  });

  it('records and restores a return refund without changing the original receipt', async () => {
    const { data, invoice } = fixture();
    const posted = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, tax: 20 }]).data;
    const receipt: Payment = { id: 'paid', documentNumber: 'R-PAID', invoiceId: invoice.id, customerId: invoice.customerId,
      direction: 'receipt', method: 'cash', amount: 220, date: invoice.date };
    const paid = executeDomainOperation(posted, 'addPayment', [receipt]).data;
    const document: ReturnDocument = {
      id: 'ret', number: 'RS-REFUND', kind: 'sale-return', status: 'draft', originalInvoiceId: invoice.id, originalInvoiceNumber: invoice.number,
      customerId: invoice.customerId, customerName: invoice.customerName, date: '2026-01-02', items: [{ ...invoice.items[0], id: 'ret-line', originalItemId: 'line', qty: 1 }],
      totalAmount: 0, notes: '', createdAt: invoice.date, updatedAt: invoice.date,
    };
    const returned = executeDomainOperation(paid, 'finalizeReturn', [document]).data;
    expect(validateAccountingData(returned, paid)).toEqual({ ok: true });
    const saved = returned.returns[0];
    expect(returnRefundCapacity(saved, returned).available).toBe(110);
    const net = (state: typeof data) => customerNetBalance(invoice.customerId, state.invoices, state.payments, state.checks, state.adjustments, 0, state.returns);
    expect(net(returned)).toBe(-110);
    const target = { ...invoice, id: 'target-invoice', number: 'S-TARGET', date: saved.date,
      items: [{ ...invoice.items[0], id: 'target-line', productId: undefined, qty: 1, unitPrice: 70 }] };
    const targetPosted = executeDomainOperation(returned, 'finalizeInvoice', [target]).data;
    const appliedResult = executeDomainOperation(targetPosted, 'applyReturnCredit', [saved.id, target.id, 70]);
    expect(appliedResult.result).toMatchObject({ ok: true });
    const applied = appliedResult.data;
    expect(applied.invoices.find((item) => item.id === target.id)?.status).toBe('settled');
    expect(applied.journalEntries).toEqual(targetPosted.journalEntries);
    expect(net(applied)).toBe(net(targetPosted));
    expect(returnRefundCapacity(saved, applied).available).toBe(40);
    expect(validateAccountingData(applied, targetPosted)).toEqual({ ok: true });
    expect(validateAccountingData(applied)).toEqual({ ok: true });
    expect(validateAccountingTransition(targetPosted, applied)).toEqual({ ok: true });
    const reverted = executeDomainOperation(applied, 'deletePayment', [applied.payments[0].id, 'اصلاح تخصیص']).data;
    expect(paymentCapacity(reverted.invoices.find((item) => item.id === target.id)!, reverted).outstanding).toBe(70);
    expect(returnRefundCapacity(saved, reverted).available).toBe(110);
    expect(validateAccountingData(reverted, applied)).toEqual({ ok: true });
    const refunded = executeDomainOperation(returned, 'refundReturn', [saved.id, { method: 'card', amount: 110, date: saved.date }]);
    expect(refunded.result).toMatchObject({ ok: true });
    expect(validateAccountingData(refunded.data, returned)).toEqual({ ok: true });
    expect(validateAccountingTransition(returned, refunded.data)).toEqual({ ok: true });
    expect(refunded.data.payments).toContainEqual(receipt);
    expect(net(refunded.data)).toBe(0);
    expect(returnRefundCapacity(saved, refunded.data)).toEqual({ refunded: 110, available: 0 });
    expect(paymentCapacity(refunded.data.invoices[0], refunded.data).outstanding).toBe(0);
    expect(executeDomainOperation(refunded.data, 'voidReturn', [saved.id, 'نیاز به اصلاح']).result).toMatchObject({ ok: false });
    const restored = await parseAccountingBackup(await createAccountingBackup(refunded.data));
    expect(restored.data.payments).toEqual(refunded.data.payments);
    expect(validateAccountingData(restored.data)).toEqual({ ok: true });
  });
  it('posts the walk-in customer, sale and mixed receipt together', () => {
    const { data, invoice } = fixture();
    const sale = { ...invoice, number: formatDocumentNumber(data.settings.numbering.sale), customerId: retailWalkInCustomer.id, customerName: retailWalkInCustomer.name };
    const sequence = data.settings.numbering.receipt;
    const receipt: Payment = { id: 'walk-in-cash', documentNumber: formatDocumentNumber(sequence),
      invoiceId: sale.id, customerId: sale.customerId, direction: 'receipt', method: 'cash', amount: 80, date: sale.date };
    const card: Payment = { ...receipt, id: 'walk-in-card', documentNumber: formatDocumentNumber({ ...sequence, next: sequence.next + 1 }), method: 'card', amount: 120 };
    const underpaid = executeDomainOperation(data, 'finalizeInvoiceWithPayment', [sale, [receipt, { ...card, amount: 119 }]]);
    expect(underpaid.result).toMatchObject({ ok: false });
    expect(underpaid.data).toEqual(data);
    const posted = executeDomainOperation(data, 'finalizeInvoiceWithPayment', [sale, [receipt, card]]);
    expect(posted.result).toMatchObject({ ok: true, invoice: { status: 'settled' } });
    expect(posted.data.customers).toContainEqual(retailWalkInCustomer);
    expect(posted.data.payments).toEqual([receipt, card]);
    expect(posted.data.products[0].stock).toBe(8);
    expect(posted.data.settings.numbering.receipt.next).toBe(sequence.next + 2);
    expect(validateAccountingData(posted.data, data)).toEqual({ ok: true });
    expect(validateAccountingTransition(data, posted.data)).toEqual({ ok: true });
  });
  it('separates opening totals and period profit in the financial statements', () => {
    const { data, invoice } = fixture();
    const sale = executeDomainOperation(data, 'finalizeInvoice', [invoice]).data;
    const january = financialStatements(sale.accounts, sale.journalEntries, '2026-01-01', '2026-01-31');
    expect(january).toMatchObject({ periodRevenue: 200, periodExpense: 40, profit: 160, unclosedResult: 160 });
    expect(january.assets).toBe(january.liabilities + january.equity + january.unclosedResult);
    const february = financialStatements(sale.accounts, sale.journalEntries, '2026-02-01', '2026-02-28');
    expect(february).toMatchObject({ periodRevenue: 0, periodExpense: 0, profit: 0, unclosedResult: 160 });
    expect(february.rows.find(({ account }) => account.systemKey === 'accounts-receivable')).toMatchObject({ opening: 200, debit: 0, credit: 0, closing: 200 });
  });
  it('attributes only selected rows of a settled invoice to a project', () => {
    const { data, invoice } = fixture();
    const design = { id: 'design', customerId: invoice.customerId, title: 'طراحی', status: 'in-progress' as const, agreedAmount: 0, notes: '', createdAt: invoice.date, updatedAt: invoice.date };
    const site = { ...design, id: 'site', title: 'سایت' };
    data.projects.push(design, site);
    const mixed = { ...invoice, projectId: design.id, discount: 30, tax: 27,
      items: [{ ...invoice.items[0], id: 'design-line', productId: undefined, description: 'طراحی' },
        { ...invoice.items[0], id: 'site-line', productId: undefined, description: 'سایت', qty: 1 }] };
    const posted = executeDomainOperation(data, 'finalizeInvoice', [mixed]).data;
    const settled = executeDomainOperation(posted, 'addPayment', [{
      id: 'receipt', documentNumber: 'R-1', invoiceId: invoice.id, customerId: invoice.customerId,
      direction: 'receipt', method: 'cash', amount: 297, date: invoice.date,
    }]).data;
    expect(settled.invoices[0].status).toBe('settled');
    const next = structuredClone(settled);
    next.projects.find((item) => item.id === site.id)!.invoiceAllocations = [{ invoiceId: invoice.id, lineIds: ['site-line'] }];
    expect(validateAccountingData(next, settled)).toEqual({ ok: true });
    expect(validateAccountingTransition(settled, next)).toEqual({ ok: true });
    expect(next.journalEntries).toEqual(settled.journalEntries);
    expect(projectFinancialSummary(next, site.id)).toMatchObject({ income: 90, received: 99 });
    expect(projectFinancialSummary(next, design.id)).toMatchObject({ income: 180, received: 198 });
    expect(documentList(next, 'sale', { ...filters, projectId: site.id }, invoice.date)).toHaveLength(1);
    expect(invoiceRelatedProjects(next.invoices[0], next.projects).map(({ project, lineCount }) => [project.id, lineCount]))
      .toEqual([[design.id, 1], [site.id, 1]]);
    expect(invoiceRelatedProjects({ ...next.invoices[0], projectId: undefined }, next.projects))
      .toMatchObject([{ project: { id: site.id }, lineCount: 1 }]);
    const invalid = structuredClone(next);
    invalid.projects.find((item) => item.id === design.id)!.invoiceAllocations = [{ invoiceId: invoice.id, lineIds: ['site-line'] }];
    expect(validateAccountingData(invalid, next).ok).toBe(false);
  });

  it('sets a purchase due date without reposting its financial or inventory entries', () => {
    const { data, invoice } = fixture();
    const posted = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, kind: 'purchase', dueDate: undefined }]).data;
    const change = executeDomainOperation(posted, 'setPurchaseDueDate', [invoice.id, '2026-02-01']);
    expect(change.result).toMatchObject({ ok: true });
    expect(change.data.journalEntries).toEqual(posted.journalEntries);
    expect(change.data.stockMovements).toEqual(posted.stockMovements);
    expect(validateAccountingData(change.data, posted)).toEqual({ ok: true });
    expect(validateAccountingTransition(posted, change.data)).toEqual({ ok: true });
    expect(getReceivableDueItems(change.data.invoices, [], [], [], [], 'purchase')).toMatchObject([{ dueDate: '2026-02-01', amount: 200 }]);
  });

  it('reclassifies legacy products without revalidating or modifying settled invoices', () => {
    const { data, invoice } = fixture();
    data.products[0].stock = -93;
    data.invoices.push({ ...invoice, status: 'settled', items: [{ ...invoice.items[0], qty: 0 }] });
    const before = structuredClone(data);
    const changed = executeDomainOperation(data, 'upsertProduct', [{ ...data.products[0], kind: 'service', invoiceKinds: { invoice: 'service' } }]);
    expect(changed.result).toMatchObject({ ok: true });
    expect(validateAccountingData(changed.data, data)).toMatchObject({ ok: true });
    expect(validateAccountingData(changed.data).ok).toBe(false);
    expect(changed.data.products[0]).toMatchObject({ kind: 'service', stock: -93, invoiceKinds: { invoice: 'product' } });
    for (const key of ['invoices', 'payments', 'stockMovements', 'journalEntries'] as const) expect(changed.data[key]).toEqual(before[key]);
    // Future service sales are independent of the imported historical stock balance.
    const fresh = { ...invoice, id: 'new-invoice', number: '300002' };
    const posted = executeDomainOperation(changed.data, 'finalizeInvoice', [fresh]);
    expect(posted.result).toMatchObject({ ok: true });
    expect(validateAccountingData(posted.data, changed.data)).toMatchObject({ ok: true });
    expect(posted.data.stockMovements).toEqual(before.stockMovements);
    expect(posted.data.products[0].stock).toBe(-93);
  });

  it('preserves historical purchases, returns and service invoices across repeated reclassification', () => {
    const { data, invoice } = fixture();
    const purchase = { ...invoice, kind: 'purchase' as const };
    const posted = executeDomainOperation(data, 'finalizeInvoice', [purchase]).data;
    const before = projectPurchaseInvoiceAllocation(posted.invoices[0], posted.products);
    const changed = executeDomainOperation(posted, 'upsertProduct', [{ ...posted.products[0], kind: 'service' }]).data;
    expect(projectPurchaseInvoiceAllocation(changed.invoices[0], changed.products)).toEqual(before);
    expect(validateAccountingData(changed)).toMatchObject({ ok: true });
    const returned = executeDomainOperation(changed, 'finalizeReturn', [{ id: 'return', number: 'RET1', kind: 'purchase-return', status: 'draft', date: '2026-01-02', originalInvoiceId: invoice.id, originalInvoiceNumber: invoice.number, customerId: invoice.customerId, customerName: invoice.customerName, items: [{ id: 'return-line', originalItemId: 'line', productId: 'product', description: 'کالا', unit: 'عدد', qty: 1, unitPrice: 100 }], totalAmount: 100, notes: '', createdAt: '2026-01-02', updatedAt: '2026-01-02' }]);
    expect(returned.result).toMatchObject({ ok: true });
    expect(returned.data.products[0].stock).toBe(11);
    expect(validateAccountingData(returned.data, changed)).toMatchObject({ ok: true });
    const newService = { ...invoice, id: 'service-invoice', number: '300002' };
    const servicePosted = executeDomainOperation(returned.data, 'finalizeInvoice', [newService]).data;
    const back = executeDomainOperation(servicePosted, 'upsertProduct', [{ ...servicePosted.products[0], kind: 'product' }]).data;
    expect(productKindForInvoice(back.products[0], back.invoices.find((item) => item.id === 'invoice')!)).toBe('product');
    expect(productKindForInvoice(back.products[0], back.invoices.find((item) => item.id === 'service-invoice')!)).toBe('service');
    expect(validateAccountingData(back)).toMatchObject({ ok: true });
    const voided = executeDomainOperation(back, 'voidInvoice', ['service-invoice', 'ابطال']);
    expect(voided.result).toMatchObject({ ok: true });
    expect(voided.data.products[0].stock).toBe(back.products[0].stock);
    expect(voided.data.stockMovements).toEqual(back.stockMovements);
  });

  it('reverses an old stock sale after reclassification and preserves the kind in backup', async () => {
    const { data, invoice } = fixture();
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice]).data;
    const changed = executeDomainOperation(posted, 'upsertProduct', [{ ...posted.products[0], kind: 'service' }]).data;
    expect(productKindForInvoice(changed.products[0], { id: invoice.id, status: 'draft' })).toBe('service');
    const { parseAccountingBackup } = await import('../lib/backup');
    const restored = (await parseAccountingBackup(JSON.stringify(changed))).data;
    expect(restored.products[0].invoiceKinds).toEqual({ invoice: 'product' });
    expect(restored.stockMovements).toEqual(changed.stockMovements);
    const voided = executeDomainOperation(restored, 'voidInvoice', [invoice.id, 'ابطال ثبت قدیمی']);
    expect(voided.result).toMatchObject({ ok: true });
    expect(voided.data.products[0].stock).toBe(10);
    expect(validateAccountingData(voided.data, restored)).toMatchObject({ ok: true });
  });
  it('posts without React and leaves the original data unchanged', () => {
    const { data, invoice } = fixture();
    const before = structuredClone(data);
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice], 'deterministic_seed_01');
    expect(posted.result).toMatchObject({ ok: true });
    expect(data).toEqual(before);
    expect(posted.data.products[0].stock).toBe(8);
    expect(validateAccountingData(posted.data, data)).toMatchObject({ ok: true });
    expect(Object.values(posted.data).some((value) => typeof value === 'function')).toBe(false);
  });

  it('reserves pending checks consistently and frees capacity on bounce', () => {
    const { data, invoice } = fixture();
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice]).data;
    posted.checks.push({ id: 'check', documentNumber: 'CH1', direction: 'received', customerId: 'customer', amount: 150, dueDate: '2026-10-01', number: '001', bank: '', owner: '', status: 'pending', notes: '' });
    const payment: Payment = { id: 'payment', documentNumber: 'R1', invoiceId: invoice.id, customerId: invoice.customerId, direction: 'receipt', method: 'check', checkId: 'check', amount: 150, date: '2026-01-01' };
    const reserved = executeDomainOperation(posted, 'addPayment', [payment]).data;
    expect(paymentCapacity(reserved.invoices[0], reserved)).toEqual({ outstanding: 200, reserved: 150, available: 50 });
    expect(eligiblePaymentChecks(payment, reserved, 50)).toEqual([]);
    expect(executeDomainOperation(reserved, 'addPayment', [{ ...payment, id: 'cash', documentNumber: 'R2', method: 'cash', checkId: undefined, amount: 51 }]).result).toMatchObject({ ok: false });
    const bounced = executeDomainOperation(reserved, 'upsertCheck', [{ ...reserved.checks[0], status: 'bounced' }]).data;
    expect(paymentCapacity(bounced.invoices[0], bounced).available).toBe(200);
  });

  it('finds an overdue installment even if the invoice due date is in the future', () => {
    const { data, invoice } = fixture();
    invoice.installments = [{ id: 'early', dueDate: '2026-01-01', amount: 100 }, { id: 'late', dueDate: '2026-12-01', amount: 100 }];
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice]).data;
    expect(documentList(posted, 'sale', { ...filters, balance: 'overdue' }, '2026-02-01')).toHaveLength(1);
    expect(documentList(posted, 'sale', { ...filters, customerId: 'another-customer' }, '2026-02-01')).toHaveLength(0);
  });

  it('does not reject an unrelated project edit because of an invalid legacy invoice', () => {
    const { data, invoice } = fixture();
    data.invoices.push({ ...invoice, status: 'draft', items: [{ ...invoice.items[0], qty: 0 }] });
    const next = structuredClone(data);
    next.projects.push({ id: 'project', customerId: 'customer', title: 'پروژه', status: 'in-progress', agreedAmount: 100, notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    expect(validateAccountingData(next, data)).toMatchObject({ ok: true });
    expect(validateAccountingData(next).ok).toBe(false);
    next.invoices[0].notes = 'edited invalid document';
    expect(validateAccountingData(next, data).ok).toBe(false);
  });

  it('keeps project totals consistent for every existing starter preset', () => {
    for (const name of ['supermarket', 'creative-studio', 'construction-suite'] as const) {
      const data = createSeedData(name);
      for (const project of data.projects) {
        const summary = projectFinancialSummary(data, project.id);
        expect(summary.estimatedProfit).toBe(summary.income - summary.cost - summary.costOfGoodsSold);
        expect(Number.isFinite(summary.received)).toBe(true);
      }
    }
  });

  it('preserves filters through old routes and links to the correct menu item', () => {
    const href = documentsAliasHref('purchase', { q: 'کاغذ', status: 'draft', kind: 'sale', customerId: 'customer', projectId: 'project' });
    const params = new URL(href, 'http://localhost').searchParams;
    expect(params.get('kind')).toBe('purchase'); expect(params.get('q')).toBe('کاغذ'); expect(params.get('projectId')).toBe('project');
    expect(buildViewHref('sales', { projectId: 'project' })).toBe('/documents?kind=sale&projectId=project');
    expect(getViewForPathname('/documents', 'kind=purchase')).toBe('purchases');
  });
  it('links project details separately and preserves their list and invoice return context', () => {
    const href = projectHref('project/test', { q: 'فروشگاه', status: 'completed' });
    const detail = new URL(href, 'http://localhost');
    expect(detail.pathname).toBe('/projects/detail');
    expect(detail.searchParams.get('projectId')).toBe('project/test');
    expect(detail.searchParams.get('q')).toBe('فروشگاه');
    expect(detail.searchParams.get('status')).toBe('completed');
    expect(getViewForPathname(detail.pathname)).toBe('projects');
    expect(buildViewHref('projects', { projectId: 'test' })).toBe('/projects/detail?projectId=test');
    expect(projectHref(null, { status: 'completed' })).toBe('/projects?status=completed');
    expect(invoiceReturnHref(href + '&section=costs')).toBe(href + '&section=costs');
  });
  it('uses the same net amounts and stock valuation in report calculations', async () => {
    const { invoiceAmountForProduct, returnAmountForProduct, asOfInventory } = await import('../lib/domain/report-calculations');
    const { data, invoice } = fixture();
    expect(invoiceAmountForProduct(invoice, 'product')).toBe(200);
    const posted = executeDomainOperation(data, 'finalizeInvoice', [invoice]).data;
    const returned = executeDomainOperation(posted, 'finalizeReturn', [{ id: 'return', number: 'RET1', kind: 'sale-return', status: 'draft', date: '2026-01-02', originalInvoiceId: invoice.id, originalInvoiceNumber: invoice.number, customerId: invoice.customerId, customerName: invoice.customerName, items: [{id:'return-line',originalItemId:'line',productId:'product',description:'کالا',unit:'عدد',qty:1,unitPrice:100}], totalAmount:100, notes:'', createdAt:'2026-01-02',updatedAt:'2026-01-02' }]);
    expect(returned.result).toMatchObject({ok:true});
    expect(returnAmountForProduct(returned.data.returns[0], 'product')).toBe(100);
    expect(returned.data.products[0].stock).toBe(9);
    expect(asOfInventory(returned.data.products[0], returned.data.stockMovements, '2026-01-03').stock).toBe(9);
  });

});
