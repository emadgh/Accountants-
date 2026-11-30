import type { Customer } from '@/lib/types';

export const archivedCustomersLabel = 'مشتریان آرشیوی';

export function groupCustomers<T extends { status?: Customer['status'] }>(customers: readonly T[]) {
  const active: T[] = [];
  const archived: T[] = [];
  for (const customer of customers) {
    (customer.status === 'archived' ? archived : active).push(customer);
  }
  return { active, archived };
}
