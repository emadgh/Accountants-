import {
  ensureInvoicePostingAccounts,
  journalForInvoice,
  journalForPayment,
  journalForReturn,
  reverseActiveSourceEntries
} from '../accounting';
import { seedData } from '../data';
import { INVOICE_TEMPLATES, isInvoicePaperSize, isInvoiceTemplateId } from '../invoice-templates';
import { closedInvoiceAmount } from '../balance-closures';
import { paymentsByInvoice } from '../payment-allocations';
import { validCollectionFollowUp } from '../receivables';
import { formatDocumentNumber } from '../standards';
import type {
  BusinessSettings,
  Invoice,
  ReturnDocument
} from '../types';
import {
  invoiceOutstandingAmount,
  invoiceReservedByPendingChecks,
  invoiceTotal,
  normalizeDateKey,
  uid as randomUid,
  returnDocumentAmount
} from '../utils';

import type { DomainContext } from './engine';
import { retailWalkInCustomer } from './retail-customer';
import { validPaymentSettlement } from './settlement-accounts';
import { appendAudit, appendReturnAudit, applyInvoiceInventory, applyReturnInventory, isPosted, normalizeForDraft, normalizeReturnItems, partialInvoiceContentSignature, validateInstallments, validatePosting, validateReturn, withInvoiceStatuses } from './shared';

export function documentsActions({ set, get, uid = randomUid }: DomainContext): Pick<import('./shared').AccountingState, 'reserveDocumentNumber' | 'saveInvoiceDraft' | 'setInvoiceTemplate' | 'setInvoicePaperSize' | 'setPurchaseDueDate' | 'setCollectionFollowUp' | 'finalizeInvoice' | 'finalizeInvoiceWithPayment' | 'reviseInvoice' | 'voidInvoice' | 'deleteInvoice' | 'saveReturnDraft' | 'finalizeReturn' | 'voidReturn' | 'deleteReturn'> {
  return {
    reserveDocumentNumber: (key) => {
      const state = get();
      const current = state.settings.numbering[key] || seedData.settings.numbering[key];
      const used = new Set<string>();
      if (key === 'sale' || key === 'purchase') {
        state.invoices.filter((invoice) => invoice.kind === key).forEach((invoice) => used.add(invoice.number.trim()));
      } else if (key === 'quote') {
        state.quotes.forEach((quote) => used.add(quote.number.trim()));
      } else if (key === 'receipt' || key === 'payment') {
        state.payments
          .filter((payment) => payment.direction === key)
          .forEach((payment) => used.add(payment.documentNumber.trim()));
      } else {
        state.checks.forEach((check) => used.add(check.documentNumber.trim()));
      }

      let next = Math.max(1, Number(current.next || 1));
      let candidate = formatDocumentNumber({ ...current, next });
      while (used.has(candidate)) {
        next++;
        candidate = formatDocumentNumber({ ...current, next });
      }

      set({
        settings: {
          ...state.settings,
          numbering: {
            ...state.settings.numbering,
            [key]: { ...current, next: next + 1 },
          },
        },
      });
      return candidate;
    },

    saveInvoiceDraft: (invoice) => {
      const state = get();
      const previous = state.invoices.find((item) => item.id === invoice.id);
      if (previous && previous.status !== 'draft') {
        return { ok: false, message: 'سند قطعی را نمی‌توان به پیش‌نویس برگرداند. برای تغییر از ثبت Revision استفاده کنید.' };
      }
      if (!invoice.customerId || !state.customers.some((customer) => customer.id === invoice.customerId)) {
        return { ok: false, message: 'طرف حساب معتبر را انتخاب یا در همین فاکتور ایجاد کنید.' };
      }
      const schedule = validateInstallments(invoice);
      if (!schedule.ok) return schedule;

      const next = normalizeForDraft(invoice, previous);
      const invoices = previous
        ? state.invoices.map((item) => (item.id === next.id ? next : item))
        : [next, ...state.invoices];
      set({ invoices });
      return { ok: true, invoice: next };
    },

    setInvoiceTemplate: (id, templateId) => {
      if (!isInvoiceTemplateId(templateId)) return { ok: false, message: 'قالب فاکتور معتبر نیست.' };
      const state = get();
      const previous = state.invoices.find((invoice) => invoice.id === id);
      if (!previous) return { ok: false, message: 'فاکتور برای تغییر قالب پیدا نشد.' };
      if (previous.templateId === templateId) return { ok: true, invoice: previous };

      const previousLabel = INVOICE_TEMPLATES.find((template) => template.id === previous.templateId)?.label || 'کلاسیک';
      const nextLabel = INVOICE_TEMPLATES.find((template) => template.id === templateId)?.label || 'کلاسیک';
      const next: Invoice = {
        ...previous,
        templateId,
        updatedAt: new Date().toISOString(),
        auditTrail: appendAudit(previous, 'template_changed', previous.revision || 0, `قالب چاپ: ${previousLabel} ← ${nextLabel}`),
      };
      set({ invoices: state.invoices.map((invoice) => invoice.id === id ? next : invoice) });
      return { ok: true, invoice: next };
    },

    setInvoicePaperSize: (id, paperSize) => {
      if (!isInvoicePaperSize(paperSize)) return { ok: false, message: 'اندازه کاغذ فاکتور معتبر نیست.' };
      const state = get();
      const previous = state.invoices.find((invoice) => invoice.id === id);
      if (!previous) return { ok: false, message: 'فاکتور برای تغییر اندازه کاغذ پیدا نشد.' };
      const previousPaperSize = previous.paperSize || 'A4';
      if (previousPaperSize === paperSize) return { ok: true, invoice: previous };

      const next: Invoice = {
        ...previous,
        paperSize,
        updatedAt: new Date().toISOString(),
        auditTrail: appendAudit(previous, 'paper_size_changed', previous.revision || 0, `اندازه کاغذ: ${previousPaperSize} ← ${paperSize}`),
      };
      set({ invoices: state.invoices.map((invoice) => invoice.id === id ? next : invoice) });
      return { ok: true, invoice: next };
    },

    finalizeInvoice: (invoice) => {
      const state = get();
      const previous = state.invoices.find((item) => item.id === invoice.id);
      if (previous && previous.status !== 'draft') {
        return { ok: false, message: 'این فاکتور قبلاً قطعی شده است.' };
      }
      const schedule = validateInstallments(invoice);
      if (!schedule.ok) return schedule;

      const now = new Date().toISOString();
      const { projectMilestoneId, ...invoiceContent } = invoice;
      let projects = state.projects;
      if (projectMilestoneId !== undefined) {
        const project = state.projects.find((item) => item.id === invoice.projectId);
        const stage = project?.milestones?.find((item) => item.id === projectMilestoneId);
        if (invoice.kind !== 'sale' || !project || project.customerId !== invoice.customerId || !stage?.approvedAt || project.status === 'cancelled'
          || (stage.invoiceId && state.invoices.some((item) => item.id === stage.invoiceId && item.status !== 'void'))) {
          return { ok: false, message: 'مرحله پروژه باید تأیید شده، متعلق به همین مشتری و بدون فاکتور قطعی باشد.' };
        }
        projects = state.projects.map((item) => item.id === project.id ? {
          ...item,
          updatedAt: now,
          milestones: item.milestones?.map((row) => row.id === stage.id ? { ...row, invoiceId: invoice.id } : row),
        } : item);
      }
      const revision = Math.max(1, previous?.revision || invoice.revision || 0);
      const base: Invoice = {
        ...invoiceContent,
        status: 'final',
        postingVersion: 2,
        revision,
        finalizedAt: previous?.finalizedAt || now,
        voidedAt: undefined,
        voidReason: undefined,
        createdAt: previous?.createdAt || invoice.createdAt || now,
        updatedAt: now,
        auditTrail: previous?.auditTrail || invoice.auditTrail || [],
      };
      const next: Invoice = { ...base, auditTrail: appendAudit(base, 'finalized', revision) };
      const valid = validatePosting(state.customers, state.products, next, state.invoices);
      if (!valid.ok) return valid;

      const inventory = applyInvoiceInventory(state.products, state.stockMovements, next, 1, 'finalize');
      if (!inventory.ok) return { ok: false, message: inventory.message };
      const merged = previous
        ? state.invoices.map((item) => (item.id === next.id ? next : item))
        : [next, ...state.invoices];
      const invoices = withInvoiceStatuses(merged, state.payments, state.checks, state.returns, state.adjustments);
      const saved = invoices.find((item) => item.id === next.id) || next;
      const newMovements = inventory.stockMovements.slice(state.stockMovements.length);
      const accounts = ensureInvoicePostingAccounts(state.accounts);
      const journalEntries = [
        ...state.journalEntries,
        ...journalForInvoice(next, state.products, newMovements, accounts, 'post'),
      ];
      set({ accounts, products: inventory.products, stockMovements: inventory.stockMovements, invoices, journalEntries, projects });
      return { ok: true, invoice: saved };
    },

    finalizeInvoiceWithPayment: (invoice, payment) => {
      const state = get();
      if (invoice.kind !== 'sale' || invoice.projectMilestoneId !== undefined) return { ok: false, message: 'فروش سریع فقط برای فاکتور فروش عادی است.' };
      const walkIn = invoice.customerId === retailWalkInCustomer.id;
      const existingCustomer = state.customers.find((item) => item.id === invoice.customerId);
      if (walkIn && existingCustomer?.status === 'archived') return { ok: false, message: 'مشتری گذری بایگانی شده است.' };
      const newCustomer = walkIn && !existingCustomer ? { ...retailWalkInCustomer } : undefined;
      if (newCustomer) {
        const codes = new Set(state.customers.map((item) => item.code));
        while (codes.has(newCustomer.code)) newCustomer.code += '_';
      }
      const customers = newCustomer ? [...state.customers, newCustomer] : state.customers;
      const receipts = Array.isArray(payment) ? payment : payment ? [payment] : [];
      if (receipts.length > 2 || new Set(receipts.map((item) => item?.method)).size !== receipts.length) {
        return { ok: false, message: 'برای هر روش دریافت یک مبلغ ثبت کنید.' };
      }
      const previous = state.invoices.find((item) => item.id === invoice.id);
      if (previous && previous.status !== 'draft') return { ok: false, message: 'این فاکتور قبلاً قطعی شده است.' };
      const schedule = validateInstallments(invoice);
      if (!schedule.ok) return schedule;
      const now = new Date().toISOString();
      const revision = Math.max(1, previous?.revision || invoice.revision || 0);
      const base: Invoice = {
        ...invoice, status: 'final', postingVersion: 2, revision, finalizedAt: previous?.finalizedAt || now,
        voidedAt: undefined, voidReason: undefined, createdAt: previous?.createdAt || invoice.createdAt || now,
        updatedAt: now, auditTrail: previous?.auditTrail || invoice.auditTrail || [],
      };
      const next: Invoice = { ...base, auditTrail: appendAudit(base, 'finalized', revision) };
      const valid = validatePosting(customers, state.products, next, state.invoices);
      if (!valid.ok) return valid;
      const saleSequence = state.settings.numbering.sale;
      const receiptSequence = state.settings.numbering.receipt;
      if (invoice.number !== formatDocumentNumber(saleSequence) || receipts.some((item, index) => item?.documentNumber !== formatDocumentNumber({ ...receiptSequence, next: receiptSequence.next + index }))) {
        return { ok: false, message: 'شماره اسناد تغییر کرده است؛ فروش را دوباره ثبت کنید.' };
      }
      const receiptIds = new Set<string>();
      for (const payment of receipts) {
        if (!payment || !['cash', 'card'].includes(payment.method) || payment.checkId) return { ok: false, message: 'فروش سریع فقط دریافت نقد یا کارت را می‌پذیرد.' };
        if (!validPaymentSettlement(state.accounts, payment.method, payment.settlementAccountId)) return { ok: false, message: 'حساب دریافت با روش تسویه سازگار نیست.' };
        if (payment.refundOfReturnId !== undefined || payment.returnCredit !== undefined || payment.projectId !== undefined || payment.allocations !== undefined || payment.openingAllocation !== undefined || payment.invoiceId !== next.id || payment.customerId !== next.customerId || payment.direction !== 'receipt') {
          return { ok: false, message: 'مشخصات دریافت با فاکتور فروش همخوانی ندارد.' };
        }
        if (!Number.isFinite(payment.amount) || payment.amount <= 0 || payment.amount > invoiceTotal(next)) {
          return { ok: false, message: 'مبلغ دریافت معتبر نیست.' };
        }
        if (!payment.id || receiptIds.has(payment.id) || state.payments.some((item) => item.id === payment.id || item.documentNumber === payment.documentNumber)) {
          return { ok: false, message: 'شناسه یا شماره سند دریافت تکراری است.' };
        }
        receiptIds.add(payment.id);
      }
      const received = receipts.reduce((sum, item) => sum + item.amount, 0);
      const outstanding = invoiceOutstandingAmount(next, state.payments, state.checks, state.returns, state.adjustments);
      const reserved = invoiceReservedByPendingChecks(next, state.payments, state.checks);
      if (receipts.length && received > outstanding - reserved + 0.0001) return { ok: false, message: 'جمع دریافت‌ها از مانده آزاد فاکتور بیشتر است.' };
      if (walkIn && Math.abs(received - invoiceTotal(next)) > 0.0001) return { ok: false, message: 'فروش به مشتری گذری باید کامل تسویه شود.' };
      const inventory = applyInvoiceInventory(state.products, state.stockMovements, next, 1, 'finalize');
      if (!inventory.ok) return { ok: false, message: inventory.message };
      const merged = previous
        ? state.invoices.map((item) => item.id === next.id ? next : item)
        : [next, ...state.invoices];
      const payments = [...receipts, ...state.payments];
      const invoices = withInvoiceStatuses(merged, payments, state.checks, state.returns, state.adjustments);
      const saved = invoices.find((item) => item.id === next.id) || next;
      const newMovements = inventory.stockMovements.slice(state.stockMovements.length);
      const accounts = ensureInvoicePostingAccounts(state.accounts);
      const journalEntries = [
        ...state.journalEntries,
        ...journalForInvoice(next, state.products, newMovements, accounts, 'post'),
        ...receipts.flatMap((item) => journalForPayment(item, accounts)),
      ];
      const settings: BusinessSettings = {
        ...state.settings,
        numbering: {
          ...state.settings.numbering,
          sale: { ...saleSequence, next: saleSequence.next + 1 },
          ...(receipts.length ? { receipt: { ...receiptSequence, next: receiptSequence.next + receipts.length } } : {}),
        },
      };
      set({ settings, customers, accounts, products: inventory.products, stockMovements: inventory.stockMovements, invoices, payments, journalEntries });
      return { ok: true, invoice: saved };
    },

    setPurchaseDueDate: (id, value) => {
      const state = get();
      const invoice = state.invoices.find((item) => item.id === id);
      if (!invoice || invoice.kind !== 'purchase' || !['final', 'partial'].includes(invoice.status) || invoice.installments?.length) {
        return { ok: false, message: 'امکان تغییر سررسید این فاکتور خرید وجود ندارد.' };
      }
      if (typeof value !== 'string') return { ok: false, message: 'تاریخ سررسید معتبر نیست.' };
      const dueDate = value || undefined;
      if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(dueDate))
        || new Date(dueDate).toISOString().slice(0, 10) !== dueDate || dueDate < normalizeDateKey(invoice.date))) {
        return { ok: false, message: 'سررسید باید تاریخ معتبر و در روز فاکتور یا پس از آن باشد.' };
      }
      if (invoice.dueDate === dueDate) return { ok: true, invoice };
      const revision = Math.max(1, invoice.revision || 1) + 1;
      const next = { ...invoice, dueDate, revision, updatedAt: new Date().toISOString(),
        auditTrail: appendAudit(invoice, 'revised', revision, dueDate ? 'تغییر سررسید خرید به ' + dueDate : 'پاک‌کردن سررسید خرید') };
      set({ invoices: state.invoices.map((item) => item.id === id ? next : item) });
      return { ok: true, invoice: next };
    },

    setCollectionFollowUp: (id, followUp) => {
      const { invoices } = get();
      const invoice = invoices.find((item) => item.id === id);
      if (!invoice || invoice.kind !== 'sale' || !isPosted(invoice.status)) {
        return { ok: false, message: 'فاکتور فروش قطعی پیدا نشد.' };
      }
      if (!validCollectionFollowUp(followUp)) return { ok: false, message: 'تاریخ پیگیری یا متن یادداشت معتبر نیست. یادداشت تا ۵۰۰ نویسه مجاز است.' };
      const { nextDate } = followUp;
      const note = followUp.note.trim();
      const collectionFollowUp = note || nextDate ? { note, nextDate } : undefined;
      set({ invoices: invoices.map((item) => item === invoice ? { ...invoice, collectionFollowUp } : item) });
      return { ok: true };
    },

    reviseInvoice: (invoice, reason) => {
      const state = get();
      const previous = state.invoices.find((item) => item.id === invoice.id);
      if (!previous || !isPosted(previous.status)) {
        return { ok: false, message: 'فقط فاکتور قطعی قابل Revision است.' };
      }
      if (previous.status === 'settled') {
        return { ok: false, message: 'فاکتور تسویه‌شده قابل ویرایش نیست.' };
      }
      if (!reason.trim()) return { ok: false, message: 'دلیل ویرایش سند قطعی را وارد کنید.' };
      if (previous.status === 'partial') {
        if (partialInvoiceContentSignature(previous) !== partialInvoiceContentSignature(invoice)) {
          return { ok: false, message: 'در فاکتور بخشی‌تسویه فقط توضیحات و سررسید کلی قابل ویرایش‌اند.' };
        }
        const revision = Math.max(1, previous.revision || 1) + 1;
        const next: Invoice = {
          ...previous,
          notes: invoice.notes,
          dueDate: invoice.dueDate,
          revision,
          updatedAt: new Date().toISOString(),
          auditTrail: appendAudit(previous, 'revised', revision, reason),
        };
        const invoices = withInvoiceStatuses(
          state.invoices.map((item) => item.id === next.id ? next : item),
          state.payments,
          state.checks,
          state.returns,
          state.adjustments
        );
        const saved = invoices.find((item) => item.id === next.id) || next;
        set({ invoices });
        return { ok: true, invoice: saved };
      }
      if (state.returns.some((document) => document.originalInvoiceId === invoice.id && document.status === 'final')) {
        return { ok: false, message: 'این فاکتور مرجوعی قطعی دارد. ابتدا اسناد مرجوعی مرتبط را ابطال کنید.' };
      }
      if (invoice.number.trim() !== previous.number.trim()) {
        return { ok: false, message: 'شماره فاکتور قطعی قابل تغییر نیست.' };
      }

      const reversedInventory = applyInvoiceInventory(state.products, state.stockMovements, previous, -1, 'revision-reversal');
      if (!reversedInventory.ok) return { ok: false, message: reversedInventory.message };
      const baseProducts = reversedInventory.products;
      const now = new Date().toISOString();
      const revision = Math.max(1, previous.revision || 1) + 1;
      const base: Invoice = {
        ...invoice,
        number: previous.number,
        collectionFollowUp: previous.collectionFollowUp,
        postingVersion: previous.postingVersion,
        status: previous.status,
        revision,
        finalizedAt: previous.finalizedAt || previous.updatedAt || now,
        voidedAt: undefined,
        voidReason: undefined,
        createdAt: previous.createdAt,
        updatedAt: now,
        auditTrail: previous.auditTrail || [],
      };
      const next: Invoice = { ...base, auditTrail: appendAudit(base, 'revised', revision, reason) };
      const valid = validatePosting(state.customers, baseProducts, next, state.invoices);
      if (!valid.ok) return valid;

      const appliedInventory = applyInvoiceInventory(baseProducts, reversedInventory.stockMovements, next, 1, 'revision');
      if (!appliedInventory.ok) return { ok: false, message: appliedInventory.message };
      const merged = state.invoices.map((item) => (item.id === next.id ? next : item));
      const invoices = withInvoiceStatuses(merged, state.payments, state.checks, state.returns, state.adjustments);
      const saved = invoices.find((item) => item.id === next.id) || next;
      const reversals = reverseActiveSourceEntries(
        state.journalEntries,
        'invoice',
        previous.id,
        next.date,
        'برگشت ثبت قبلی فاکتور ' + previous.number,
        'revision-reversal'
      );
      const newMovements = appliedInventory.stockMovements.slice(reversedInventory.stockMovements.length);
      const posts = journalForInvoice(next, baseProducts, newMovements, state.accounts, 'revision-post');
      set({
        products: appliedInventory.products,
        stockMovements: appliedInventory.stockMovements,
        invoices,
        journalEntries: [...state.journalEntries, ...reversals, ...posts],
      });
      return { ok: true, invoice: saved };
    },

    voidInvoice: (id, reason) => {
      const state = get();
      const previous = state.invoices.find((item) => item.id === id);
      if (!previous || !isPosted(previous.status)) {
        return { ok: false, message: 'فقط فاکتور قطعی قابل ابطال است.' };
      }
      if (!reason.trim()) return { ok: false, message: 'دلیل ابطال را وارد کنید.' };
      if (closedInvoiceAmount(id, state.adjustments) > 0.0001) {
        return { ok: false, message: 'ابتدا سند بستن ماندهٔ این فاکتور را برگشت بزنید.' };
      }
      if (paymentsByInvoice(state.payments).has(id)) {
        return { ok: false, message: 'این فاکتور دریافت/پرداخت متصل دارد. ابتدا تخصیص تراکنش‌های مرتبط را بردارید.' };
      }
      if (state.returns.some((document) => document.originalInvoiceId === id && document.status === 'final')) {
        return { ok: false, message: 'این فاکتور مرجوعی قطعی دارد. ابتدا اسناد مرجوعی مرتبط را ابطال کنید.' };
      }

      const now = new Date().toISOString();
      const revision = Math.max(1, previous.revision || 1);
      const base: Invoice = {
        ...previous,
        status: 'void',
        voidedAt: now,
        voidReason: reason.trim(),
        updatedAt: now,
      };
      const next: Invoice = { ...base, auditTrail: appendAudit(base, 'voided', revision, reason) };
      const inventory = applyInvoiceInventory(state.products, state.stockMovements, previous, -1, 'void-reversal');
      if (!inventory.ok) return { ok: false, message: inventory.message };
      const invoices = state.invoices.map((item) => (item.id === id ? next : item));
      const reversals = reverseActiveSourceEntries(
        state.journalEntries,
        'invoice',
        previous.id,
        next.date,
        'ابطال فاکتور ' + previous.number + ' — ' + reason.trim(),
        'void-reversal'
      );
      set({
        products: inventory.products,
        stockMovements: inventory.stockMovements,
        invoices,
        journalEntries: [...state.journalEntries, ...reversals],
      });
      return { ok: true, invoice: next };
    },

    deleteInvoice: (id) => {
      const state = get();
      const previous = state.invoices.find((item) => item.id === id);
      if (!previous) return { ok: false, message: 'فاکتور پیدا نشد.' };
      if (previous.status !== 'draft') {
        return { ok: false, message: 'فاکتور قطعی یا ابطال‌شده حذف نمی‌شود. برای اسناد قطعی از ابطال استفاده کنید.' };
      }
      set({
        invoices: state.invoices.filter((item) => item.id !== id),
        quotes: state.quotes.map((quote) => quote.linkedInvoiceId === id ? { ...quote, status: 'cancelled', linkedInvoiceId: undefined, updatedAt: new Date().toISOString() } : quote),
      });
      return { ok: true };
    },

    saveReturnDraft: (document) => {
      const state = get();
      const previous = state.returns.find((item) => item.id === document.id);
      if (previous && previous.status !== 'draft') {
        return { ok: false, message: 'سند مرجوعی قطعی قابل بازگشت به پیش‌نویس نیست.' };
      }
      const originalInvoice = state.invoices.find((invoice) => invoice.id === document.originalInvoiceId);
      if (!originalInvoice || !isPosted(originalInvoice.status)) {
        return { ok: false, message: 'فاکتور اصلی معتبر و قطعی پیدا نشد.' };
      }
      const now = new Date().toISOString();
      const base: ReturnDocument = {
        ...document,
        kind: originalInvoice.kind === 'sale' ? 'sale-return' : 'purchase-return',
        status: 'draft',
        originalInvoiceNumber: originalInvoice.number,
        customerId: originalInvoice.customerId,
        customerName: originalInvoice.customerName,
        items: normalizeReturnItems(document, originalInvoice),
        totalAmount: 0,
        createdAt: previous?.createdAt || document.createdAt || now,
        updatedAt: now,
        finalizedAt: undefined,
        voidedAt: undefined,
        voidReason: undefined,
        auditTrail: previous?.auditTrail || document.auditTrail || [],
      };
      const next = { ...base, auditTrail: appendReturnAudit(base, previous ? 'draft_saved' : 'created') };
      const returns = previous
        ? state.returns.map((item) => item.id === next.id ? next : item)
        : [next, ...state.returns];
      set({ returns });
      return { ok: true, returnDocument: next };
    },

    finalizeReturn: (document) => {
      const state = get();
      const previous = state.returns.find((item) => item.id === document.id);
      if (previous && previous.status !== 'draft') {
        return { ok: false, message: 'این سند مرجوعی قبلاً قطعی شده است.' };
      }
      const originalInvoice = state.invoices.find((invoice) => invoice.id === document.originalInvoiceId);
      const valid = validateReturn(document, originalInvoice, state.returns);
      if (!valid.ok || !originalInvoice) return valid;

      const now = new Date().toISOString();
      const items = normalizeReturnItems(document, originalInvoice);
      const base: ReturnDocument = {
        ...document,
        kind: originalInvoice.kind === 'sale' ? 'sale-return' : 'purchase-return',
        status: 'final',
        originalInvoiceNumber: originalInvoice.number,
        customerId: originalInvoice.customerId,
        customerName: originalInvoice.customerName,
        items,
        totalAmount: returnDocumentAmount(originalInvoice, items),
        createdAt: previous?.createdAt || document.createdAt || now,
        updatedAt: now,
        finalizedAt: now,
        voidedAt: undefined,
        voidReason: undefined,
        auditTrail: previous?.auditTrail || document.auditTrail || [],
      };
      const next: ReturnDocument = { ...base, auditTrail: appendReturnAudit(base, 'finalized') };
      const inventory = applyReturnInventory(state.products, state.stockMovements, next, originalInvoice, 1, 'return-finalize');
      if (!inventory.ok) return { ok: false, message: inventory.message };

      const returns = previous
        ? state.returns.map((item) => item.id === next.id ? next : item)
        : [next, ...state.returns];
      const invoices = withInvoiceStatuses(state.invoices, state.payments, state.checks, returns, state.adjustments);
      const newMovements = inventory.stockMovements.slice(state.stockMovements.length);
      const journalEntries = [
        ...state.journalEntries,
        ...journalForReturn(next, originalInvoice, state.products, newMovements, state.accounts),
      ];
      set({ returns, invoices, products: inventory.products, stockMovements: inventory.stockMovements, journalEntries });
      return { ok: true, returnDocument: next };
    },

    voidReturn: (id, reason) => {
      const state = get();
      const previous = state.returns.find((item) => item.id === id);
      if (!previous || previous.status !== 'final') {
        return { ok: false, message: 'فقط سند مرجوعی قطعی قابل ابطال است.' };
      }
      if (state.payments.some((payment) => payment.refundOfReturnId === id || payment.returnCredit?.returnId === id)) {
        return { ok: false, message: 'ابتدا استرداد یا تخصیص اعتبار مرتبط را لغو کنید.' };
      }
      if (!reason.trim()) return { ok: false, message: 'دلیل ابطال مرجوعی الزامی است.' };
      const originalInvoice = state.invoices.find((invoice) => invoice.id === previous.originalInvoiceId);
      if (!originalInvoice) return { ok: false, message: 'فاکتور اصلی پیدا نشد.' };

      const now = new Date().toISOString();
      const base: ReturnDocument = {
        ...previous,
        status: 'void',
        voidedAt: now,
        voidReason: reason.trim(),
        updatedAt: now,
      };
      const next: ReturnDocument = { ...base, auditTrail: appendReturnAudit(base, 'voided', reason) };
      const inventory = applyReturnInventory(state.products, state.stockMovements, previous, originalInvoice, -1, 'return-void-reversal');
      if (!inventory.ok) return { ok: false, message: inventory.message };
      const returns = state.returns.map((item) => item.id === id ? next : item);
      const invoices = withInvoiceStatuses(state.invoices, state.payments, state.checks, returns, state.adjustments);
      const reversals = reverseActiveSourceEntries(
        state.journalEntries,
        'return',
        previous.id,
        next.date,
        'ابطال سند مرجوعی ' + previous.number + ' — ' + reason.trim(),
        'void-reversal'
      );
      set({
        returns,
        invoices,
        products: inventory.products,
        stockMovements: inventory.stockMovements,
        journalEntries: [...state.journalEntries, ...reversals],
      });
      return { ok: true, returnDocument: next };
    },

    deleteReturn: (id) => {
      const state = get();
      const previous = state.returns.find((item) => item.id === id);
      if (!previous) return { ok: false, message: 'سند مرجوعی پیدا نشد.' };
      if (previous.status !== 'draft') return { ok: false, message: 'فقط پیش‌نویس مرجوعی قابل حذف است.' };
      set({ returns: state.returns.filter((item) => item.id !== id) });
      return { ok: true };
    },

  };
}
