'use client';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Textarea, Select } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import type { Account, MoneyTransaction } from '@/lib/types';
import { settlementKind } from '@/lib/domain/settlement-accounts';

export type MoneyDraft = Pick<MoneyTransaction, 'kind' | 'date' | 'settlementAccountId' | 'categoryAccountId' | 'amount' | 'reference' | 'description'>;
export function MoneyTransactionFields({ value, onChange, accounts, currency, fixedKind = false, disabled = false, allowTransfer = true, dateLabel = 'تاریخ' }: {
  value: MoneyDraft; onChange: (draft: MoneyDraft) => void; accounts: Account[]; currency: string; fixedKind?: boolean; disabled?: boolean;
  allowTransfer?: boolean; dateLabel?: string;
}) {
  const transfer = value.kind === 'transfer';
  const categoriesFor = (kind: MoneyDraft['kind'], source: string) => accounts.filter((account) => account.active && (
    kind === 'transfer' ? account.id !== source && settlementKind(account) : account.type === (kind === 'income' ? 'revenue' : 'expense')));
  const categories = categoriesFor(value.kind, value.settlementAccountId);
  const settlement = accounts.filter((account) => account.active && account.type === 'asset' && (!transfer || settlementKind(account)));
  const patch = (update: Partial<MoneyDraft>) => onChange({ ...value, ...update });
  return <fieldset disabled={disabled} className="contents"><FieldGroup className="sm:col-span-2 sm:grid-cols-2">
    {!fixedKind && <Field label="نوع"><Select value={value.kind} onChange={(event) => {
      const kind = event.target.value as MoneyDraft['kind'];
      const source = accounts.find((account) => account.id === value.settlementAccountId);
      const settlementAccountId = kind === 'transfer' && !settlementKind(source)
        ? accounts.find((account) => account.active && settlementKind(account))?.id ?? '' : value.settlementAccountId;
      patch({ kind, settlementAccountId, categoryAccountId: categoriesFor(kind, settlementAccountId)[0]?.id || '' });
    }}><option value="income">درآمد</option><option value="expense">هزینه</option>{allowTransfer && <option value="transfer">انتقال داخلی</option>}</Select></Field>}
    <Field label={dateLabel}><JalaliDatePicker value={value.date} onChange={(date) => patch({ date })} /></Field>
    <Field label={transfer ? 'حساب مبدأ' : 'حساب صندوق / بانک'} error={!value.settlementAccountId ? 'حساب مبدأ یا تسویه را انتخاب کنید.' : undefined}><Select value={value.settlementAccountId} onChange={(event) => {
      const settlementAccountId = event.target.value;
      patch({ settlementAccountId, ...(transfer && settlementAccountId === value.categoryAccountId ? { categoryAccountId: '' } : {}) });
    }}><option value="">انتخاب حساب…</option>{settlement.map((account) => <option key={account.id} value={account.id}>{account.code} — {account.name}</option>)}</Select></Field>
    <Field label={transfer ? 'حساب مقصد' : 'سرفصل درآمد / هزینه'} error={!value.categoryAccountId ? 'حساب مقصد یا سرفصل را انتخاب کنید.' : undefined}><Select value={value.categoryAccountId} onChange={(event) => patch({ categoryAccountId: event.target.value })}><option value="">انتخاب حساب…</option>{categories.map((account) => <option key={account.id} value={account.id}>{account.code} — {account.name}</option>)}</Select></Field>
    <Field label={`مبلغ (${currency})`} error={!Number.isFinite(value.amount) || value.amount <= 0 ? 'مبلغ باید بیشتر از صفر باشد.' : undefined}><FormattedInput min={0} value={value.amount} onValueChange={(amount) => patch({ amount })} /></Field>
    <Field label="مرجع"><Input value={value.reference || ''} onChange={(event) => patch({ reference: event.target.value })} /></Field>
    <Field label="شرح *" className="sm:col-span-2" error={!value.description.trim() ? 'شرح را وارد کنید.' : undefined}><Textarea value={value.description} onChange={(event) => patch({ description: event.target.value })} /></Field>
  </FieldGroup></fieldset>;
}
