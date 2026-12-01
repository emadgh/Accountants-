'use client';
import { useSearchParams } from 'next/navigation';
import { replaceUrlQuery } from '@/hooks/use-url-value';
import { useAccountingNavigation } from './accounting-app';
import { InvoiceListView } from './management/invoice-list';
import { FilterChoices } from './ui/table-toolbar';
export function DocumentsView() {
  const search = useSearchParams(); const navigation = useAccountingNavigation();
  const kind = search.get('kind') === 'purchase' ? 'purchase' : 'sale';
  const changeKind = (next: string) => replaceUrlQuery((params) => {
    params.set('kind', next);
    for (const key of ['page', 'sort', 'direction']) params.delete(key);
  });
  return <InvoiceListView kind={kind} onView={(id) => navigation.viewInvoice(id, kind)}
    onEdit={(id) => navigation.editInvoice(id, kind)} onNew={() => navigation.newInvoice(kind)}
    choices={<FilterChoices label="نوع فاکتور" value={kind} onChange={changeKind} options={[
      { value: 'sale', label: 'فروش' },
      { value: 'purchase', label: 'خرید' },
    ]} />} />;
}
