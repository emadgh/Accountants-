'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { paymentSettlementKind, settlementKind } from '@/lib/domain/settlement-accounts';
import { useAccountingStore } from '@/lib/store';
import type { Payment } from '@/lib/types';
import { cn } from '@/lib/utils';

export function SettlementAccountSelect({ method, value, onChange, className, ...props }: Omit<ComponentPropsWithoutRef<'select'>, 'onChange' | 'value'> & {
  method: Payment['method'];
  value?: string;
  onChange: (value: string | undefined) => void;
}) {
  const accounts = useAccountingStore((state) => state.accounts);
  const kind = paymentSettlementKind(method);
  const choices = accounts.filter((item) => item.active && settlementKind(item) === kind);
  return <select {...props} className={cn('h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm', className)} value={value || ''} onChange={(event) => onChange(event.target.value || undefined)}>
    <option value="">{kind === 'cash' ? 'صندوق پیش‌فرض' : 'بانک پیش‌فرض'}</option>
    {choices.filter((item) => item.systemKey !== kind).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>;
}
