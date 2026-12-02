import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { AccountAdjustment, CheckRecord, Customer, CustomerLedgerEntry, Invoice, Payment, PaymentDirection, ReturnDocument, ReturnItem } from './types';
import { normalizeStoredDate } from './standards';
import { PAYMENT_EPSILON, paymentAllocations, paymentsByInvoice, paymentShare } from './payment-allocations';
import { balanceClosureLabels, closedInvoiceAmount, creditClosureLabels } from './balance-closures';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function money(value: number, maximumFractionDigits = 0) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(Number(value || 0));
}

export function numberToPersianWords(value: number) {
  const units = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
  const teens = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
  const tens = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
  const hundreds = ['', 'یکصد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
  const scales = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون', 'کوادریلیون'];
  const toWordsUnderThousand = (number: number) => {
    const parts: string[] = [];
    const hundred = Math.floor(number / 100);
    let rest = number % 100;
    if (hundred) parts.push(hundreds[hundred]);
    if (rest >= 10 && rest < 20) {
      parts.push(teens[rest - 10]);
      rest = 0;
    } else if (rest >= 20) {
      parts.push(tens[Math.floor(rest / 10)]);
      rest %= 10;
    }
    if (rest) parts.push(units[rest]);
    return parts.join(' و ');
  };

  const numericValue = Number.isFinite(value) ? Math.round(Math.abs(value)) : 0;
  if (!numericValue) return 'صفر';
  let remaining = numericValue;
  const groups: string[] = [];
  let scaleIndex = 0;
  while (remaining > 0 && scaleIndex < scales.length) {
    const group = remaining % 1000;
    if (group) groups.unshift([toWordsUnderThousand(group), scales[scaleIndex]].filter(Boolean).join(' '));
    remaining = Math.floor(remaining / 1000);
    scaleIndex += 1;
  }
  return (value < 0 ? 'منفی ' : '') + groups.join(' و ');
}

export function invoiceLineGross(item: Pick<Invoice['items'][number], 'qty' | 'unitPrice'>) {
  return Math.max(0, Number(item.qty || 0) * Number(item.unitPrice || 0));
}

export function invoiceLineDiscount(item: Pick<Invoice['items'][number], 'qty' | 'unitPrice' | 'discount' | 'discountPercent'>) {
  const gross = invoiceLineGross(item);
  const explicit = Number(item.discount || 0);
  if (Number.isFinite(explicit) && explicit > 0) return Math.min(gross, explicit);
  const percent = Number(item.discountPercent || 0);
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(gross, gross * Math.min(100, percent) / 100);
}

export function invoiceLineNet(item: Pick<Invoice['items'][number], 'qty' | 'unitPrice' | 'discount' | 'discountPercent'>) {
  return Math.max(0, invoiceLineGross(item) - invoiceLineDiscount(item));
}

export function invoiceTotal(invoice: Pick<Invoice, 'items' | 'discount' | 'tax' | 'shipping'>) {
  const sub = invoice.items.reduce((sum, item) => sum + invoiceLineNet(item), 0);
  return Math.max(0, sub - Number(invoice.discount || 0) + Number(invoice.tax || 0) + Number(invoice.shipping || 0));
}

export function returnDocumentAmount(
  originalInvoice: Pick<Invoice, 'items' | 'discount' | 'tax' | 'shipping'>,
  items: Pick<ReturnItem, 'originalItemId' | 'qty' | 'unitPrice'>[]
) {
  const originalSubtotal = originalInvoice.items.reduce(
    (sum, item) => sum + invoiceLineNet(item),
    0
  );
  if (originalSubtotal <= 0) return 0;
  const rawReturn = items.reduce((sum, item) => {
    const originalItem = 'originalItemId' in item
      ? originalInvoice.items.find((source) => source.id === (item as ReturnItem).originalItemId)
      : undefined;
    if (!originalItem) return sum + Number(item.qty || 0) * Number(item.unitPrice || 0);
    const sourceQty = Number(originalItem.qty || 0);
    const netUnit = sourceQty > 0 ? invoiceLineNet(originalItem) / sourceQty : 0;
    return sum + Number(item.qty || 0) * netUnit;
  }, 0);
  const total = invoiceTotal(originalInvoice);
  return Math.min(total, Math.max(0, total * (rawReturn / originalSubtotal)));
}

export function returnedQuantityForItem(
  originalItemId: string,
  returns: ReturnDocument[],
  excludeReturnId?: string
) {
  return returns
    .filter((document) => document.id !== excludeReturnId && document.status === 'final')
    .flatMap((document) => document.items)
    .filter((item) => item.originalItemId === originalItemId)
    .reduce((sum, item) => sum + Number(item.qty || 0), 0);
}

export function expectedPaymentDirection(invoice: Pick<Invoice, 'kind'>): PaymentDirection {
  return invoice.kind === 'sale' ? 'receipt' : 'payment';
}

export function resolvedPaymentDirection(
  payment: Payment,
  invoice?: Pick<Invoice, 'kind'> | null
): PaymentDirection {
  // Legacy local backups may not contain direction; infer it from the linked invoice.
  return payment.direction || (invoice ? expectedPaymentDirection(invoice) : 'receipt');
}

export function paymentIsEffective(payment: Payment, checks: CheckRecord[]) {
  if (payment.method !== 'check') return true;
  if (!payment.checkId) return false;
  return checks.find((check) => check.id === payment.checkId)?.status === 'cleared';
}

export function effectivePaymentAmount(payment: Payment, checks: CheckRecord[]) {
  return payment.method !== 'return-credit' && payment.method !== 'opening-credit' && paymentIsEffective(payment, checks) ? Number(payment.amount || 0) : 0;
}

export function checkPaymentEvents(payment: Payment, check?: CheckRecord) {
  const documentDate = normalizeDateKey(payment.date);
  let effective = false;
  const history = check?.statusHistory;
  return (Array.isArray(history) ? history : []).flatMap((event) => {
    if (!event || typeof event.date !== 'string') return [];
    const { date, status } = event;
    const cleared = status === 'cleared';
    if (cleared === effective) return [];
    effective = cleared;
    return [{ date: date < documentDate ? documentDate : date, cleared }];
  });
}

export function paidForInvoice(invoice: Pick<Invoice, 'id' | 'kind'>, payments: Payment[], checks: CheckRecord[]) {
  const expected = expectedPaymentDirection(invoice);
  return (paymentsByInvoice(payments).get(invoice.id) || [])
    .filter((payment) => !payment.refundOfReturnId && resolvedPaymentDirection(payment, invoice) === expected)
    .reduce((sum, payment) => sum + (paymentIsEffective(payment, checks) ? paymentShare(payment, invoice.id) : 0), 0);
}

export function refundedForInvoice(invoiceId: string, payments: Payment[]) {
  return (paymentsByInvoice(payments).get(invoiceId) || []).reduce((sum, payment) => sum + (payment.refundOfReturnId ? payment.amount : 0), 0);
}

export function returnCreditsUsedFrom(invoiceId: string, payments: Payment[]) {
  return (paymentsByInvoice(payments).get(invoiceId) || []).reduce((sum, payment) => sum + (payment.returnCredit?.sourceInvoiceId === invoiceId ? payment.amount : 0), 0);
}

export function settledForInvoice(invoice: Pick<Invoice, 'id' | 'kind'>, payments: Payment[], checks: CheckRecord[]) {
  return Math.max(0, paidForInvoice(invoice, payments, checks) - refundedForInvoice(invoice.id, payments) - returnCreditsUsedFrom(invoice.id, payments));
}
export function invoiceOutstandingAmount(
  invoice: Invoice,
  payments: Payment[],
  checks: CheckRecord[],
  returns: ReturnDocument[] = [],
  adjustments: readonly AccountAdjustment[] = []
) {
  return Math.max(0, invoiceNetDue(invoice, returns, adjustments) - settledForInvoice(invoice, payments, checks));
}

export function invoiceNetDue(invoice: Invoice, returns: ReturnDocument[] = [], adjustments: readonly AccountAdjustment[] = []) {
  const returned = returns
    .filter((document) => document.originalInvoiceId === invoice.id && document.status === 'final')
    .reduce((sum, document) => sum + Number(document.totalAmount || 0), 0);
  return Math.max(0, invoiceTotal(invoice) - returned - closedInvoiceAmount(invoice.id, adjustments));
}

export function invoiceReservedByPendingChecks(invoice: Pick<Invoice, 'id'>, payments: Payment[], checks: CheckRecord[]) {
  const pendingCheckIds = new Set(checks.filter((check) => check.status === 'pending').map((check) => check.id));
  return (paymentsByInvoice(payments).get(invoice.id) || [])
    .filter((payment) => payment.method === 'check' && payment.checkId && pendingCheckIds.has(payment.checkId))
    .reduce((sum, payment) => sum + paymentShare(payment, invoice.id), 0);
}

export function normalizeDateKey(value: string) {
  if (!value || value === 'ابتدای دوره') return value;
  return normalizeStoredDate(value);
}

export function buildCustomerLedger(
  customer: Customer,
  invoices: Invoice[],
  payments: Payment[],
  checks: CheckRecord[],
  adjustments: AccountAdjustment[] = [],
  returns: ReturnDocument[] = []
): CustomerLedgerEntry[] {
  const entries: Omit<CustomerLedgerEntry, 'balance'>[] = [];
  const opening = Number(customer.openingBalance || 0);

  if (Math.abs(opening) > 0.0001) {
    entries.push({
      id: `opening_${customer.id}`,
      customerId: customer.id,
      date: 'ابتدای دوره',
      sortKey: '0000-00-00|0000',
      kind: 'opening',
      title: 'مانده اول دوره',
      debit: opening > 0 ? opening : 0,
      credit: opening < 0 ? Math.abs(opening) : 0,
      nominalAmount: Math.abs(opening),
      effective: true,
    });
  }

  adjustments
    .filter((item) => item.customerId === customer.id)
    .forEach((item) => {
      const amount = Number(item.amount || 0);
      const closure = item.closure;
      const creditClosure = item.creditClosure;
      const closureLabel = creditClosure ? creditClosureLabels[creditClosure.kind] : closure ? balanceClosureLabels[closure.kind] : '';
      const invoice = closure && invoices.find((entry) => entry.id === closure.invoiceId);
      entries.push({
        id: item.id,
        customerId: customer.id,
        date: item.date,
        sortKey: `${normalizeDateKey(item.date)}|${item.createdAt || item.id}`,
        kind: closureLabel ? 'balance-closure' : 'adjustment',
        title: closureLabel ? ((closure ?? creditClosure)?.reversalOf ? 'برگشت · ' : '') + closureLabel : amount >= 0 ? 'اصلاحیه بدهکار' : 'اصلاحیه بستانکار',
        reference: invoice?.number || item.id,
        invoiceId: invoice?.id,
        invoiceKind: invoice?.kind,
        adjustmentId: closureLabel ? item.id : undefined,
        debit: amount > 0 ? amount : 0,
        credit: amount < 0 ? Math.abs(amount) : 0,
        nominalAmount: Math.abs(amount),
        effective: true,
        note: item.note,
      });
    });

  invoices
    .filter((invoice) => invoice.customerId === customer.id && invoice.status !== 'draft')
    .forEach((invoice) => {
      const sortDate = invoice.voidedAt || invoice.finalizedAt || invoice.updatedAt || invoice.createdAt;
      if (invoice.status === 'void') {
        entries.push({
          id: `void_${invoice.id}`,
          customerId: customer.id,
          date: invoice.date,
          sortKey: `${normalizeDateKey(invoice.date)}|${sortDate}`,
          kind: 'void',
          title: `ابطال فاکتور ${invoice.kind === 'sale' ? 'فروش' : 'خرید'}`,
          reference: invoice.number,
          debit: 0,
          credit: 0,
          nominalAmount: invoiceTotal(invoice),
          effective: false,
          status: 'void',
          note: invoice.voidReason,
          invoiceId: invoice.id,
          invoiceKind: invoice.kind,
        });
        return;
      }

      const total = invoiceTotal(invoice);
      entries.push({
        id: `invoice_${invoice.id}`,
        customerId: customer.id,
        date: invoice.date,
        sortKey: `${normalizeDateKey(invoice.date)}|${invoice.finalizedAt || invoice.updatedAt || invoice.createdAt}`,
        kind: invoice.kind === 'sale' ? 'sale' : 'purchase',
        title: invoice.kind === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید',
        reference: invoice.number,
        debit: invoice.kind === 'sale' ? total : 0,
        credit: invoice.kind === 'purchase' ? total : 0,
        nominalAmount: total,
        effective: true,
        status: invoice.status,
        invoiceId: invoice.id,
        invoiceKind: invoice.kind,
      });
    });

  returns
    .filter((document) => document.customerId === customer.id && document.status !== 'draft')
    .forEach((document) => {
      if (document.status === 'void') {
        entries.push({
          id: 'void_return_' + document.id,
          customerId: customer.id,
          date: document.date,
          sortKey: normalizeDateKey(document.date) + '|' + (document.voidedAt || document.updatedAt),
          kind: 'void',
          title: 'ابطال ' + (document.kind === 'sale-return' ? 'مرجوعی فروش' : 'مرجوعی خرید'),
          reference: document.number,
          debit: 0,
          credit: 0,
          nominalAmount: Number(document.totalAmount || 0),
          effective: false,
          status: 'void',
          note: document.voidReason,
          returnId: document.id,
          returnKind: document.kind,
        });
        return;
      }

      const amount = Number(document.totalAmount || 0);
      const saleReturn = document.kind === 'sale-return';
      entries.push({
        id: 'return_' + document.id,
        customerId: customer.id,
        date: document.date,
        sortKey: normalizeDateKey(document.date) + '|' + (document.finalizedAt || document.updatedAt),
        kind: document.kind,
        title: saleReturn ? 'مرجوعی فروش' : 'مرجوعی خرید',
        reference: document.number,
        debit: saleReturn ? 0 : amount,
        credit: saleReturn ? amount : 0,
        nominalAmount: amount,
        effective: true,
        status: 'final',
        note: document.notes,
        returnId: document.id,
        returnKind: document.kind,
      });
    });

  const linkedCheckIds = new Set<string>();
  payments
    .filter((payment) => payment.customerId === customer.id && payment.method !== 'return-credit')
    .forEach((payment) => {
      const allocations = paymentAllocations(payment);
      const invoice = allocations.length === 1 ? invoices.find((item) => item.id === allocations[0].invoiceId) : undefined;
      const direction = resolvedPaymentDirection(payment, invoice);
      const effectiveAmount = effectivePaymentAmount(payment, checks);
      const openingCredit = payment.method === 'opening-credit';
      const nominalAmount = Number(payment.amount || 0);
      const check = payment.checkId ? checks.find((item) => item.id === payment.checkId) : undefined;
      if (payment.checkId) linkedCheckIds.add(payment.checkId);

      const base = {
        id: `payment_${payment.id}`,
        customerId: customer.id,
        date: payment.date,
        sortKey: `${normalizeDateKey(payment.date)}|${payment.id}`,
        kind: direction === 'receipt' ? 'receipt' as const : 'payment' as const,
        title: openingCredit ? 'تخصیص بستانکاری اول دوره'
          : payment.refundOfReturnId ? direction === 'payment' ? 'استرداد وجه مرجوعی فروش' : 'استرداد وجه مرجوعی خرید'
          : payment.method === 'check'
          ? direction === 'receipt' ? 'چک دریافتی' : 'چک پرداختی'
          : direction === 'receipt' ? 'دریافت' : 'پرداخت',
        reference: payment.reference || check?.number || (openingCredit ? payment.documentNumber : payment.id),
        debit: direction === 'payment' ? effectiveAmount : 0,
        credit: direction === 'receipt' ? effectiveAmount : 0,
        nominalAmount,
        effective: openingCredit || effectiveAmount > 0,
        status: payment.method === 'check' ? check?.status || 'missing-check' : 'effective',
        note: payment.notes,
        paymentId: payment.id,
        invoiceId: invoice?.id,
        invoiceKind: invoice?.kind,
      };
      const events = payment.method === 'check' ? checkPaymentEvents(payment, check) : [];
      if (!events.length) entries.push(base);
      else events.forEach(({ date, cleared }, index) => {
        const isDebit = (direction === 'payment') === cleared;
        entries.push({ ...base, id: `${base.id}_${index}`, date,
          sortKey: `${date}|${payment.id}|${String(index).padStart(6, '0')}`,
          title: cleared ? base.title + ' · وصول / پاس‌شده' : 'برگشت اثر چک',
          debit: isDebit ? nominalAmount : 0, credit: isDebit ? 0 : nominalAmount,
          status: cleared ? 'cleared' : 'bounced', effective: true,
        });
      });
    });

  checks
    .filter((check) => check.customerId === customer.id && !linkedCheckIds.has(check.id))
    .forEach((check) => {
      entries.push({
        id: `check_${check.id}`,
        customerId: customer.id,
        date: check.dueDate,
        sortKey: `${normalizeDateKey(check.dueDate)}|${check.id}`,
        kind: 'check',
        title: check.direction === 'received' ? 'چک دریافتی ثبت‌شده' : 'چک پرداختی ثبت‌شده',
        reference: check.number,
        debit: 0,
        credit: 0,
        nominalAmount: Number(check.amount || 0),
        effective: false,
        status: check.status,
        note: check.notes,
        checkId: check.id,
      });
    });

  const sorted = entries.sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'en'));
  let balance = 0;
  return sorted.map((entry) => {
    balance += Number(entry.debit || 0) - Number(entry.credit || 0);
    return { ...entry, balance: Math.abs(balance) < PAYMENT_EPSILON ? 0 : balance };
  });
}

export function customerNetBalance(
  customerId: string,
  invoices: Invoice[],
  payments: Payment[],
  checks: CheckRecord[],
  adjustments: AccountAdjustment[] = [],
  openingBalance = 0,
  returns: ReturnDocument[] = []
) {
  const customer: Customer = {
    id: customerId,
    code: '',
    name: '',
    kind: 'both',
    status: 'active',
    phone: '',
    address: '',
    nationalId: '',
    economicCode: '',
    postalCode: '',
    openingBalance,
  };
  const ledger = buildCustomerLedger(customer, invoices, payments, checks, adjustments, returns);
  return ledger.length ? ledger[ledger.length - 1].balance : Number(openingBalance || 0);
}

export function todayFa() {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function nowFa() {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(new Date());
}

export function toIsoDate(date = new Date()) {
  return date.toISOString().slice(0, 10);
}
