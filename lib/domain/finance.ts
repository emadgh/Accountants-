import {
  ensureBalanceClosureAccount,
  journalForCustomerAdjustment,
  journalForMoneyTransaction,
  reverseActiveSourceEntries
} from '../accounting';
import type {
  Account,
  AccountAdjustment,
  MoneyTransaction
} from '../types';
import {
  customerNetBalance,
  normalizeDateKey,
  uid as randomUid,
  todayFa
} from '../utils';

import type { DomainContext } from './engine';
import { withInvoiceStatuses } from './invoice-engine';
import { paymentCapacity, receiptEffectiveDate, unappliedReceiptAmount } from './payment-capacity';
import { PAYMENT_EPSILON, validPaymentAllocations } from '../payment-allocations';
import { closedCreditByReceipt, isBalanceClosureKind, isCreditClosureKind } from '../balance-closures';
import { todayIso } from '../standards';
import { settlementKind } from './settlement-accounts';
import { bankReconciliationPosition } from './bank-reconciliation';
import { nextRecurringDate, validBusinessDate, validRecurringTransaction } from './recurring-transactions';
import { hasRegisterDifference, registerPosition, validRegisterCount } from './register-closing';

export function financeActions({ set, get, uid = randomUid }: DomainContext): Pick<import('./shared').AccountingState,
  'addAdjustment' | 'closeInvoiceBalances' | 'closeCustomerCredit' | 'reverseBalanceClosure' | 'upsertAccount' | 'deleteAccount'
  | 'addMoneyTransaction' | 'voidMoneyTransaction' | 'setFinancialPeriodLock' | 'reconcileBank' | 'reverseBankReconciliation'
  | 'addRecurringTransaction' | 'pauseRecurringTransaction' | 'postRecurringTransaction' | 'closeRegister' | 'reverseRegisterClosing'> {
  const postCreditClosure = (state: ReturnType<DomainContext['get']>, record: AccountAdjustment) => {
    set({ adjustments: [record, ...state.adjustments], journalEntries: [...state.journalEntries, ...journalForCustomerAdjustment(record, state.accounts)] });
    return { ok: true };
  };
  const postClosures = (state: ReturnType<DomainContext['get']>, records: AccountAdjustment[]) => {
    const accounts = ensureBalanceClosureAccount(state.accounts, records[0].closure!.kind);
    const adjustments = [...records, ...state.adjustments];
    const invoiceIds = new Set(records.map((item) => item.closure!.invoiceId));
    const invoices = state.invoices.map((invoice) => invoiceIds.has(invoice.id)
      ? withInvoiceStatuses([invoice], state.payments, state.checks, state.returns, adjustments)[0] : invoice);
    set({ accounts, adjustments, invoices, journalEntries: [...state.journalEntries, ...records.flatMap((record) => journalForCustomerAdjustment(record, accounts))] });
    return { ok: true };
  };
  return {
    reconcileBank: (input) => {
      const { accounts, journalEntries, settings } = get();
      const account = accounts.find((item) => item.id === input?.accountId && item.active);
      if (!input || !account || settlementKind(account) !== 'bank' || typeof input.through !== 'string'
        || !/^\d{4}-\d{2}-\d{2}$/.test(input.through) || !Number.isFinite(Date.parse(input.through))
        || new Date(input.through).toISOString().slice(0, 10) !== input.through || input.through > todayIso()
        || !Number.isFinite(input.closingBalance) || !Array.isArray(input.lineKeys)
        || (input.reference !== undefined && typeof input.reference !== 'string')) {
        return { ok: false, message: 'حساب بانکی، تاریخ و ماندهٔ صورتحساب معتبر لازم است.' };
      }
      const reconciliations = settings.bankReconciliations ?? [];
      const { last, candidates, opening } = bankReconciliationPosition(reconciliations, journalEntries, account.id, input.through);
      const matches = new Set(input.lineKeys);
      const selected = candidates.filter((row) => matches.has(row.key));
      if ((last && input.through <= last.through) || matches.size !== input.lineKeys.length || selected.length !== matches.size
        || Math.abs(opening + selected.reduce((sum, row) => sum + row.amount, 0) - input.closingBalance) > PAYMENT_EPSILON) {
        return { ok: false, message: 'تاریخ باید پس از آخرین تطبیق باشد و اختلاف با ماندهٔ صورتحساب باید صفر شود.' };
      }
      set({ settings: { ...settings, bankReconciliations: [...reconciliations, {
        id: uid('bank-rec'), accountId: account.id, through: input.through, closingBalance: input.closingBalance,
        lineKeys: selected.map((row) => row.key), reference: input.reference?.trim(), createdAt: new Date().toISOString(),
      }] } });
      return { ok: true };
    },

    reverseBankReconciliation: (id, reason) => {
      const { settings } = get();
      const reconciliations = settings.bankReconciliations ?? [];
      const record = reconciliations.find((item) => item.id === id);
      const last = record && reconciliations.findLast((item) => item.accountId === record.accountId && !item.voidedAt);
      if (!record || last !== record || typeof reason !== 'string' || !reason.trim()) return { ok: false, message: 'برای برگشت آخرین مغایرت‌گیری، دلیل را وارد کنید.' };
      set({ settings: { ...settings, bankReconciliations: reconciliations.map((item) => item.id === id
        ? { ...item, voidedAt: new Date().toISOString(), voidReason: reason.trim() } : item) } });
      return { ok: true };
    },

    setFinancialPeriodLock: (through, reason) => {
      if (typeof through !== 'string' || (through && (!/^\d{4}-\d{2}-\d{2}$/.test(through) || !Number.isFinite(Date.parse(through))
        || new Date(through).toISOString().slice(0, 10) !== through || through > todayIso())) || typeof reason !== 'string' || !reason.trim()) {
        return { ok: false, message: 'تاریخ قفل تا امروز و دلیل تغییر را مشخص کنید.' };
      }
      const { settings } = get();
      const history = settings.financialPeriodLock ?? [];
      if ((history.at(-1)?.through ?? '') === through) return { ok: true };
      set({ settings: { ...settings, financialPeriodLock: [...history, { through, reason: reason.trim(), at: new Date().toISOString() }] } });
      return { ok: true };
    },

    closeInvoiceBalances: (input) => {
      const state = get();
      if (!input || !isBalanceClosureKind(input.kind) || typeof input.date !== 'string' || typeof input.note !== 'string' || !input.note.trim()) {
        return { ok: false, message: 'نوع، تاریخ و دلیل بستن مانده الزامی‌اند.' };
      }
      const customer = state.customers.find((item) => item.id === input.customerId);
      if (!customer) return { ok: false, message: 'طرف حساب پیدا نشد.' };
      const date = normalizeDateKey(input.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
        return { ok: false, message: 'تاریخ سند معتبر نیست.' };
      }
      const balance = customerNetBalance(customer.id, state.invoices, state.payments, state.checks, state.adjustments, customer.openingBalance, state.returns);
      if (!validPaymentAllocations(input.allocations, balance) || !input.allocations.length
        || input.allocations.some(({ amount }) => amount <= PAYMENT_EPSILON)) {
        return { ok: false, message: 'جمع مبالغ باید مثبت و حداکثر برابر ماندهٔ بدهی طرف حساب باشد.' };
      }
      for (const allocation of input.allocations) {
        const invoice = state.invoices.find((item) => item.id === allocation.invoiceId);
        if (!invoice || invoice.customerId !== customer.id || invoice.kind !== 'sale' || invoice.status === 'void' || invoice.status === 'draft'
          || date < normalizeDateKey(invoice.date)) return { ok: false, message: 'فاکتور فروش متعلق به این طرف حساب یا تاریخ سند معتبر نیست.' };
        if (allocation.amount > paymentCapacity(invoice, state).available + PAYMENT_EPSILON) {
          return { ok: false, message: `مبلغ بستن مانده از ماندهٔ آزاد فاکتور ${invoice.number} بیشتر است.` };
        }
      }
      const createdAt = new Date().toISOString();
      return postClosures(state, input.allocations.map(({ invoiceId, amount }) => ({
        id: uid('closure'), customerId: customer.id, date, amount: -amount, note: input.note.trim(), createdAt,
        closure: { invoiceId, kind: input.kind },
      })));
    },

    closeCustomerCredit: (input) => {
      const state = get();
      if (!input || !isCreditClosureKind(input.kind) || typeof input.date !== 'string'
        || typeof input.note !== 'string' || !input.note.trim() || !Number.isFinite(input.amount) || input.amount <= PAYMENT_EPSILON) {
        return { ok: false, message: 'نوع، مبلغ، تاریخ و دلیل بستن بستانکاری را وارد کنید.' };
      }
      const date = normalizeDateKey(input.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date > todayIso()) {
        return { ok: false, message: 'تاریخ سند باید معتبر و حداکثر امروز باشد.' };
      }
      const customer = state.customers.find((item) => item.id === input.customerId);
      if (!customer) return { ok: false, message: 'طرف حساب پیدا نشد.' };
      const balance = customerNetBalance(customer.id, state.invoices, state.payments, state.checks, state.adjustments, customer.openingBalance, state.returns);
      if (balance >= -PAYMENT_EPSILON || input.amount > -balance + PAYMENT_EPSILON) {
        return { ok: false, message: 'مبلغ از ماندهٔ بستانکاری طرف‌حساب بیشتر است.' };
      }
      const closed = closedCreditByReceipt(state.adjustments);
      const candidates = state.payments.filter((payment) => payment.customerId === customer.id && payment.direction === 'receipt')
        .map((payment) => ({ payment, date: receiptEffectiveDate(payment, state.checks) }))
        .filter((item) => item.date && item.date <= date)
        .sort((a, b) => a.date.localeCompare(b.date) || a.payment.id.localeCompare(b.payment.id));
      const receipts: NonNullable<AccountAdjustment['creditClosure']>['receipts'] = [];
      let remaining = input.amount;
      for (const { payment } of candidates) {
        const amount = Math.min(remaining, unappliedReceiptAmount(payment, state.checks, closed.get(payment.id) ?? 0));
        if (amount > 0) receipts.push({ paymentId: payment.id, amount });
        remaining -= amount;
        if (remaining <= 0) break;
      }
      if (!receipts.length || remaining > PAYMENT_EPSILON) return { ok: false, message: 'دریافت مؤثر و تخصیص‌نیافته تا تاریخ سند برای این مبلغ کافی نیست.' };
      return postCreditClosure(state, {
        id: uid('credit-closure'), customerId: customer.id, date, amount: input.amount - remaining, note: input.note.trim(),
        createdAt: new Date().toISOString(), creditClosure: { kind: input.kind, receipts },
      });
    },

    reverseBalanceClosure: (id, reason) => {
      const state = get();
      const original = state.adjustments.find((item) => item.id === id);
      const closure = original?.closure ?? original?.creditClosure;
      if (!original || !closure || closure.reversalOf || state.adjustments.some((item) => (item.closure ?? item.creditClosure)?.reversalOf === id)) {
        return { ok: false, message: 'این سند بستن مانده قابل برگشت نیست.' };
      }
      if (typeof reason !== 'string' || !reason.trim()) return { ok: false, message: 'دلیل برگشت را وارد کنید.' };
      const date = normalizeDateKey(todayFa());
      if (date < original.date) return { ok: false, message: 'تاریخ برگشت نمی‌تواند قبل از تاریخ سند باشد.' };
      const reversal = { ...original, id: uid('closure'), date, amount: -original.amount, note: reason.trim(), createdAt: new Date().toISOString() };
      if (original.creditClosure) return postCreditClosure(state, { ...reversal, creditClosure: { ...original.creditClosure, reversalOf: id } });
      return postClosures(state, [{ ...reversal, closure: { ...original.closure!, reversalOf: id } }]);
    },

    addAdjustment: (adjustment) => {
      const state = get();
      if (adjustment.closure !== undefined || adjustment.creditClosure !== undefined) return { ok: false, message: 'از عملیات بستن مانده استفاده کنید.' };
      if (!state.customers.some((customer) => customer.id === adjustment.customerId)) {
        return { ok: false, message: 'طرف حساب اصلاحیه پیدا نشد.' };
      }
      if (!Number.isFinite(adjustment.amount) || Math.abs(adjustment.amount) < 0.0001) {
        return { ok: false, message: 'مبلغ اصلاحیه باید بزرگ‌تر از صفر باشد.' };
      }
      if (!adjustment.note.trim()) {
        return { ok: false, message: 'ثبت دلیل اصلاحیه الزامی است.' };
      }
      const normalized: AccountAdjustment = {
        ...adjustment,
        amount: Number(adjustment.amount),
        note: adjustment.note.trim(),
        createdAt: adjustment.createdAt || new Date().toISOString(),
      };
      set({
        adjustments: [normalized, ...(state.adjustments || [])],
        journalEntries: [...state.journalEntries, ...journalForCustomerAdjustment(normalized, state.accounts)],
      });
      return { ok: true };
    },

    upsertAccount: (account) => {
      const state = get();
      const previous = state.accounts.find((item) => item.id === account.id);
      if (previous?.systemKey) return { ok: false, message: 'حساب سیستمی قابل تغییر ساختاری نیست.' };
      if (account.settlementKind !== undefined && (!['bank', 'cash'].includes(account.settlementKind) || account.type !== 'asset' || account.normalBalance !== 'debit')) {
        return { ok: false, message: 'حساب بانک یا صندوق باید دارایی با ماهیت بدهکار باشد.' };
      }
      if (previous && settlementKind(previous) && settlementKind(previous) !== settlementKind(account)
        && (state.journalEntries.some((entry) => entry.lines.some((line) => line.accountId === account.id))
          || state.payments.some((payment) => payment.settlementAccountId === account.id))) {
        return { ok: false, message: 'نوع بانک یا صندوق پس از استفاده در یک تراکنش قابل تغییر نیست.' };
      }
      if (!account.code.trim() || !account.name.trim()) return { ok: false, message: 'کد و نام حساب الزامی است.' };
      if (state.accounts.some((item) => item.id !== account.id && item.code.trim() === account.code.trim())) {
        return { ok: false, message: 'کد حساب تکراری است.' };
      }
      const normalized: Account = { ...account, systemKey: undefined };
      set({
        accounts: previous
          ? state.accounts.map((item) => item.id === account.id ? normalized : item)
          : [...state.accounts, normalized],
      });
      return { ok: true };
    },

    deleteAccount: (id) => {
      const state = get();
      const account = state.accounts.find((item) => item.id === id);
      if (!account) return { ok: false, message: 'حساب پیدا نشد.' };
      if (account.systemKey) return { ok: false, message: 'حساب سیستمی قابل حذف نیست.' };
      const usedInJournal = state.journalEntries.some((entry) => entry.lines.some((line) => line.accountId === id));
      const usedInMoney = state.moneyTransactions.some((transaction) => transaction.settlementAccountId === id || transaction.categoryAccountId === id);
      if (usedInJournal || usedInMoney || state.payments.some((payment) => payment.settlementAccountId === id)
        || state.settings.bankReconciliations?.some((record) => record.accountId === id)
        || state.settings.registerClosings?.some((record) => record.cashAccountId === id || record.cardAccountId === id)
        || state.settings.recurringTransactions?.some(({ transaction }) => [transaction.settlementAccountId, transaction.categoryAccountId].includes(id))) return { ok: false, message: 'حساب دارای گردش یا وابستگی است و قابل حذف نیست؛ آن را غیرفعال کنید.' };
      set({ accounts: state.accounts.filter((item) => item.id !== id) });
      return { ok: true };
    },

    addMoneyTransaction: (transaction) => {
      const state = get();
      if (!['income', 'expense', 'transfer'].includes(transaction.kind)) return { ok: false, message: 'نوع تراکنش معتبر نیست.' };
      const date = normalizeDateKey(transaction.date);
      if (!validBusinessDate(date)) {
        return { ok: false, message: 'تاریخ تراکنش معتبر نیست.' };
      }
      const amount = Number(transaction.amount || 0);
      if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: 'مبلغ باید بزرگ‌تر از صفر باشد.' };
      if (!transaction.description.trim()) return { ok: false, message: 'شرح تراکنش الزامی است.' };
      const settlement = state.accounts.find((account) => account.id === transaction.settlementAccountId && account.active);
      const category = state.accounts.find((account) => account.id === transaction.categoryAccountId && account.active);
      if (!settlement || settlement.type !== 'asset') return { ok: false, message: 'حساب صندوق/بانک معتبر انتخاب کنید.' };
      if (transaction.kind === 'transfer') {
        if (!category || !settlementKind(settlement) || !settlementKind(category) || settlement.id === category.id || transaction.projectId) {
          return { ok: false, message: 'برای انتقال، دو حساب متفاوت بانک یا صندوق انتخاب کنید.' };
        }
      } else if (!category || (transaction.kind === 'income' ? category.type !== 'revenue' : category.type !== 'expense')) {
        return { ok: false, message: transaction.kind === 'income' ? 'حساب درآمد معتبر انتخاب کنید.' : 'حساب هزینه معتبر انتخاب کنید.' };
      }
      const now = new Date().toISOString();
      const normalized: MoneyTransaction = {
        ...transaction,
        date,
        status: 'final',
        amount,
        description: transaction.description.trim(),
        createdAt: transaction.createdAt || now,
        updatedAt: now,
        voidedAt: undefined,
        voidReason: undefined,
      };
      const journal = journalForMoneyTransaction(normalized, state.accounts);
      if (!journal.length) return { ok: false, message: 'ثبت حسابداری تراکنش تراز نشد.' };
      set({
        moneyTransactions: [normalized, ...state.moneyTransactions],
        journalEntries: [...state.journalEntries, ...journal],
      });
      return { ok: true };
    },

    addRecurringTransaction: (template) => {
      const { accounts, settings } = get();
      const templates = settings.recurringTransactions || [];
      if (!validRecurringTransaction(template, accounts, true) || templates.some((item) => item.id === template.id)) {
        return { ok: false, message: 'تاریخ، فاصلهٔ تکرار، مبلغ و حساب‌های الگو را بررسی کنید.' };
      }
      set({ settings: { ...settings, recurringTransactions: [...templates, template] } });
      return { ok: true };
    },

    pauseRecurringTransaction: (id, paused) => {
      const { settings } = get();
      const templates = settings.recurringTransactions || [];
      if (typeof paused !== 'boolean' || !templates.some((item) => item.id === id)) return { ok: false, message: 'الگوی تکرار معتبر نیست.' };
      set({ settings: { ...settings, recurringTransactions: templates.map((item) => item.id === id ? { ...item, paused } : item) } });
      return { ok: true };
    },

    postRecurringTransaction: (id, expectedDate) => {
      const state = get();
      const templates = state.settings.recurringTransactions || [];
      const template = templates.find((item) => item.id === id);
      if (!template || template.paused || template.nextDate !== expectedDate || expectedDate > todayIso() || !validRecurringTransaction(template, state.accounts, true)) {
        return { ok: false, message: 'نوبت تراکنش تغییر کرده، هنوز سررسید نشده یا الگو غیرفعال است.' };
      }
      const nextDate = nextRecurringDate(expectedDate, template.intervalDays);
      if (!validBusinessDate(nextDate)) return { ok: false, message: 'تاریخ نوبت بعد معتبر نیست.' };
      const now = new Date().toISOString();
      const { kind, amount, description, reference, settlementAccountId, categoryAccountId } = template.transaction;
      const posted = state.addMoneyTransaction({ kind, amount, description, reference, settlementAccountId, categoryAccountId,
        id: uid('transaction'), date: expectedDate, status: 'final', createdAt: now, updatedAt: now });
      if (!posted.ok) return posted;
      set({ settings: { ...state.settings, recurringTransactions: templates.map((item) => item.id === id ? { ...item, nextDate } : item) } });
      return { ok: true };
    },

    closeRegister: (input) => {
      const state = get();
      const rows = state.settings.registerClosings || [];
      if (!validRegisterCount(input, state.accounts, true) || input.date > todayIso()) {
        return { ok: false, message: 'تاریخ، حساب‌ها و مبالغ شمارش‌شده را بررسی کنید.' };
      }
      if (rows.some((item) => !item.voidedAt && item.date === input.date
        && (item.cashAccountId === input.cashAccountId || item.cardAccountId === input.cardAccountId))) {
        return { ok: false, message: 'برای صندوق یا بانک انتخاب‌شده در این روز قبلاً بستن صندوق ثبت شده است.' };
      }
      const { expectedCash, expectedCard } = registerPosition(state, input.date, input.cashAccountId, input.cardAccountId);
      if (hasRegisterDifference(input, { expectedCash, expectedCard }) && !input.note.trim()) {
        return { ok: false, message: 'برای اختلاف مبلغ، علت یا توضیح وارد کنید.' };
      }
      set({ settings: { ...state.settings, registerClosings: [...rows, {
        id: uid('register'), date: input.date, cashAccountId: input.cashAccountId, cardAccountId: input.cardAccountId,
        countedCash: input.countedCash, countedCard: input.countedCard, note: input.note.trim(), expectedCash, expectedCard,
        createdAt: new Date().toISOString(),
      }] } });
      return { ok: true };
    },

    reverseRegisterClosing: (id, reason) => {
      const { settings } = get();
      const rows = settings.registerClosings || [];
      if (typeof reason !== 'string' || !reason.trim() || reason.length > 1000 || !rows.some((item) => item.id === id && !item.voidedAt)) {
        return { ok: false, message: 'رکورد فعال و دلیل لغو معتبر لازم است.' };
      }
      set({ settings: { ...settings, registerClosings: rows.map((item) => item.id === id
        ? { ...item, voidReason: reason.trim(), voidedAt: new Date().toISOString() } : item) } });
      return { ok: true };
    },

    voidMoneyTransaction: (id, reason) => {
      const state = get();
      const previous = state.moneyTransactions.find((item) => item.id === id);
      if (!previous || previous.status !== 'final') return { ok: false, message: 'تراکنش قطعی فعال پیدا نشد.' };
      if (!reason.trim()) return { ok: false, message: 'دلیل ابطال الزامی است.' };
      const now = new Date().toISOString();
      const transaction: MoneyTransaction = {
        ...previous,
        status: 'void',
        voidedAt: now,
        voidReason: reason.trim(),
        updatedAt: now,
      };
      const reversals = reverseActiveSourceEntries(
        state.journalEntries,
        'money-transaction',
        id,
        todayFa(),
        'ابطال ' + previous.description + ' — ' + reason.trim(),
        'void-reversal'
      );
      set({
        moneyTransactions: state.moneyTransactions.map((item) => item.id === id ? transaction : item),
        journalEntries: [...state.journalEntries, ...reversals],
      });
      return { ok: true };
    },

  };
}
