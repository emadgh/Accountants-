import type { Account, Payment } from '../types';

export function settlementKind(account: Account | undefined) {
  if (!account || account.type !== 'asset' || account.normalBalance !== 'debit') return;
  if (account.systemKey === 'bank' || account.systemKey === 'cash') return account.systemKey;
  if (account.systemKey) return;
  return account.settlementKind === 'bank' || account.settlementKind === 'cash' ? account.settlementKind : undefined;
}

export function paymentSettlementKind(method: Payment['method']) {
  return method === 'cash' ? 'cash' : 'bank';
}

export function validPaymentSettlement(accounts: readonly Account[], method: Payment['method'], accountId?: string, requireActive = true) {
  if (accountId === undefined) return true;
  const account = accounts.find((item) => item.id === accountId);
  return !!account && (!requireActive || account.active) && settlementKind(account) === paymentSettlementKind(method);
}
