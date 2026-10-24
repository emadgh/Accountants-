'use client';
import type { ComponentProps } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { SearchableSelect, type SearchableOption } from '@/components/ui/searchable-select';
import { useAccountingStore } from '@/lib/store';
import { inventoryAvailability } from '@/lib/domain/quote-reservations';
import { useReservationClock } from '@/hooks/use-reservation-clock';
import { money } from '@/lib/utils';
import type { Product } from '@/lib/types';
export function DocumentProductPicker({ products, invoiceId, quoteId, ...props }: Omit<ComponentProps<typeof SearchableSelect>, 'options'> & { products: readonly Product[]; invoiceId?: string; quoteId?: string }) {
  const data = useAccountingStore(useShallow((state) => ({ quotes: state.quotes, invoices: state.invoices })));
  const now = useReservationClock();
  const owner = quoteId || (invoiceId ? data.quotes.find((quote) => quote.linkedInvoiceId === invoiceId)?.id : undefined);
  const options: SearchableOption[] = [{value:'',label:'شرح دستی',description:'ردیف بدون اتصال به کالا/خدمت'}, ...products.filter(product => !product.archived || product.id === props.value).map(product => {
    const stock = inventoryAvailability({ ...data, products: [...products] }, product.id, now, owner);
    return {value:product.id,label:product.name,description:[product.code,product.kind === 'product' ? 'کالا · موجودی ' + money(stock.physical) + ' · رزرو دیگران ' + money(stock.reserved) + ' · قابل فروش ' + money(stock.available) : 'خدمت',product.unit].join(' · '),keywords:[product.code,product.name,product.sku,product.barcode,product.notes].filter(Boolean).join(' ')};
  })];
  return <SearchableSelect {...props} options={options} placeholder={props.placeholder || 'انتخاب کالا / خدمت…'} searchPlaceholder="جستجوی نام، کد یا بارکد…" />;
}
