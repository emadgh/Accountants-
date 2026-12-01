import type { AccountingData } from '../types';
import { formatPersianDate } from '../standards';
import { normalizeDateKey } from '../utils';

export function financialPeriodIssue(before: AccountingData, after: AccountingData) {
  const through = before.settings.financialPeriodLock?.at(-1)?.through;
  if (!through) return;
  const protectedDate = (date: string) => date === 'ابتدای دوره' || (!!date && normalizeDateKey(date) <= through);
  const hasChange = (
    original: readonly { id: string; date: string }[],
    next: readonly { id: string; date: string }[],
  ) => {
    if (original === next) return false;
    const remaining = new Map(original.map((entry) => [entry.id, entry]));
    for (const entry of next) {
      const current = remaining.get(entry.id);
      remaining.delete(entry.id);
      if ((protectedDate(entry.date) || (current && protectedDate(current.date)))
        && current !== entry && JSON.stringify(current) !== JSON.stringify(entry)) return true;
    }
    return [...remaining.values()].some((entry) => protectedDate(entry.date));
  };
  if (hasChange(before.journalEntries, after.journalEntries) || hasChange(before.stockMovements, after.stockMovements)) {
    return 'دورهٔ مالی تا ' + formatPersianDate(through) + ' بسته است. تاریخ ثبت باید پس از آن باشد.';
  }
}
