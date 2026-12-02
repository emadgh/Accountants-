import {
  journalForPayment,
  reverseActiveSourceEntries
} from '../accounting';
import type {
  Invoice,
  Payment
} from '../types';
import {
  checkPaymentEvents,
  expectedPaymentDirection,
  invoiceOutstandingAmount,
  invoiceReservedByPendingChecks,
  normalizeDateKey,
  uid as randomUid,
  todayFa
} from '../utils';

import type { DomainContext } from './engine';
import { openingCreditPosition, openingPaymentCapacity, paymentCapacity } from './payment-capacity';
import { PAYMENT_EPSILON, paymentAllocations, validPaymentAllocations } from '../payment-allocations';
import { withInvoiceStatuses } from './shared';
import { todayIso } from '../standards';
import { closedCreditByReceipt } from '../balance-closures';
import { returnRefundCapacity } from './return-refunds';
import { validPaymentSettlement } from './settlement-accounts';

export function paymentsActions({ set, get, uid = randomUid }: DomainContext): Pick<import('./shared').AccountingState, 'addPayment' | 'refundReturn' | 'applyReturnCredit' | 'applyOpeningCredit' | 'deletePayment' | 'upsertCheck' | 'deleteCheck' | 'linkPaymentToInvoice' | 'allocatePayment' | 'repairPaymentInvoiceLinks'> {
  return {
    addPayment: (payment) => {
      const state = get();
      if (payment.method === 'opening-credit') return { ok: false, message: 'بستانکاری اول دوره را از پنجرهٔ تسویهٔ فاکتور تخصیص دهید.' };
      if (payment.refundOfReturnId !== undefined || payment.returnCredit !== undefined || payment.method === 'return-credit') {
        return { ok: false, message: 'استرداد یا تخصیص اعتبار را از سند مرجوعی ثبت کنید.' };
      }
      if (!validPaymentSettlement(state.accounts, payment.method, payment.settlementAccountId)) return { ok: false, message: 'حساب بانک یا صندوق با روش تراکنش سازگار نیست.' };
      if (payment.allocations !== undefined || payment.openingAllocation !== undefined) return { ok: false, message: 'تخصیص را پس از ثبت تراکنش انجام دهید.' };
      if (!payment.customerId) return { ok: false, message: 'طرف حساب را انتخاب کنید.' };
      if (payment.projectId !== undefined && (payment.direction !== 'receipt' || payment.invoiceId
        || !state.projects.some((item) => item.id === payment.projectId && item.customerId === payment.customerId && item.status !== 'cancelled'))) {
        return { ok: false, message: 'برای دریافت علی‌الحساب، مشتری و پروژه باید یکسان باشند و فاکتور بعد از دریافت تخصیص داده شود.' };
      }
      if (!Number.isFinite(payment.amount) || payment.amount <= 0) {
        return { ok: false, message: 'مبلغ تراکنش باید بزرگ‌تر از صفر باشد.' };
      }
      if (!payment.documentNumber?.trim()) return { ok: false, message: 'شماره سند دریافت/پرداخت الزامی است.' };
      if (state.payments.some((item) => item.id !== payment.id && item.documentNumber?.trim() === payment.documentNumber.trim())) {
        return { ok: false, message: 'شماره سند دریافت/پرداخت تکراری است.' };
      }

      const linkedInvoice = payment.invoiceId
        ? state.invoices.find((invoice) => invoice.id === payment.invoiceId)
        : undefined;
      if (payment.invoiceId && !linkedInvoice) return { ok: false, message: 'فاکتور مرتبط پیدا نشد.' };
      if (linkedInvoice && (linkedInvoice.status === 'draft' || linkedInvoice.status === 'void')) {
        return { ok: false, message: 'به پیش‌نویس یا فاکتور باطل نمی‌توان تراکنش متصل کرد.' };
      }
      if (linkedInvoice) {
        const outstanding = invoiceOutstandingAmount(
          linkedInvoice,
          state.payments.filter((item) => item.id !== payment.id),
          state.checks,
          state.returns,
          state.adjustments
        );
        const reservedByOtherPendingChecks = invoiceReservedByPendingChecks(
          linkedInvoice,
          state.payments.filter((item) => item.id !== payment.id),
          state.checks
        );
        if (Number(payment.amount) > outstanding - reservedByOtherPendingChecks + 0.0001) {
          return { ok: false, message: 'مبلغ تراکنش از مانده فاکتور بیشتر است.' };
        }
      }

      let normalized: Payment = {
        ...payment,
        direction: linkedInvoice ? expectedPaymentDirection(linkedInvoice) : payment.direction,
        customerId: linkedInvoice ? (linkedInvoice.customerId || payment.customerId) : payment.customerId,
      };

      if (normalized.method === 'check') {
        if (!normalized.checkId) return { ok: false, message: 'برای روش چک، یک چک ثبت‌شده را انتخاب کنید.' };
        const check = state.checks.find((item) => item.id === normalized.checkId);
        if (!check) return { ok: false, message: 'چک انتخاب‌شده پیدا نشد.' };
        const expectedCheckDirection = normalized.direction === 'receipt' ? 'received' : 'issued';
        if (check.direction !== expectedCheckDirection) {
          return { ok: false, message: 'نوع چک با جهت دریافت/پرداخت سازگار نیست.' };
        }
        if (check.customerId !== normalized.customerId) {
          return { ok: false, message: 'طرف حساب چک با طرف حساب تراکنش یکسان نیست.' };
        }
        if (Math.abs(Number(check.amount) - Number(normalized.amount)) > 0.0001) {
          return { ok: false, message: 'مبلغ تراکنش چکی باید با مبلغ چک برابر باشد.' };
        }
        if (state.payments.some((item) => item.checkId === normalized.checkId)) {
          return { ok: false, message: 'این چک قبلاً به یک تراکنش متصل شده است.' };
        }
      } else {
        normalized = { ...normalized, checkId: undefined };
      }

      const payments = [normalized, ...state.payments];
      const invoices = withInvoiceStatuses(state.invoices, payments, state.checks, state.returns, state.adjustments);
      const linkedCheck = normalized.checkId ? state.checks.find((item) => item.id === normalized.checkId) : undefined;
      const shouldPost = normalized.method !== 'check' || linkedCheck?.status === 'cleared';
      const journalEntries = shouldPost
        ? [...state.journalEntries, ...journalForPayment({ ...normalized, date: checkPaymentEvents(normalized, linkedCheck).at(-1)?.date || normalized.date }, state.accounts)]
        : state.journalEntries;
      set({ payments, invoices, journalEntries });
      return { ok: true };
    },

    refundReturn: (returnId, input) => {
      const state = get();
      const document = state.returns.find((item) => item.id === returnId && item.status === 'final');
      if (!document) return { ok: false, message: 'سند مرجوعی قطعی پیدا نشد.' };
      if (!input || !['cash', 'card'].includes(input.method) || !Number.isFinite(input.amount) || input.amount <= PAYMENT_EPSILON
        || typeof input.date !== 'string' || (input.reference !== undefined && typeof input.reference !== 'string')) {
        return { ok: false, message: 'روش، تاریخ و مبلغ استرداد معتبر نیست.' };
      }
      const date = normalizeDateKey(input.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date < normalizeDateKey(document.date)) {
        return { ok: false, message: 'تاریخ استرداد باید در روز مرجوعی یا پس از آن باشد.' };
      }
      const { available } = returnRefundCapacity(document, state);
      if (input.amount > available + PAYMENT_EPSILON) return { ok: false, message: 'مبلغ از ماندهٔ قابل استرداد مرجوعی بیشتر است.' };
      if (!validPaymentSettlement(state.accounts, input.method, input.settlementAccountId)) return { ok: false, message: 'حساب استرداد با روش پرداخت سازگار نیست.' };
      const direction = document.kind === 'sale-return' ? 'payment' : 'receipt';
      const payment: Payment = {
        id: uid('refund'), documentNumber: get().reserveDocumentNumber(direction), invoiceId: document.originalInvoiceId,
        refundOfReturnId: document.id, customerId: document.customerId, date, method: input.method, direction,
        amount: input.amount, reference: input.reference?.trim(), settlementAccountId: input.settlementAccountId, notes: 'استرداد وجه مرجوعی ' + document.number,
      };
      const payments = [payment, ...state.payments];
      set({
        payments, invoices: withInvoiceStatuses(state.invoices, payments, state.checks, state.returns, state.adjustments),
        journalEntries: [...state.journalEntries, ...journalForPayment(payment, state.accounts)],
      });
      return { ok: true };
    },

    applyReturnCredit: (returnId, invoiceId, amount) => {
      const state = get();
      const document = state.returns.find((item) => item.id === returnId && item.status === 'final');
      const invoice = state.invoices.find((item) => item.id === invoiceId);
      const kind = document?.kind === 'sale-return' ? 'sale' : 'purchase';
      const date = todayIso();
      if (date <= (state.settings.financialPeriodLock?.at(-1)?.through || '')) {
        return { ok: false, message: 'دورهٔ مالی تاریخ تخصیص بسته است.' };
      }
      if (!document || !invoice || invoice.id === document.originalInvoiceId || invoice.customerId !== document.customerId
        || invoice.kind !== kind || invoice.status === 'draft' || invoice.status === 'void'
        || date < normalizeDateKey(invoice.date) || date < normalizeDateKey(document.date)) {
        return { ok: false, message: 'فاکتور مقصد باید قطعی، هم‌نوع و متعلق به همان طرف‌حساب باشد.' };
      }
      if (!Number.isFinite(amount) || amount <= PAYMENT_EPSILON
        || amount > Math.min(returnRefundCapacity(document, state).available, paymentCapacity(invoice, state).available) + PAYMENT_EPSILON) {
        return { ok: false, message: 'مبلغ از اعتبار مرجوعی یا ماندهٔ قابل تسویهٔ فاکتور مقصد بیشتر است.' };
      }
      const direction = expectedPaymentDirection(invoice);
      const credit: Payment = {
        id: uid('returncredit'), documentNumber: get().reserveDocumentNumber(direction), invoiceId: invoice.id,
        returnCredit: { returnId: document.id, sourceInvoiceId: document.originalInvoiceId },
        customerId: invoice.customerId, date, method: 'return-credit', direction, amount,
        notes: 'تخصیص اعتبار مرجوعی ' + document.number,
      };
      const payments = [credit, ...state.payments];
      set({ payments, invoices: withInvoiceStatuses(state.invoices, payments, state.checks, state.returns, state.adjustments) });
      return { ok: true };
    },

    applyOpeningCredit: (invoiceId, amount) => {
      const state = get();
      const invoice = state.invoices.find((item) => item.id === invoiceId);
      const customer = invoice && state.customers.find((item) => item.id === invoice.customerId);
      const date = todayIso();
      if (date <= (state.settings.financialPeriodLock?.at(-1)?.through || '')) {
        return { ok: false, message: 'دورهٔ مالی تاریخ تخصیص بسته است.' };
      }
      if (!invoice || !customer || invoice.kind !== 'sale' || invoice.status === 'draft' || invoice.status === 'void'
        || date < normalizeDateKey(invoice.date)) {
        return { ok: false, message: 'برای تخصیص بستانکاری اول دوره، فاکتور فروش قطعی و طرف‌حساب معتبر لازم است.' };
      }
      const available = Math.min(openingCreditPosition(customer, state.payments).available, paymentCapacity(invoice, state).available);
      if (!Number.isFinite(amount) || amount <= PAYMENT_EPSILON || available <= PAYMENT_EPSILON || amount > available + PAYMENT_EPSILON) {
        return { ok: false, message: 'مبلغ از ماندهٔ بستانکاری اول دوره یا ماندهٔ قابل تسویهٔ فاکتور بیشتر است.' };
      }
      const payment: Payment = {
        id: uid('opening-credit'), documentNumber: state.reserveDocumentNumber('receipt'), invoiceId,
        customerId: customer.id, date, method: 'opening-credit', direction: 'receipt', amount: Math.min(amount, available),
        notes: 'تخصیص بستانکاری اول دوره',
      };
      const payments = [payment, ...state.payments];
      set({
        payments, invoices: withInvoiceStatuses(state.invoices, payments, state.checks, state.returns, state.adjustments),
        journalEntries: [...state.journalEntries, ...journalForPayment(payment, state.accounts)],
      });
      return { ok: true };
    },

    deletePayment: (id, reason) => {
      const state = get();
      const payment = state.payments.find((item) => item.id === id);
      if (!payment) return { ok: false, message: 'تراکنش پیدا نشد.' };
      if ((payment.returnCredit || payment.method === 'opening-credit') && payment.date <= (state.settings.financialPeriodLock?.at(-1)?.through || '')) {
        return { ok: false, message: 'تخصیص اعتبار در دورهٔ بسته قابل لغو نیست.' };
      }
      if (closedCreditByReceipt(state.adjustments).has(id)) return { ok: false, message: 'ابتدا سند بستن بستانکاری این دریافت را برگشت بزنید.' };
      if (!reason.trim()) return { ok: false, message: 'دلیل حذف تراکنش الزامی است.' };
      const payments = state.payments.filter((item) => item.id !== id);
      const reversals = reverseActiveSourceEntries(
        state.journalEntries,
        'payment',
        id,
        todayFa(),
        'حذف تراکنش ' + payment.documentNumber + ' — ' + reason.trim(),
        'status-reversal'
      );
      const checks = payment.checkId
        ? state.checks.map((check) => check.id === payment.checkId
          ? { ...check, notes: [check.notes?.trim(), 'تراکنش ' + payment.documentNumber + ' حذف شد: ' + reason.trim()].filter(Boolean).join('\n') }
          : check)
        : state.checks;
      set({
        payments,
        checks,
        invoices: withInvoiceStatuses(state.invoices, payments, checks, state.returns, state.adjustments),
        journalEntries: [...state.journalEntries, ...reversals],
      });
      return { ok: true };
    },

    upsertCheck: (check, statusDate) => {
      const state = get();
      if (!check.documentNumber?.trim()) return { ok: false, message: 'شماره سند چک الزامی است.' };
      if (state.checks.some((item) => item.id !== check.id && item.documentNumber?.trim() === check.documentNumber.trim())) {
        return { ok: false, message: 'شماره سند چک تکراری است.' };
      }
      const previous = state.checks.find((item) => item.id === check.id);
      const linkedPayment = state.payments.find((payment) => payment.checkId === check.id);
      if (!['pending', 'cleared', 'bounced'].includes(check.status)) return { ok: false, message: 'وضعیت چک معتبر نیست.' };
      let history = previous?.statusHistory;
      let date = typeof statusDate === 'string' ? normalizeDateKey(statusDate) : todayIso();
      if ((previous?.status || 'pending') !== check.status) {
        if (!history?.length && previous?.status === 'cleared' && linkedPayment) {
          const previousPosting = state.journalEntries.findLast((entry) => entry.sourceType === 'payment' && entry.sourceId === linkedPayment.id && entry.action === 'post');
          history = [{ date: normalizeDateKey(previousPosting?.date || linkedPayment.date), status: 'cleared' }];
        }
        const lastDate = history?.at(-1)?.date || '';
        const documentDate = linkedPayment ? normalizeDateKey(linkedPayment.date) : '';
        const earliest = lastDate > documentDate ? lastDate : documentDate;
        if (!statusDate && date < earliest) date = earliest;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date || date < earliest) {
          return { ok: false, message: 'تاریخ تغییر وضعیت چک معتبر نیست و باید پس از تاریخ سند و گردش قبلی باشد.' };
        }
        history = [...(history || []), { date, status: check.status }];
      }
      const saved = { ...check, statusHistory: history };

      if (linkedPayment && previous) {
        if (check.status !== 'cleared' && closedCreditByReceipt(state.adjustments).has(linkedPayment.id)) {
          return { ok: false, message: 'ابتدا سند بستن بستانکاری این دریافت را برگشت بزنید.' };
        }
        const structuralChange =
          previous.customerId !== check.customerId ||
          previous.direction !== check.direction ||
          Math.abs(Number(previous.amount) - Number(check.amount)) > 0.0001;
        if (structuralChange) {
          return {
            ok: false,
            message: 'چک به یک تراکنش متصل است؛ طرف حساب، نوع و مبلغ آن قابل تغییر نیست. وضعیت، سررسید و اطلاعات بانکی قابل ویرایش‌اند.',
          };
        }
        if (previous.status === 'bounced' && check.status !== 'bounced') {
          const customer = state.customers.find((item) => item.id === linkedPayment.customerId);
          if (linkedPayment.openingAllocation && (!customer || linkedPayment.openingAllocation > openingPaymentCapacity(customer, state, linkedPayment.id).available + PAYMENT_EPSILON)) {
            return { ok: false, message: 'ماندهٔ آزاد اول دوره برای فعال‌کردن دوبارهٔ چک کافی نیست.' };
          }
          for (const allocation of paymentAllocations(linkedPayment)) {
            const invoice = state.invoices.find((item) => item.id === allocation.invoiceId);
            if (invoice && allocation.amount > paymentCapacity(invoice, state, linkedPayment.id).available + PAYMENT_EPSILON) {
              return { ok: false, message: `ماندهٔ فاکتور ${invoice.number} برای فعال‌کردن دوبارهٔ این چک کافی نیست.` };
            }
          }
        }
      }

      const checks = previous
        ? state.checks.map((item) => (item.id === check.id ? saved : item))
        : [saved, ...state.checks];
      const invoices = withInvoiceStatuses(state.invoices, state.payments, checks, state.returns, state.adjustments);
      let journalEntries = state.journalEntries;
      if (linkedPayment) {
        const wasEffective = previous?.status === 'cleared';
        const isEffective = check.status === 'cleared';
        if (!wasEffective && isEffective) {
          journalEntries = [...journalEntries, ...journalForPayment({ ...linkedPayment, date }, state.accounts)];
        } else if (wasEffective && !isEffective) {
          journalEntries = [
            ...journalEntries,
            ...reverseActiveSourceEntries(
              journalEntries,
              'payment',
              linkedPayment.id,
              date,
              'برگشت اثر چک ' + check.number + ' پس از تغییر وضعیت',
              'status-reversal'
            ),
          ];
        }
      }
      set({ checks, invoices, journalEntries });
      return { ok: true };
    },

    deleteCheck: (id) => {
      const state = get();
      if (state.payments.some((payment) => payment.checkId === id)) {
        return { ok: false, message: 'این چک به تراکنش متصل است و قابل حذف نیست. ابتدا تراکنش مرتبط را حذف کنید.' };
      }
      const checks = state.checks.filter((check) => check.id !== id);
      set({ checks, invoices: withInvoiceStatuses(state.invoices, state.payments, checks, state.returns, state.adjustments) });
      return { ok: true };
    },

    linkPaymentToInvoice: (paymentId, invoiceId) => {
      const state = get();
      const payment = state.payments.find((item) => item.id === paymentId);
      if (!payment) return { ok: false, message: 'تراکنش پیدا نشد.' };
      if (payment.allocations !== undefined || payment.invoiceId) return { ok: false, message: 'برای تغییر فاکتورهای این تراکنش از تخصیص استفاده کنید.' };
      const invoice = state.invoices.find((item) => item.id === invoiceId);
      if (!invoice || invoice.customerId !== payment.customerId || expectedPaymentDirection(invoice) !== payment.direction) {
        return { ok: false, message: 'طرف‌حساب یا نوع فاکتور با این تراکنش سازگار نیست.' };
      }
      if (invoice.status === 'draft' || invoice.status === 'void') {
        return { ok: false, message: 'فقط فاکتور ثبت‌شده و معتبر قابل انتخاب است.' };
      }
      if (payment.method === 'check') {
        const check = state.checks.find((item) => item.id === payment.checkId);
        if (!check || check.status === 'bounced') return { ok: false, message: 'چک برگشتی یا نامعتبر قابل اتصال به فاکتور نیست.' };
      }
      if (closedCreditByReceipt(state.adjustments).has(payment.id) || !Number.isFinite(payment.amount) || payment.amount <= 0 || payment.amount > paymentCapacity(invoice, state).available + 0.0001) {
        return { ok: false, message: 'ماندهٔ قابل تسویهٔ فاکتور برای مبلغ این تراکنش کافی نیست.' };
      }

      const payments = state.payments.map((item) => item.id === payment.id ? { ...item, invoiceId } : item);
      const [updatedInvoice] = withInvoiceStatuses([invoice], payments, state.checks, state.returns, state.adjustments);
      const invoices = state.invoices.map((item) => item.id === invoice.id ? updatedInvoice : item);
      set({ payments, invoices });
      return { ok: true };
    },

    allocatePayment: (paymentId, allocations, openingAllocation = 0) => {
      const state = get();
      const payment = state.payments.find((item) => item.id === paymentId);
      if (!payment) return { ok: false, message: 'تراکنش پیدا نشد.' };
      if (payment.method === 'opening-credit') return { ok: false, message: 'برای تغییر تخصیص بستانکاری اول دوره، ابتدا سند تخصیص را لغو کنید.' };
      if (payment.refundOfReturnId || payment.returnCredit) return { ok: false, message: 'اتصال سند استرداد یا اعتبار مرجوعی تغییرپذیر نیست.' };
      const allocatable = payment.amount - (closedCreditByReceipt(state.adjustments).get(payment.id) ?? 0);
      if (!Number.isFinite(openingAllocation) || openingAllocation < 0 || !validPaymentAllocations(allocations, allocatable - openingAllocation)) {
        return { ok: false, message: 'سهم‌ها باید مثبت، برای فاکتورهای یکتا و در مجموع حداکثر برابر مبلغ تراکنش باشند.' };
      }
      if (openingAllocation > 0) {
        const customer = state.customers.find((item) => item.id === payment.customerId);
        if (payment.direction !== 'receipt' || !customer || customer.openingBalance <= 0 ||
          openingAllocation > openingPaymentCapacity(customer, state, payment.id).available + PAYMENT_EPSILON) {
          return { ok: false, message: 'سهم ماندهٔ اول دوره از مبلغ قابل تسویه بیشتر است یا این سند دریافت نیست.' };
        }
      }
      if ((allocations.length || openingAllocation > 0) && payment.method === 'check') {
        const check = state.checks.find((item) => item.id === payment.checkId);
        if (!check || check.status === 'bounced') return { ok: false, message: 'چک برگشتی یا نامعتبر قابل تخصیص نیست.' };
      }
      const affected = new Set(paymentAllocations(payment).map(({ invoiceId }) => invoiceId));
      for (const allocation of allocations) {
        const invoice = state.invoices.find((item) => item.id === allocation.invoiceId);
        if (!invoice || invoice.customerId !== payment.customerId || expectedPaymentDirection(invoice) !== payment.direction
          || invoice.status === 'draft' || invoice.status === 'void') {
          return { ok: false, message: 'طرف‌حساب، نوع یا وضعیت یکی از فاکتورهای انتخاب‌شده معتبر نیست.' };
        }
        if (allocation.amount > paymentCapacity(invoice, state, payment.id).available + PAYMENT_EPSILON) {
          return { ok: false, message: `سهم واردشده برای فاکتور ${invoice.number} از ماندهٔ قابل تسویه بیشتر است.` };
        }
        affected.add(invoice.id);
      }
      const updated = { ...payment, invoiceId: undefined, allocations: allocations.map(({ invoiceId, amount }) => ({ invoiceId, amount })),
        openingAllocation: openingAllocation || undefined };
      const payments = state.payments.map((item) => item.id === payment.id ? updated : item);
      const invoices = state.invoices.map((invoice) => affected.has(invoice.id)
        ? withInvoiceStatuses([invoice], payments, state.checks, state.returns, state.adjustments)[0]
        : invoice);
      set({ payments, invoices });
      return { ok: true };
    },

    repairPaymentInvoiceLinks: (links) => {
      const state = get();
      const invoiceById = new Map(state.invoices.map((invoice) => [invoice.id, invoice]));
      const requested = new Map<string, string>();
      for (const link of links) {
        if (requested.has(link.paymentId) && requested.get(link.paymentId) !== link.invoiceId) {
          return { ok: false, message: 'برای یک دریافت، چند فاکتور متفاوت پیشنهاد شده است.' };
        }
        requested.set(link.paymentId, link.invoiceId);
      }
      let updated = 0;
      const availableByInvoice = new Map<string, number>();
      const closed = closedCreditByReceipt(state.adjustments);
      let overallocatedInvoice: Invoice | undefined;
      const payments = state.payments.map((payment) => {
        const invoiceId = requested.get(payment.id);
        if (!invoiceId || payment.allocations !== undefined || payment.openingAllocation || payment.invoiceId || closed.has(payment.id)) return payment;
        const invoice = invoiceById.get(invoiceId);
        if (!invoice || invoice.customerId !== payment.customerId || invoice.status === 'draft' || invoice.status === 'void' || expectedPaymentDirection(invoice) !== payment.direction) return payment;
        if (payment.method === 'check' && !state.checks.some((check) => check.id === payment.checkId && check.status !== 'bounced')) return payment;
        const available = availableByInvoice.get(invoiceId) ?? paymentCapacity(invoice, state).available;
        if (payment.amount > available + PAYMENT_EPSILON) {
          overallocatedInvoice = invoice;
          return payment;
        }
        availableByInvoice.set(invoiceId, available - payment.amount);
        updated++;
        return { ...payment, invoiceId };
      });
      if (overallocatedInvoice) return { ok: false, message: `جمع دریافت‌های پیشنهادی برای فاکتور ${overallocatedInvoice.number} از ماندهٔ قابل تسویه بیشتر است.` };
      if (updated) set({ payments, invoices: withInvoiceStatuses(state.invoices, payments, state.checks, state.returns, state.adjustments) });
      return { ok: true, updated };
    },

  };
}
