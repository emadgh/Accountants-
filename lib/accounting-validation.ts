import type { AccountingData } from './types';
import { expectedPaymentDirection, invoiceTotal, normalizeDateKey, paymentIsEffective, refundedForInvoice, resolvedPaymentDirection, returnCreditsUsedFrom } from './utils';
import { allocatedAmountForPayment, paymentAllocations, paymentsByInvoice, paymentShare, validPaymentAllocations } from './payment-allocations';
import { validateReservationChange } from './domain/quote-reservations';
import { validationScope } from './domain/validation-scope';
import { productKindForInvoice, productNumberIssues } from './domain/product-kind';
import { withInvoiceStatuses } from './domain/invoice-engine';
import { closedCreditByReceipt, closedInvoiceAmount, isBalanceClosureKind, isCreditClosureKind } from './balance-closures';
import { PAYMENT_EPSILON } from './payment-allocations';
import { systemAccountId } from './accounting';
import { openingCreditPosition, openingPaymentCapacity, receiptEffectiveDate } from './domain/payment-capacity';
import { invoicePostingIssue } from './domain/invoice-posting';
import { settlementKind, validPaymentSettlement } from './domain/settlement-accounts';
import { bankReconciliationHistoryValid } from './domain/bank-reconciliation';
import { validBusinessDate, validRecurringTransaction } from './domain/recurring-transactions';
import { validCollectionFollowUp } from './receivables';
import { registerHistoryValid } from './domain/register-closing';

export interface AccountingValidationResult {
  ok: boolean;
  message?: string;
}

const EPSILON = 0.01;

function uniqueIds(values: Array<{ id: string }>, label: string): string | null {
  const seen = new Set<string>();
  for (const value of values) {
    if (!value.id || seen.has(value.id)) return `شناسه ${label} خالی یا تکراری است.`;
    seen.add(value.id);
  }
  return null;
}

function finiteNonNegative(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validateBusinessSettings(settings: AccountingData['settings']): AccountingValidationResult {
  if (!settings || !Array.isArray(settings.businessProfiles) || !settings.businessProfiles.length ||
      settings.businessProfiles.some((profile) => !profile || typeof profile.id !== 'string' || typeof profile.label !== 'string') ||
      !settings.numbering || typeof settings.numbering !== 'object') {
    return { ok: false, message: 'تنظیمات کسب‌وکار معتبر نیست.' };
  }
  if (!settings.businessProfiles.some((profile) => profile.id === settings.defaultBusinessProfileId)) {
    return { ok: false, message: 'پروفایل پیش‌فرض کسب‌وکار معتبر نیست.' };
  }
  const duplicateProfile = uniqueIds(settings.businessProfiles, 'پروفایل کسب‌وکار');
  if (duplicateProfile) return { ok: false, message: duplicateProfile };
  if (settings.financialPeriodLock !== undefined && (!Array.isArray(settings.financialPeriodLock)
    || settings.financialPeriodLock.some((item) => !item || typeof item.through !== 'string'
      || (item.through && (!/^\d{4}-\d{2}-\d{2}$/.test(item.through) || !Number.isFinite(Date.parse(item.through))
        || new Date(item.through).toISOString().slice(0, 10) !== item.through))
      || typeof item.reason !== 'string' || !item.reason.trim() || typeof item.at !== 'string' || !Number.isFinite(Date.parse(item.at))))) {
    return { ok: false, message: 'تاریخچهٔ قفل دورهٔ مالی معتبر نیست.' };
  }
  const sequenceKeys = ['sale', 'purchase', 'receipt', 'payment', 'check', 'quote'] as const;
  if (sequenceKeys.some((key) => {
    const item = settings.numbering[key];
    return !item || typeof item.prefix !== 'string' || !item.prefix || !Number.isInteger(item.next) || item.next < 1 ||
      !Number.isInteger(item.padding) || item.padding < 1;
  })) return { ok: false, message: 'تنظیمات شماره‌گذاری سند معتبر نیست.' };
  return { ok: true };
}

/** Settings commands leave historical invoices and inventory untouched. */
export function validateAccountingSettingsUpdate(previous: AccountingData, nextSettings: AccountingData['settings']): AccountingValidationResult {
  const settingsValidation = validateBusinessSettings(nextSettings);
  if (!settingsValidation.ok) return settingsValidation;
  const nextIds = new Set(nextSettings.businessProfiles.map((profile) => profile.id));
  const removedIds = new Set(previous.settings.businessProfiles.map((profile) => profile.id).filter((id) => !nextIds.has(id)));
  const linkedInvoice = previous.invoices.find((invoice) => removedIds.has(invoice.businessProfileId));
  if (linkedInvoice) return { ok: false, message: `پروفایل کسب‌وکار در فاکتور ${linkedInvoice.number} استفاده شده و حذف‌پذیر نیست.` };
  const linkedQuote = (previous.quotes || []).find((quote) => removedIds.has(quote.businessProfileId));
  if (linkedQuote) return { ok: false, message: `پروفایل کسب‌وکار در پیش‌فاکتور ${linkedQuote.number} استفاده شده و حذف‌پذیر نیست.` };
  return { ok: true };
}

function hasActiveJournal(data: AccountingData, sourceType: string, sourceId: string) {
  const reversed = new Set(data.journalEntries.map((entry) => entry.reversalOf).filter((id): id is string => Boolean(id)));
  return data.journalEntries.some((entry) => entry.sourceType === sourceType && entry.sourceId === sourceId
    && ['post', 'revision-post', 'status-post'].includes(entry.action) && !reversed.has(entry.id));
}

export function validateAccountingData(data: AccountingData, previousData?: AccountingData): AccountingValidationResult {
  if ((!previousData || data.settings.bankReconciliations !== previousData.settings.bankReconciliations
    || data.journalEntries !== previousData.journalEntries || data.accounts !== previousData.accounts) && !bankReconciliationHistoryValid(data)) {
    return { ok: false, message: 'سوابق مغایرت‌گیری بانکی با سندهای روزنامه سازگار نیست.' };
  }
  const scope = validationScope(data, previousData);
  if (!registerHistoryValid(data.settings.registerClosings, data.accounts)) {
    return { ok: false, message: 'سوابق بستن صندوق معتبر نیستند.' };
  }
  const recurring = data.settings.recurringTransactions;
  if (recurring !== undefined && (!Array.isArray(recurring) || recurring.some((item) => !validRecurringTransaction(item, data.accounts))
    || new Set(recurring.map((item) => item.id)).size !== recurring.length)) {
    return { ok: false, message: 'الگوهای تراکنش تکرارشونده معتبر نیستند.' };
  }
  const reservationIssue = validateReservationChange(data, previousData);
  if (reservationIssue) return { ok: false, message: reservationIssue };
  const groups: Array<[Array<{ id: string }>, string]> = [
    [data.customers, 'مشتری'], [data.products, 'کالا'], [data.invoices, 'فاکتور'], [data.returns, 'مرجوعی'],
    [data.payments, 'دریافت'], [data.checks, 'چک'], [data.adjustments, 'تعدیل'], [data.stockMovements, 'گردش انبار'],
    [data.accounts, 'حساب'], [data.journalEntries, 'سند حسابداری'], [data.moneyTransactions, 'تراکنش مالی'],
    [data.quotes || [], 'پیش‌فاکتور'], [data.projects || [], 'پروژه'], [data.attachments || [], 'پیوست'],
  ];
  for (const [rows, label] of groups) {
    const issue = uniqueIds(rows, label);
    if (issue) return { ok: false, message: issue };
  }

  const customerIds = new Set(data.customers.map((item) => item.id));
  const productIds = new Set(data.products.map((item) => item.id));
  const accountIds = new Set(data.accounts.map((item) => item.id));
  if (scope.accounts.some((account) => account.settlementKind !== undefined && (account.systemKey || settlementKind(account) !== account.settlementKind))) {
    return { ok: false, message: 'نوع حساب بانک یا صندوق معتبر نیست.' };
  }
  const invoiceById = new Map(data.invoices.map((item) => [item.id, item]));
  const checkById = new Map(data.checks.map((item) => [item.id, item]));
  const projectIds = new Set((data.projects || []).map((item) => item.id));
  const attachmentKeys = new Set<string>();

  const duplicateValue = <T>(values: T[], keyFor: (value: T) => string) => {
    const seen = new Set<string>();
    for (const value of values) {
      const key = keyFor(value).trim().toLocaleLowerCase();
      if (key && seen.has(key)) return true;
      if (key) seen.add(key);
    }
    return false;
  };
  if (duplicateValue(data.customers, (item) => item.code)) return { ok: false, message: 'کد طرف حساب تکراری است.' };
  if (duplicateValue(data.products.filter((item) => item.sku), (item) => item.sku || '')) return { ok: false, message: 'SKU تکراری است.' };
  if (duplicateValue(data.products.filter((item) => item.barcode), (item) => item.barcode || '')) return { ok: false, message: 'بارکد تکراری است.' };
  if (duplicateValue(data.invoices, (item) => `${item.kind}:${item.number}`)) return { ok: false, message: 'شماره فاکتور تکراری است.' };
  if (duplicateValue(data.returns, (item) => `${item.kind}:${item.number}`)) return { ok: false, message: 'شماره مرجوعی تکراری است.' };
  if (duplicateValue(data.payments, (item) => item.documentNumber)) return { ok: false, message: 'شماره سند دریافت/پرداخت تکراری است.' };
  if (duplicateValue(data.checks, (item) => item.documentNumber)) return { ok: false, message: 'شماره سند چک تکراری است.' };

  const settingsValidation = validateBusinessSettings(data.settings);
  if (!settingsValidation.ok) return settingsValidation;

  const previousProducts = new Map((previousData?.products || []).map((product) => [product.id, product]));
  for (const product of scope.products) {
    if (!['product', 'service'].includes(product.kind) || (product.invoiceKinds && Object.entries(product.invoiceKinds).some(([id, kind]) => !invoiceById.has(id) || !['product', 'service'].includes(kind)))) {
      return { ok: false, message: `نوع کالا/خدمت ${product.name} یا سابقه نوع آن معتبر نیست.` };
    }
    const [numberIssue] = productNumberIssues(product, previousProducts.get(product.id));
    if (numberIssue) return { ok: false, message: numberIssue };
    if (Object.values(product.customerPrices || {}).some((value) => !finiteNonNegative(value)) || Object.values(product.customerGroupPrices || {}).some((value) => !finiteNonNegative(value))) {
      return { ok: false, message: `قیمت ویژه کالای ${product.name} معتبر نیست.` };
    }
  }

  for (const invoice of scope.invoices) {
    if (invoice.collectionFollowUp !== undefined && (invoice.kind !== 'sale' || !validCollectionFollowUp(invoice.collectionFollowUp))) {
      return { ok: false, message: `پیگیری فاکتور ${invoice.number} معتبر نیست.` };
    }
    if (!customerIds.has(invoice.customerId) || !data.settings.businessProfiles.some((item) => item.id === invoice.businessProfileId)) {
      return { ok: false, message: `مشتری یا مشخصات کسب‌وکار فاکتور ${invoice.number} معتبر نیست.` };
    }
    if (invoice.projectId && !projectIds.has(invoice.projectId)) return { ok: false, message: `پروژه فاکتور ${invoice.number} پیدا نشد.` };
    if (![invoice.discount, invoice.tax, invoice.shipping].every((value) => finiteNonNegative(value))) return { ok: false, message: `تخفیف، مالیات یا هزینه حمل فاکتور ${invoice.number} معتبر نیست.` };
    const postingIssue = invoicePostingIssue(invoice);
    if (postingIssue || (invoice.postingVersion !== undefined && invoice.postingVersion !== 2)) {
      return { ok: false, message: postingIssue || `نسخهٔ ثبت فاکتور ${invoice.number} معتبر نیست.` };
    }
    for (const item of invoice.items || []) {
      // Imported zero-quantity rows may be retained for audit after their invoice is voided.
      if (!finiteNonNegative(item.qty) || (invoice.status !== 'void' && item.qty <= 0) || !finiteNonNegative(item.unitPrice) || !finiteNonNegative(item.discount || 0)) {
        return { ok: false, message: `تعداد، قیمت یا تخفیف یکی از ردیف‌های فاکتور ${invoice.number} معتبر نیست.` };
      }
      if (item.productId && !productIds.has(item.productId)) return { ok: false, message: `کالای فاکتور ${invoice.number} پیدا نشد.` };
    }
    if (invoice.status !== 'draft' && invoice.status !== 'void' && invoice.items.length === 0) {
      return { ok: false, message: `فاکتور قطعی ${invoice.number} ردیف ندارد.` };
    }
    if (invoice.installments?.length) {
      if (invoice.installments.some((item) => !finiteNonNegative(item.amount) || item.amount <= 0 || !item.dueDate)) {
        return { ok: false, message: `برنامه اقساط فاکتور ${invoice.number} معتبر نیست.` };
      }
      const scheduleTotal = invoice.installments.reduce((sum, item) => sum + item.amount, 0);
      if (Math.abs(scheduleTotal - invoiceTotal(invoice)) > EPSILON) return { ok: false, message: `جمع اقساط فاکتور ${invoice.number} با مبلغ فاکتور برابر نیست.` };
    }
  }

  const linkedQuoteInvoiceIds = new Set<string>();
  for (const quote of scope.quotes || []) {
    if (!customerIds.has(quote.customerId) || (quote.projectId && !projectIds.has(quote.projectId))) return { ok: false, message: `مشتری یا پروژه پیش‌فاکتور ${quote.number} پیدا نشد.` };
    if (quote.linkedInvoiceId) {
      const linked = invoiceById.get(quote.linkedInvoiceId);
      if (!linked || linked.quoteId !== quote.id || linkedQuoteInvoiceIds.has(linked.id)) return { ok: false, message: `ارتباط پیش‌فاکتور ${quote.number} با فاکتور معتبر نیست.` };
      linkedQuoteInvoiceIds.add(linked.id);
    }
    if (quote.status === 'converted' && !quote.linkedInvoiceId) return { ok: false, message: `پیش‌فاکتور تبدیل‌شده ${quote.number} فاکتور مرتبط ندارد.` };
    for (const item of quote.items) {
      if (!finiteNonNegative(item.qty) || item.qty <= 0 || !finiteNonNegative(item.unitPrice) || (item.productId && !productIds.has(item.productId))) return { ok: false, message: `ردیف پیش‌فاکتور ${quote.number} معتبر نیست.` };
    }
  }
  for (const invoice of scope.invoices.filter((item) => item.quoteId)) {
    if (!data.quotes.some((quote) => quote.id === invoice.quoteId && quote.linkedInvoiceId === invoice.id)) return { ok: false, message: `ارتباط فاکتور ${invoice.number} با پیش‌فاکتور معتبر نیست.` };
  }

  for (const check of scope.checks) {
    if (!customerIds.has(check.customerId) || !finiteNonNegative(check.amount) || check.amount <= 0) {
      return { ok: false, message: `مبلغ یا طرف حساب چک ${check.documentNumber} معتبر نیست.` };
    }
    const history = check.statusHistory;
    if (history !== undefined && (!Array.isArray(history) || history.at(-1)?.status !== check.status
      || history.some((event, index) => !event || typeof event.date !== 'string'
        || !/^\d{4}-\d{2}-\d{2}$/.test(event.date) || !Number.isFinite(Date.parse(event.date))
        || new Date(event.date).toISOString().slice(0, 10) !== event.date || !['pending', 'cleared', 'bounced'].includes(event.status)
        || (index > 0 && (!history[index - 1] || event.date < history[index - 1].date || event.status === history[index - 1].status))))) {
      return { ok: false, message: `سابقهٔ وضعیت چک ${check.documentNumber} معتبر نیست.` };
    }
  }

  const linkedChecks = new Set<string>();
  for (const payment of scope.payments) {
    if (!customerIds.has(payment.customerId) || !finiteNonNegative(payment.amount) || payment.amount <= 0
      || !['cash', 'card', 'check', 'return-credit', 'opening-credit'].includes(payment.method)
      || !validPaymentSettlement(data.accounts, payment.method, payment.settlementAccountId, false)) {
      return { ok: false, message: `مبلغ یا طرف حساب دریافت ${payment.documentNumber} معتبر نیست.` };
    }
    const invoice = payment.invoiceId ? invoiceById.get(payment.invoiceId) : undefined;
    if (payment.invoiceId && !invoice) return { ok: false, message: `فاکتور دریافت ${payment.documentNumber} پیدا نشد.` };
    if (invoice && invoice.customerId !== payment.customerId) return { ok: false, message: `طرف حساب دریافت ${payment.documentNumber} با فاکتور همخوانی ندارد.` };
    if (payment.method === 'opening-credit') {
      const customer = data.customers.find((item) => item.id === payment.customerId);
      const position = customer && openingCreditPosition(customer, data.payments);
      if (!position || position.credit <= 0 || position.applied > position.credit + PAYMENT_EPSILON
        || !invoice || invoice.kind !== 'sale' || invoice.status === 'draft' || invoice.status === 'void'
        || payment.direction !== 'receipt' || !validBusinessDate(payment.date) || payment.date < normalizeDateKey(invoice.date)
        || payment.settlementAccountId !== undefined || payment.checkId !== undefined || payment.projectId !== undefined
        || payment.refundOfReturnId !== undefined || payment.returnCredit !== undefined
        || payment.allocations !== undefined || payment.openingAllocation !== undefined) {
        return { ok: false, message: `تخصیص بستانکاری اول دوره در سند ${payment.documentNumber} معتبر نیست.` };
      }
      const reversed = new Set(data.journalEntries.map((entry) => entry.reversalOf));
      const journals = data.journalEntries.filter((entry) => entry.sourceType === 'payment' && entry.sourceId === payment.id && !entry.reversalOf && !reversed.has(entry.id));
      const payable = systemAccountId(data.accounts, 'accounts-payable');
      const receivable = systemAccountId(data.accounts, 'accounts-receivable');
      if (journals.length !== 1 || journals[0].date !== payment.date || journals[0].lines?.length !== 2
        || !journals[0].lines.some((line) => line.accountId === payable && line.debit === payment.amount && line.credit === 0)
        || !journals[0].lines.some((line) => line.accountId === receivable && line.debit === 0 && line.credit === payment.amount)) {
        return { ok: false, message: `سند حسابداری تخصیص بستانکاری اول دوره ${payment.documentNumber} معتبر نیست.` };
      }
    }
    if (payment.projectId !== undefined && (payment.direction !== 'receipt' || payment.refundOfReturnId !== undefined || payment.returnCredit
      || !data.projects.some((item) => item.id === payment.projectId && item.customerId === payment.customerId))) {
      return { ok: false, message: `پروژهٔ دریافت علی‌الحساب ${payment.documentNumber} معتبر نیست.` };
    }
    if (payment.method === 'return-credit' || payment.returnCredit !== undefined) {
      const link = payment.returnCredit;
      const document = link && data.returns.find((item) => item.id === link.returnId);
      if (payment.method !== 'return-credit' || !link || !document || document.status !== 'final' || !invoice
        || document.originalInvoiceId !== link.sourceInvoiceId || invoice.id === link.sourceInvoiceId
        || document.customerId !== payment.customerId || invoice.kind !== (document.kind === 'sale-return' ? 'sale' : 'purchase')
        || invoice.status === 'void' || invoice.status === 'draft' || payment.direction !== expectedPaymentDirection(invoice)
        || payment.settlementAccountId !== undefined || payment.checkId || payment.refundOfReturnId !== undefined
        || payment.allocations !== undefined || payment.openingAllocation !== undefined
        || normalizeDateKey(payment.date) < normalizeDateKey(document.date) || normalizeDateKey(payment.date) < normalizeDateKey(invoice.date)) {
        return { ok: false, message: `سند تخصیص اعتبار ${payment.documentNumber} معتبر نیست.` };
      }
    }
    if (payment.refundOfReturnId !== undefined) {
      const document = data.returns.find((item) => item.id === payment.refundOfReturnId);
      const refundAmount = data.payments.filter((item) => item.refundOfReturnId === payment.refundOfReturnId || item.returnCredit?.returnId === payment.refundOfReturnId).reduce((sum, item) => sum + item.amount, 0);
      if (!document || document.status !== 'final' || !invoice || invoice.status === 'void' || invoice.status === 'draft' || document.originalInvoiceId !== invoice.id
        || payment.direction === expectedPaymentDirection(invoice) || !['cash', 'card'].includes(payment.method)
        || payment.checkId || payment.allocations !== undefined || payment.openingAllocation !== undefined
        || normalizeDateKey(payment.date) < normalizeDateKey(document.date) || refundAmount > document.totalAmount + EPSILON
        || !hasActiveJournal(data, 'payment', payment.id)) {
        return { ok: false, message: `سند استرداد ${payment.documentNumber} معتبر نیست.` };
      }
    }
    if (payment.allocations !== undefined || payment.openingAllocation !== undefined) {
      const opening = payment.openingAllocation ?? 0;
      if (payment.invoiceId || !Number.isFinite(opening) || opening < 0
        || !validPaymentAllocations(payment.allocations, payment.amount - opening)) {
        return { ok: false, message: `مبالغ تخصیص سند ${payment.documentNumber} معتبر نیست.` };
      }
      if (opening > 0) {
        const customer = data.customers.find((item) => item.id === payment.customerId);
        const capacity = customer && openingPaymentCapacity(customer, data);
        if (payment.direction !== 'receipt' || !customer || customer.openingBalance <= 0 ||
          !capacity || capacity.applied + capacity.reserved > customer.openingBalance + PAYMENT_EPSILON) {
          return { ok: false, message: `سهم ماندهٔ اول دوره برای سند ${payment.documentNumber} معتبر نیست.` };
        }
      }
      for (const { invoiceId } of paymentAllocations(payment)) {
        const target = invoiceById.get(invoiceId);
        if (!target || target.status === 'draft' || target.status === 'void' || target.customerId !== payment.customerId || expectedPaymentDirection(target) !== payment.direction) {
          return { ok: false, message: `فاکتور تخصیص‌یافته به سند ${payment.documentNumber} معتبر نیست.` };
        }
      }
    }
    if (payment.method === 'check') {
      const check = payment.checkId ? checkById.get(payment.checkId) : undefined;
      if (!check || linkedChecks.has(check.id) || Math.abs(check.amount - payment.amount) > EPSILON) {
        return { ok: false, message: `چک متصل به دریافت ${payment.documentNumber} نامعتبر یا تکراری است.` };
      }
      if (check.customerId !== payment.customerId || check.direction !== (payment.direction === 'receipt' ? 'received' : 'issued')) {
        return { ok: false, message: `چک دریافت ${payment.documentNumber} با طرف حساب یا جهت تراکنش سازگار نیست.` };
      }
      linkedChecks.add(check.id);
    } else if (payment.checkId) {
      return { ok: false, message: `دریافت غیرچکی ${payment.documentNumber} نباید به چک متصل باشد.` };
    }
  }

  const closedCredit = closedCreditByReceipt(data.adjustments);
  const receiptsById = new Map(data.payments.map((payment) => [payment.id, payment]));
  for (const item of scope.adjustments) {
    if (item.creditClosure) {
      const { kind, receipts, reversalOf } = item.creditClosure;
      const amount = Math.abs(item.amount);
      const reversals = data.adjustments.filter((candidate) => candidate.creditClosure?.reversalOf === (reversalOf ?? item.id));
      const original = reversalOf ? data.adjustments.find((candidate) => candidate.id === reversalOf) : undefined;
      if (item.closure || !customerIds.has(item.customerId) || !isCreditClosureKind(kind)
        || !Number.isFinite(amount) || amount <= PAYMENT_EPSILON || typeof item.note !== 'string' || !item.note.trim()
        || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isFinite(Date.parse(item.date)) || new Date(item.date).toISOString().slice(0, 10) !== item.date
        || !Array.isArray(receipts) || !receipts.length
        || receipts.some((share) => !share || typeof share.paymentId !== 'string' || !share.paymentId || !Number.isFinite(share.amount) || share.amount <= 0)
        || new Set(receipts.map((share) => share.paymentId)).size !== receipts.length
        || Math.abs(receipts.reduce((sum, share) => sum + share.amount, 0) - amount) > PAYMENT_EPSILON
        || (reversalOf ? !original?.creditClosure || !!original.creditClosure.reversalOf || original.customerId !== item.customerId
          || original.creditClosure.kind !== kind || original.amount !== -item.amount || item.date < original.date
          || reversals.length !== 1 || JSON.stringify(original.creditClosure.receipts) !== JSON.stringify(receipts) : item.amount <= 0)) {
        return { ok: false, message: 'اطلاعات سند بستن بستانکاری یا برگشت آن معتبر نیست.' };
      }
      if (!reversalOf && !reversals.length && receipts.some(({ paymentId }) => {
        const payment = receiptsById.get(paymentId);
        return !payment || payment.customerId !== item.customerId || payment.direction !== 'receipt' || !paymentIsEffective(payment, data.checks)
          || receiptEffectiveDate(payment, data.checks) > item.date
          || allocatedAmountForPayment(payment) + (closedCredit.get(paymentId) ?? 0) > payment.amount + PAYMENT_EPSILON;
      })) {
        return { ok: false, message: 'مبلغ یا دریافت مبنای سند بستن بستانکاری معتبر نیست.' };
      }
      const receivable = systemAccountId(data.accounts, 'accounts-receivable');
      const income = systemAccountId(data.accounts, 'other-income');
      const journals = data.journalEntries.filter((entry) => entry.sourceType === 'system' && entry.sourceId === item.id);
      if (!receivable || !income || journals.length !== 1 || journals[0].lines.length !== 2
        || !journals[0].lines.some((line) => line.accountId === (reversalOf ? income : receivable) && line.debit === amount && line.credit === 0)
        || !journals[0].lines.some((line) => line.accountId === (reversalOf ? receivable : income) && line.debit === 0 && line.credit === amount)) {
        return { ok: false, message: 'سند حسابداری بستن بستانکاری معتبر نیست.' };
      }
    }
    if (!item.closure) continue;
    const { invoiceId, kind, reversalOf } = item.closure;
    const invoice = invoiceById.get(invoiceId);
    const original = reversalOf ? data.adjustments.find((candidate) => candidate.id === reversalOf) : undefined;
    if (!isBalanceClosureKind(kind) || !invoice || invoice.kind !== 'sale' || invoice.customerId !== item.customerId
      || invoice.status === 'draft' || (invoice.status === 'void' && closedInvoiceAmount(invoice.id, data.adjustments) > PAYMENT_EPSILON)
      || !Number.isFinite(item.amount) || Math.abs(item.amount) <= PAYMENT_EPSILON || !item.note?.trim()
      || (reversalOf ? !original?.closure || !!original.closure.reversalOf || original.customerId !== item.customerId || original.closure.invoiceId !== invoiceId
        || original.closure.kind !== kind || item.date < original.date || item.amount !== -original.amount
        || data.adjustments.filter((candidate) => candidate.closure?.reversalOf === reversalOf).length !== 1 : item.amount >= 0)) {
      return { ok: false, message: 'اطلاعات سند بستن مانده یا برگشت آن معتبر نیست.' };
    }
    const offset = systemAccountId(data.accounts, kind);
    const receivable = systemAccountId(data.accounts, 'accounts-receivable');
    const journals = data.journalEntries.filter((entry) => entry.sourceType === 'system' && entry.sourceId === item.id);
    const amount = Math.abs(item.amount);
    const debitAccount = reversalOf ? receivable : offset;
    const creditAccount = reversalOf ? offset : receivable;
    if (!offset || journals.length !== 1 || journals[0].lines.length !== 2
      || !journals[0].lines.some((line) => line.accountId === debitAccount && line.debit === amount && line.credit === 0)
      || !journals[0].lines.some((line) => line.accountId === creditAccount && line.debit === 0 && line.credit === amount)) {
      return { ok: false, message: 'سند حسابداری بستن مانده معتبر نیست.' };
    }
  }

  for (const invoice of scope.invoices.filter((item) => item.status !== 'draft' && item.status !== 'void')) {
    const invoicePayments = (paymentsByInvoice(data.payments).get(invoice.id) || [])
      .filter((payment) => !payment.refundOfReturnId && resolvedPaymentDirection(payment, invoice) === expectedPaymentDirection(invoice));
    const returned = data.returns.filter((item) => item.originalInvoiceId === invoice.id && item.status === 'final')
      .reduce((sum, item) => sum + Number(item.totalAmount || 0), 0);
    const effective = invoicePayments.filter((payment) => paymentIsEffective(payment, data.checks))
      .reduce((sum, payment) => sum + paymentShare(payment, invoice.id), 0);
    const reserved = invoicePayments.filter((payment) => payment.method === 'check' && !paymentIsEffective(payment, data.checks))
      .filter((payment) => checkById.get(payment.checkId || '')?.status === 'pending')
      .reduce((sum, payment) => sum + paymentShare(payment, invoice.id), 0);
    const available = Math.max(0, invoiceTotal(invoice) - returned);
    const refunded = refundedForInvoice(invoice.id, data.payments);
    const released = returnCreditsUsedFrom(invoice.id, data.payments);
    if (invoice.kind === 'purchase' && !returned && !refunded && !invoicePayments.some((payment) => payment.allocations !== undefined || payment.returnCredit)) continue;
    const netPaid = effective - refunded - released;
    const incomingCredit = invoicePayments.filter((payment) => payment.method === 'return-credit').reduce((sum, payment) => sum + paymentShare(payment, invoice.id), 0);
    const supportedRefund = Math.max(0, Math.min(returned, effective - incomingCredit - available));
    if (effective > invoiceTotal(invoice) + EPSILON || refunded + released > supportedRefund + EPSILON
      || netPaid + reserved + closedInvoiceAmount(invoice.id, data.adjustments) > Math.max(available, netPaid) + EPSILON) {
      return { ok: false, message: `مجموع تسویهٔ فاکتور ${invoice.number} از مبلغ قابل دریافت بیشتر است.` };
    }
  }

  for (const invoice of scope.invoices.filter((item) => item.status !== 'draft' && item.status !== 'void')) {
    if (!hasActiveJournal(data, 'invoice', invoice.id)) return { ok: false, message: `سند حسابداری فاکتور قطعی ${invoice.number} ثبت نشده است.` };
    const [{ status: expectedStatus }] = withInvoiceStatuses([invoice], data.payments, data.checks, data.returns, data.adjustments);
    if (invoice.status !== expectedStatus) return { ok: false, message: `وضعیت پرداخت فاکتور ${invoice.number} با دریافت‌ها و مرجوعی‌ها سازگار نیست.` };
    const invoiceProductIds = new Set(invoice.items.filter((item) => item.productId && productKindForInvoice(data.products.find((product) => product.id === item.productId), invoice) === 'product').map((item) => item.productId!));
    for (const productId of invoiceProductIds) {
      const itemQuantity = invoice.items.filter((item) => item.productId === productId).reduce((sum, item) => sum + item.qty, 0);
      const expectedQuantity = invoice.kind === 'sale' ? -itemQuantity : itemQuantity;
      const movedQuantity = data.stockMovements.filter((movement) => movement.sourceType === 'invoice' && movement.sourceId === invoice.id && movement.productId === productId)
        .reduce((sum, movement) => sum + movement.quantity, 0);
      if (Math.abs(movedQuantity - expectedQuantity) > EPSILON) return { ok: false, message: `گردش انبار فاکتور ${invoice.number} با کالای «${data.products.find((item) => item.id === productId)?.name}» سازگار نیست.` };
    }
  }

  for (const document of scope.returns.filter((item) => item.status === 'final')) {
    const creditSpent = data.payments.filter((payment) => payment.returnCredit?.returnId === document.id || payment.refundOfReturnId === document.id).reduce((sum, item) => sum + item.amount, 0);
    if (creditSpent > document.totalAmount + EPSILON) return { ok: false, message: `تخصیص اعتبار مرجوعی ${document.number} بیش از مبلغ سند است.` };
    const original = invoiceById.get(document.originalInvoiceId);
    if (!original || original.status === 'draft' || original.status === 'void' || document.customerId !== original.customerId) {
      return { ok: false, message: `فاکتور اصلی مرجوعی ${document.number} معتبر نیست.` };
    }
    if (!hasActiveJournal(data, 'return', document.id)) return { ok: false, message: `سند حسابداری مرجوعی ${document.number} ثبت نشده است.` };
    for (const item of document.items) {
      const sourceItem = original.items.find((candidate) => candidate.id === item.originalItemId);
      if (!sourceItem || !finiteNonNegative(item.qty) || item.qty <= 0) return { ok: false, message: `ردیف مرجوعی ${document.number} معتبر نیست.` };
      const quantityReturned = data.returns.filter((candidate) => candidate.status === 'final' && candidate.originalInvoiceId === original.id)
        .flatMap((candidate) => candidate.items).filter((candidate) => candidate.originalItemId === item.originalItemId)
        .reduce((sum, candidate) => sum + candidate.qty, 0);
      if (quantityReturned > sourceItem.qty + EPSILON) return { ok: false, message: `تعداد مرجوعی فاکتور ${original.number} از تعداد فروش بیشتر است.` };
    }
    const returnProductIds = new Set(document.items.filter((item) => item.productId && productKindForInvoice(data.products.find((product) => product.id === item.productId), original) === 'product').map((item) => item.productId!));
    for (const productId of returnProductIds) {
      const itemQuantity = document.items.filter((item) => item.productId === productId).reduce((sum, item) => sum + item.qty, 0);
      const expectedQuantity = document.kind === 'sale-return' ? itemQuantity : -itemQuantity;
      const movedQuantity = data.stockMovements.filter((movement) => movement.sourceType === 'return' && movement.sourceId === document.id && movement.productId === productId)
        .reduce((sum, movement) => sum + movement.quantity, 0);
      if (Math.abs(movedQuantity - expectedQuantity) > EPSILON) return { ok: false, message: `گردش انبار مرجوعی ${document.number} با کالا «${data.products.find((item) => item.id === productId)?.name}» سازگار نیست.` };
    }
  }

  for (const payment of scope.payments) {
    const effective = paymentIsEffective(payment, data.checks);
    const shouldHaveJournal = payment.method !== 'return-credit' && (payment.method !== 'check' || effective);
    if (shouldHaveJournal !== hasActiveJournal(data, 'payment', payment.id)) {
      return { ok: false, message: `اثر حسابداری دریافت/پرداخت ${payment.documentNumber} با وضعیت وصول آن سازگار نیست.` };
    }
  }

  for (const movement of scope.stockMovements) {
    if (!productIds.has(movement.productId) || !Number.isFinite(movement.quantity) || !Number.isFinite(movement.balanceAfter)) {
      return { ok: false, message: 'گردش انبار به کالا نامعتبر متصل است یا مقدار عددی آن نادرست است.' };
    }
    if (movement.projectId || movement.action === 'project-consumption' || movement.action === 'project-material-return') {
      const original = movement.returnFromMovementId && data.stockMovements.find((item) => item.id === movement.returnFromMovementId);
      const returned = original ? data.stockMovements.filter((item) => item.returnFromMovementId === original.id).reduce((sum, item) => sum + item.quantity, 0) : 0;
      if (!movement.projectId || !projectIds.has(movement.projectId) || movement.sourceType !== 'adjustment' || movement.sourceId !== movement.id
        || !finiteNonNegative(movement.unitCost)
        || (movement.action === 'project-consumption' ? movement.quantity >= 0 || !!movement.returnFromMovementId
          : movement.action !== 'project-material-return' || movement.quantity <= 0 || !original || original.action !== 'project-consumption'
            || original.projectId !== movement.projectId || original.productId !== movement.productId || original.unitCost !== movement.unitCost
            || normalizeDateKey(original.date) > normalizeDateKey(movement.date) || returned > -original.quantity + EPSILON)
        || (Math.abs(movement.quantity * movement.unitCost) > EPSILON && !hasActiveJournal(data, 'system', movement.sourceId))) {
        return { ok: false, message: 'گردش مصرف یا برگشت مصالح پروژه معتبر نیست.' };
      }
    }
  }

  for (const entry of scope.journalEntries) {
    if (!entry.lines?.length) return { ok: false, message: `سند حسابداری ${entry.description || entry.id} ردیف ندارد.` };
    let debits = 0;
    let credits = 0;
    for (const line of entry.lines) {
      if (!accountIds.has(line.accountId) || !finiteNonNegative(line.debit) || !finiteNonNegative(line.credit) || (line.debit > EPSILON && line.credit > EPSILON)) {
        return { ok: false, message: `ردیف سند حسابداری ${entry.description || entry.id} معتبر نیست.` };
      }
      debits += line.debit;
      credits += line.credit;
    }
    if (Math.abs(debits - credits) > EPSILON) return { ok: false, message: `سند حسابداری ${entry.description || entry.id} تراز نیست.` };
  }

  for (const transaction of scope.moneyTransactions) {
    if (!finiteNonNegative(transaction.amount) || transaction.amount <= 0 || !accountIds.has(transaction.settlementAccountId) || !accountIds.has(transaction.categoryAccountId)) {
      return { ok: false, message: `تراکنش مالی ${transaction.description} معتبر نیست.` };
    }
    if (transaction.projectId && !projectIds.has(transaction.projectId)) return { ok: false, message: `پروژه تراکنش مالی ${transaction.description} پیدا نشد.` };
    if (!['income', 'expense', 'transfer'].includes(transaction.kind) || (transaction.kind === 'transfer'
      && (transaction.projectId || transaction.settlementAccountId === transaction.categoryAccountId
        || !settlementKind(data.accounts.find((account) => account.id === transaction.settlementAccountId))
        || !settlementKind(data.accounts.find((account) => account.id === transaction.categoryAccountId))))) {
      return { ok: false, message: 'نوع یا حساب‌های تراکنش مالی معتبر نیستند.' };
    }
    if (transaction.status === 'final' && !hasActiveJournal(data, 'money-transaction', transaction.id)) return { ok: false, message: `سند حسابداری تراکنش «${transaction.description}» ثبت نشده است.` };
  }
  for (const project of scope.projects || []) {
    if (!customerIds.has(project.customerId)) return { ok: false, message: `مشتری پروژه ${project.title} پیدا نشد.` };
    if (project.invoiceAllocations !== undefined) {
      const seen = new Set<string>();
      if (!Array.isArray(project.invoiceAllocations) || project.invoiceAllocations.some((link) => {
        if (!link || typeof link.invoiceId !== 'string' || !Array.isArray(link.lineIds) || seen.has(link.invoiceId)) return true;
        const invoice = invoiceById.get(link.invoiceId);
        if (!invoice || invoice.kind !== 'sale' || invoice.status === 'draft' || invoice.customerId !== project.customerId
          || (!link.lineIds.length && invoice.projectId !== project.id)
          || new Set(link.lineIds).size !== link.lineIds.length
          || link.lineIds.some((id) => !invoice.items.some((line) => line.id === id)
            || data.projects.some((other) => other.id !== project.id && Array.isArray(other.invoiceAllocations)
              && other.invoiceAllocations.some((item) => item?.invoiceId === link.invoiceId && Array.isArray(item.lineIds) && item.lineIds.includes(id))))) return true;
        seen.add(link.invoiceId);
        return false;
      })) return { ok: false, message: `ردیف فاکتور پروژه «${project.title}» معتبر نیست یا قبلاً در پروژهٔ دیگری تخصیص یافته است.` };
    }
    if (project.costBudget !== undefined && !finiteNonNegative(project.costBudget)) return { ok: false, message: `بودجه هزینه پروژه ${project.title} معتبر نیست.` };
    if (project.milestones !== undefined && (!Array.isArray(project.milestones)
      || project.milestones.some((item) => !item?.id || typeof item.title !== 'string' || !item.title.trim()
        || (item.billingAmount !== undefined && !finiteNonNegative(item.billingAmount))
        || (item.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)) || (item.approvedAt && !/^\d{4}-\d{2}-\d{2}$/.test(item.approvedAt))
        || (item.invoiceId && (invoiceById.get(item.invoiceId)?.projectId !== project.id || invoiceById.get(item.invoiceId)?.kind !== 'sale')))
      || new Set(project.milestones.map((item) => item.id)).size !== project.milestones.length
      || new Set(project.milestones.flatMap((item) => item.invoiceId ? [item.invoiceId] : [])).size !== project.milestones.filter((item) => item.invoiceId).length)) {
      return { ok: false, message: `مرحله یا فاکتور مرحله‌ای پروژه ${project.title} معتبر نیست.` };
    }
  }
  for (const attachment of scope.attachments || []) {
    const isPdf = attachment.mimeType === 'application/pdf';
    const storageKeyValid = /^[0-9a-f-]{36}\.(?:webp|pdf)$/.test(attachment.storageKey) && (isPdf ? attachment.storageKey.endsWith('.pdf') : attachment.storageKey.endsWith('.webp'));
    const thumbnailValid = isPdf ? !attachment.thumbnailKey : (!attachment.thumbnailKey || /^[0-9a-f-]{36}-thumb\.webp$/.test(attachment.thumbnailKey));
    const keys = [attachment.storageKey, attachment.thumbnailKey].filter((key): key is string => !!key);
    if (!projectIds.has(attachment.projectId) || !['application/pdf', 'image/webp'].includes(attachment.mimeType) || !storageKeyValid || !thumbnailValid || !finiteNonNegative(attachment.size) || keys.some((key) => attachmentKeys.has(key))) {
      return { ok: false, message: `مشخصات فایل یا پروژه پیوست ${attachment.filename} معتبر نیست.` };
    }
    for (const key of keys) attachmentKeys.add(key);
  }

  return { ok: true };
}

export function validateAccountingTransition(previous: AccountingData, next: AccountingData, paymentLinks?: ReadonlyMap<string, string>, allocationChanges?: ReadonlySet<string>): AccountingValidationResult {
  const previousCustomers = new Map(previous.customers.map((item) => [item.id, item]));
  const newCustomerOpenings = new Set<string>();
  for (const customer of next.customers) {
    const before = previousCustomers.get(customer.id);
    if (before && Number(before.openingBalance || 0) !== Number(customer.openingBalance || 0)) {
      return { ok: false, message: 'ماندهٔ اول دورهٔ طرف‌حساب پس از ثبت قابل تغییر نیست.' };
    }
    if (!before && Number.isFinite(customer.openingBalance) && customer.openingBalance !== 0) {
      newCustomerOpenings.add('opening-customer-' + customer.id);
    }
  }
  const previousInvoices = new Map(previous.invoices.map((item) => [item.id, item]));
  const nextInvoices = new Map(next.invoices.map((item) => [item.id, item]));
  const changedInvoiceIds = new Set<string>();
  const invoiceFinancialSignature = (invoice: AccountingData['invoices'][number]) => JSON.stringify({
    kind: invoice.kind, number: invoice.number, businessProfileId: invoice.businessProfileId, date: invoice.date,
    customerId: invoice.customerId, items: invoice.items, discount: invoice.discount, tax: invoice.tax, shipping: invoice.shipping,
    projectId: invoice.projectId, quoteId: invoice.quoteId, dueDate: invoice.dueDate, installments: invoice.installments,
  });
  for (const before of previous.invoices) {
    const after = nextInvoices.get(before.id);
    if (!after) {
      if (before.status !== 'draft') return { ok: false, message: `فاکتور قطعی ${before.number} حذف‌پذیر نیست.` };
      continue;
    }
    if (before.status === 'void' && after.status !== 'void') return { ok: false, message: `فاکتور باطل‌شده ${before.number} قابل فعال‌سازی مجدد نیست.` };
    if (before.status !== 'draft' && before.postingVersion !== after.postingVersion) return { ok: false, message: 'نسخهٔ ثبت سند قطعی تغییرپذیر نیست.' };
    if (before.status !== 'draft' && invoiceFinancialSignature(before) !== invoiceFinancialSignature(after)) {
      const recordedRevision = after.auditTrail?.some((entry) => entry.action === 'revised' && entry.revision === after.revision);
      if (!recordedRevision || Number(after.revision || 0) <= Number(before.revision || 0)) return { ok: false, message: `تغییر فاکتور قطعی ${before.number} باید با Revision ثبت شود.` };
      changedInvoiceIds.add(before.id);
    }
    if (before.status === 'draft' && after.status !== 'draft' && after.status !== 'void') {
      if (!after.auditTrail?.some((entry) => entry.action === 'finalized')) return { ok: false, message: `قطعی‌کردن فاکتور ${after.number} در تاریخچه سند ثبت نشده است.` };
      changedInvoiceIds.add(before.id);
    }
    if (before.status !== 'void' && after.status === 'void' && !after.voidReason?.trim()) return { ok: false, message: `دلیل ابطال فاکتور ${before.number} الزامی است.` };
    if (before.status !== 'void' && after.status === 'void') changedInvoiceIds.add(before.id);
  }
  for (const invoice of next.invoices) {
    if (!previousInvoices.has(invoice.id) && invoice.status !== 'draft' && invoice.status !== 'void') {
      if (!invoice.auditTrail?.some((entry) => entry.action === 'finalized')) return { ok: false, message: `قطعی‌کردن فاکتور ${invoice.number} در تاریخچه سند ثبت نشده است.` };
      changedInvoiceIds.add(invoice.id);
    }
  }

  const previousReturns = new Map(previous.returns.map((item) => [item.id, item]));
  const nextReturns = new Map(next.returns.map((item) => [item.id, item]));
  const changedReturnIds = new Set<string>();
  for (const before of previous.returns) {
    const after = nextReturns.get(before.id);
    if (!after) {
      if (before.status !== 'draft') return { ok: false, message: `مرجوعی قطعی ${before.number} حذف‌پذیر نیست.` };
      continue;
    }
    if (before.status === 'final' && JSON.stringify({ number: before.number, kind: before.kind, originalInvoiceId: before.originalInvoiceId, customerId: before.customerId, date: before.date, items: before.items, totalAmount: before.totalAmount }) !== JSON.stringify({ number: after.number, kind: after.kind, originalInvoiceId: after.originalInvoiceId, customerId: after.customerId, date: after.date, items: after.items, totalAmount: after.totalAmount })) {
      return { ok: false, message: `تغییر مرجوعی قطعی ${before.number} مجاز نیست؛ آن را ابطال و سند تازه بسازید.` };
    }
    if (before.status === 'draft' && after.status === 'final') {
      if (!after.auditTrail?.some((entry) => entry.action === 'finalized')) return { ok: false, message: `قطعی‌کردن مرجوعی ${after.number} در تاریخچه سند ثبت نشده است.` };
      changedReturnIds.add(before.id);
    }
    if (before.status === 'final' && after.status === 'void') {
      if (!after.voidReason?.trim() || !after.auditTrail?.some((entry) => entry.action === 'voided')) return { ok: false, message: `ابطال مرجوعی ${before.number} باید با دلیل ثبت شود.` };
      changedReturnIds.add(before.id);
    }
  }
  for (const document of next.returns) {
    if (!previousReturns.has(document.id) && document.status === 'final') {
      if (!document.auditTrail?.some((entry) => entry.action === 'finalized')) return { ok: false, message: `قطعی‌کردن مرجوعی ${document.number} در تاریخچه سند ثبت نشده است.` };
      changedReturnIds.add(document.id);
    }
  }

  const changedPaymentIds = new Set<string>();
  const nextPayments = new Map(next.payments.map((item) => [item.id, item]));
  for (const before of previous.payments) {
    const after = nextPayments.get(before.id);
    if (!after) { changedPaymentIds.add(before.id); continue; }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      if (!before.invoiceId && after.invoiceId && paymentLinks?.get(before.id) === after.invoiceId &&
        JSON.stringify({ ...before, invoiceId: undefined }) === JSON.stringify({ ...after, invoiceId: undefined })) continue;
      if (!after.invoiceId && after.allocations !== undefined && allocationChanges?.has(before.id) &&
        JSON.stringify({ ...before, invoiceId: undefined, allocations: undefined, openingAllocation: undefined }) === JSON.stringify({ ...after, invoiceId: undefined, allocations: undefined, openingAllocation: undefined })) continue;
      return { ok: false, message: `مشخصات دریافت/پرداخت ${before.documentNumber} تغییرناپذیر است؛ سند قبلی را ابطال کنید.` };
    }
  }
  for (const payment of next.payments) if (!previous.payments.some((item) => item.id === payment.id)) changedPaymentIds.add(payment.id);
  const changedCheckIds = new Set<string>();
  const nextChecks = new Map(next.checks.map((item) => [item.id, item]));
  for (const before of previous.checks) {
    const after = nextChecks.get(before.id);
    if (!after || JSON.stringify(before) !== JSON.stringify(after)) changedCheckIds.add(before.id);
  }
  for (const check of next.checks) if (!previous.checks.some((item) => item.id === check.id)) changedCheckIds.add(check.id);
  for (const checkId of changedCheckIds) {
    const linkedPayment = next.payments.find((payment) => payment.checkId === checkId);
    if (linkedPayment) changedPaymentIds.add(linkedPayment.id);
  }

  const changedMoneyIds = new Set<string>();
  const nextMoney = new Map(next.moneyTransactions.map((item) => [item.id, item]));
  for (const before of previous.moneyTransactions) {
    const after = nextMoney.get(before.id);
    if (!after || JSON.stringify(before) !== JSON.stringify(after)) changedMoneyIds.add(before.id);
    if (after && before.status === 'final' && after.status !== 'void' && JSON.stringify({ kind: before.kind, date: before.date, amount: before.amount, settlementAccountId: before.settlementAccountId, categoryAccountId: before.categoryAccountId, projectId: before.projectId }) !== JSON.stringify({ kind: after.kind, date: after.date, amount: after.amount, settlementAccountId: after.settlementAccountId, categoryAccountId: after.categoryAccountId, projectId: after.projectId })) {
      return { ok: false, message: `تغییر تراکنش قطعی ${before.description} مجاز نیست؛ آن را ابطال و سند تازه بسازید.` };
    }
    if (after && before.status === 'final' && after.status === 'void' && !after.voidReason?.trim()) return { ok: false, message: `دلیل ابطال تراکنش ${before.description} الزامی است.` };
  }
  for (const transaction of next.moneyTransactions) if (!previous.moneyTransactions.some((item) => item.id === transaction.id)) changedMoneyIds.add(transaction.id);
  const changedAdjustmentIds = new Set<string>();
  for (const item of next.adjustments) if (!previous.adjustments.some((before) => before.id === item.id && JSON.stringify(before) === JSON.stringify(item))) changedAdjustmentIds.add(item.id);
  for (const item of previous.adjustments) if (!next.adjustments.some((after) => after.id === item.id)) changedAdjustmentIds.add(item.id);
  const changedMovementSourceIds = new Set<string>();
  for (const item of [...next.stockMovements.filter((after) => !previous.stockMovements.some((before) => before.id === after.id && JSON.stringify(before) === JSON.stringify(after))), ...previous.stockMovements.filter((before) => !next.stockMovements.some((after) => after.id === before.id))]) changedMovementSourceIds.add(item.sourceId);

  const previousJournals = new Map(previous.journalEntries.map((item) => [item.id, item]));
  const changedJournals = next.journalEntries.filter((item) => !previousJournals.has(item.id) || JSON.stringify(previousJournals.get(item.id)) !== JSON.stringify(item));
  if (previous.journalEntries.some((before) => !next.journalEntries.some((after) => after.id === before.id))) return { ok: false, message: 'حذف مستقیم سند حسابداری مجاز نیست.' };
  for (const entry of changedJournals) {
    const allowed = entry.sourceType === 'invoice' ? changedInvoiceIds.has(entry.sourceId)
      : entry.sourceType === 'return' ? changedReturnIds.has(entry.sourceId)
        : entry.sourceType === 'payment' ? changedPaymentIds.has(entry.sourceId)
          : entry.sourceType === 'money-transaction' ? changedMoneyIds.has(entry.sourceId)
            : changedAdjustmentIds.has(entry.sourceId) || changedMovementSourceIds.has(entry.sourceId) || entry.sourceId === 'opening-inventory'
              || (entry.date === 'ابتدای دوره' && entry.action === 'post' && newCustomerOpenings.has(entry.sourceId));
    if (!allowed) return { ok: false, message: `ثبت یا تغییر سند حسابداری «${entry.description}» از یک عملیات مالی معتبر نیامده است.` };
  }
  return { ok: true };
}
