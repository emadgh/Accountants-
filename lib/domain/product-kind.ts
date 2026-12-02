import type { Invoice, Product, ProductKind } from '../types';

/** Changing the catalogue must not reinterpret a document already posted. */
export function productKindForInvoice(product: Product | undefined, invoice: Pick<Invoice, 'id' | 'status'>): ProductKind | undefined {
  const kinds = product?.invoiceKinds;
  return (invoice.status !== 'draft' && kinds && Object.hasOwn(kinds, invoice.id) ? kinds[invoice.id] : undefined) ?? product?.kind;
}

const productNumberFields = {
  salePrice: 'قیمت فروش',
  buyPrice: 'قیمت خرید',
  averageCost: 'میانگین بهای تمام‌شده',
  stock: 'موجودی',
  minStock: 'حداقل موجودی',
} as const;

export function productNumberIssues(product: Product, previous?: Product, raw?: Partial<Product>) {
  return (Object.keys(productNumberFields) as Array<keyof typeof productNumberFields>).flatMap((key) => {
    const value = product[key];
    if ((Number.isFinite(value) && value >= 0) || (previous !== undefined && value === previous[key])) return [];
    const kind = product.kind === 'service' ? 'خدمت' : 'کالا';
    const input = raw?.[key] ?? value;
    return [`${kind} «${product.name}» (${product.code})، ${productNumberFields[key]} (${key}) با مقدار «${String(input)}» معتبر نیست.`];
  });
}
