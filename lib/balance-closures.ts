import type { AccountAdjustment, BalanceClosureKind } from './types';

export const balanceClosureLabels: Record<BalanceClosureKind, string> = {
  'small-difference': 'اختلاف خرد پرداخت',
  forgiveness: 'بخشودگی توافقی',
  'bad-debt': 'مطالبات سوخت‌شده',
};

export function isBalanceClosureKind(value: unknown): value is BalanceClosureKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(balanceClosureLabels, value);
}

export function invoiceBalanceClosures(invoiceId: string, adjustments: readonly AccountAdjustment[]) {
  return adjustments.filter((item) => item.closure?.invoiceId === invoiceId);
}

export function closedInvoiceAmount(invoiceId: string, adjustments: readonly AccountAdjustment[]) {
  return -invoiceBalanceClosures(invoiceId, adjustments).reduce((total, item) => total + item.amount, 0);
}
