import type { Invoice, ReturnItem } from '../types';
import { invoiceLineNet } from '../utils';

export function invoicePostingParts(invoice: Invoice, returned?: readonly ReturnItem[]) {
  const subtotal = invoice.items.reduce((sum, item) => sum + invoiceLineNet(item), 0);
  const discountFactor = subtotal ? (subtotal - invoice.discount) / subtotal : 0;
  const returnedQuantities = new Map<string, number>();
  for (const item of returned ?? []) returnedQuantities.set(item.originalItemId, (returnedQuantities.get(item.originalItemId) ?? 0) + item.qty);
  const rows = invoice.items.map((item) => {
    const net = invoiceLineNet(item);
    const quantity = returned ? returnedQuantities.get(item.id) ?? 0 : item.qty;
    const weight = net * (item.qty > 0 ? quantity / item.qty : 0);
    const discounted = weight * discountFactor;
    const shipping = subtotal ? invoice.shipping * weight / subtotal : 0;
    return { item, weight, discounted, shipping, cost: discounted + shipping };
  });
  const weight = rows.reduce((sum, row) => sum + row.weight, 0);
  const ratio = returned ? subtotal > 0 ? weight / subtotal : 0 : 1;
  const financeCharge = rows.filter(({ item }) => item.id === `installment-financing-${invoice.id}`)
    .reduce((sum, row) => sum + row.discounted, 0);
  return {
    rows,
    subtotal,
    financeCharge,
    commercial: (subtotal - invoice.discount) * ratio - financeCharge,
    tax: invoice.tax * ratio,
    shipping: invoice.shipping * ratio,
  };
}

export function invoicePostingIssue(invoice: Invoice) {
  if (invoice.postingVersion !== 2) return;
  const subtotal = invoice.items.reduce((sum, item) => sum + invoiceLineNet(item), 0);
  if (invoice.discount > subtotal || (subtotal <= 0 && invoice.kind === 'purchase' && invoice.shipping > 0)) {
    return 'تخفیف کل نباید از جمع ردیف‌ها بیشتر باشد و هزینهٔ حمل خرید باید به ردیف دارای مبلغ متصل باشد.';
  }
}
