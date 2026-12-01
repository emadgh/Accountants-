import type { AccountAdjustment, BalanceClosureKind, CreditClosureKind } from './types';

export const balanceClosureLabels: Record<BalanceClosureKind, string> = {
  'small-difference': 'اختلاف خرد پرداخت',
  forgiveness: 'بخشودگی توافقی',
  'bad-debt': 'مطالبات سوخت‌شده',
};

export function isBalanceClosureKind(value: unknown): value is BalanceClosureKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(balanceClosureLabels, value);
}

export const creditClosureLabels: Record<CreditClosureKind, string> = {
  tip: 'انعام',
  rounding: 'رُند کردن مبلغ با موافقت مشتری',
  other: 'سایر اضافه‌دریافتی‌های مورد توافق',
};

export function isCreditClosureKind(value: unknown): value is CreditClosureKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(creditClosureLabels, value);
}

const closedCreditCache = new WeakMap<readonly AccountAdjustment[], ReadonlyMap<string, number>>();

export function closedCreditByReceipt(adjustments: readonly AccountAdjustment[]): ReadonlyMap<string, number> {
  const cached = closedCreditCache.get(adjustments);
  if (cached) return cached;
  const reversed = new Set(adjustments.flatMap((item) => item.creditClosure?.reversalOf ? [item.creditClosure.reversalOf] : []));
  const totals = new Map<string, number>();
  for (const item of adjustments) {
    if (!item.creditClosure || item.creditClosure.reversalOf || reversed.has(item.id) || !Array.isArray(item.creditClosure.receipts)) continue;
    for (const share of item.creditClosure.receipts) {
      if (share && typeof share.paymentId === 'string' && Number.isFinite(share.amount))
        totals.set(share.paymentId, (totals.get(share.paymentId) || 0) + share.amount);
    }
  }
  closedCreditCache.set(adjustments, totals);
  return totals;
}

export function invoiceBalanceClosures(invoiceId: string, adjustments: readonly AccountAdjustment[]) {
  return adjustments.filter((item) => item.closure?.invoiceId === invoiceId);
}

export function closedInvoiceAmount(invoiceId: string, adjustments: readonly AccountAdjustment[]) {
  return -invoiceBalanceClosures(invoiceId, adjustments).reduce((total, item) => total + item.amount, 0);
}
export function balanceClosureTotals(adjustments: readonly AccountAdjustment[]) {
  const totals: Record<BalanceClosureKind, number> = { 'small-difference': 0, forgiveness: 0, 'bad-debt': 0 };
  for (const item of adjustments) if (item.closure) totals[item.closure.kind] -= item.amount;
  return totals;
}
