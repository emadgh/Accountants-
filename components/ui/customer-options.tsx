import type { ReactNode } from 'react';
import type { Customer } from '@/lib/types';
import { archivedCustomersLabel, groupCustomers } from '@/lib/customer-groups';

export function CustomerOptions<T extends Pick<Customer, 'id' | 'name'> & Partial<Pick<Customer, 'status'>>>({
  customers, label,
}: { customers: readonly T[]; label?: (customer: T) => ReactNode }) {
  const { active, archived } = groupCustomers(customers);
  const option = (customer: T) => <option key={customer.id} value={customer.id}>{label ? label(customer) : customer.name}</option>;
  return <>{active.map(option)}{archived.length > 0 && <optgroup label={archivedCustomersLabel}>{archived.map(option)}</optgroup>}</>;
}
