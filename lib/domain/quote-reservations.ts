import type { AccountingData, InvoiceItem, Quote } from '../types';
import { normalizeStoredDate } from '../standards';

export type ReservationData = Pick<AccountingData, 'products' | 'quotes' | 'invoices'>;
export function tehranToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (name: string) => parts.find((value) => value.type === name)!.value;
  return part('year') + '-' + part('month') + '-' + part('day');
}
export function validQuoteDate(value: string) {
  const date = normalizeStoredDate(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export function quoteExpired(quote: Quote, now = new Date()) {
  return Boolean(quote.validUntil && validQuoteDate(quote.validUntil) && normalizeStoredDate(quote.validUntil) < tehranToday(now));
}
export function effectiveQuoteStatus(quote: Quote, now = new Date()): Quote['status'] {
  return (quote.status === 'issued' || quote.status === 'accepted') && quoteExpired(quote, now) ? 'expired' : quote.status;
}
export function quoteReservationItems(data: ReservationData, quote: Quote, now = new Date()): InvoiceItem[] {
  if (!quote.reserveStock || quoteExpired(quote, now)) return [];
  const goods = (items: InvoiceItem[]) => items.filter((item) => data.products.some((product) => product.id === item.productId && product.kind === 'product'));
  if (quote.status === 'issued' || quote.status === 'accepted') return goods(quote.items);
  if (quote.status === 'converted') {
    const invoice = data.invoices.find((item) => item.id === quote.linkedInvoiceId);
    if (invoice?.status === 'draft') return goods(invoice.items);
  }
  return [];
}
export function reservedStock(data: ReservationData, productId: string, now = new Date(), excludeQuoteId?: string) {
  if (data.products.find((item) => item.id === productId)?.kind !== 'product') return 0;
  return reservedStockByProduct(data, now, excludeQuoteId).get(productId) ?? 0;
}

function reservedStockByProduct(data: ReservationData, now: Date, excludeQuoteId?: string) {
  const reservations = new Map<string, number>();
  for (const quote of data.quotes) {
    if (quote.id === excludeQuoteId) continue;
    for (const item of quoteReservationItems(data, quote, now)) {
      if (!item.productId) continue;
      reservations.set(item.productId, (reservations.get(item.productId) ?? 0) + Number(item.qty));
    }
  }
  return reservations;
}
export function inventoryAvailability(data: ReservationData, productId: string, now = new Date(), excludeQuoteId?: string) {
  const physical = Number(data.products.find((item) => item.id === productId)?.stock || 0);
  const reserved = reservedStock(data, productId, now, excludeQuoteId);
  return { physical, reserved, available: physical - reserved };
}

export function inventoryAvailabilityByProduct(data: ReservationData, now = new Date()) {
  const reservations = reservedStockByProduct(data, now);
  return new Map(data.products.filter((product) => product.kind === 'product').map((product) => {
    const physical = Number(product.stock || 0);
    const reserved = reservations.get(product.id) ?? 0;
    return [product.id, { physical, reserved, available: physical - reserved }];
  }));
}
export function validateQuoteReservation(quote: Quote, data: ReservationData, now = new Date()): string | undefined {
  if (!['draft', 'issued', 'accepted', 'rejected', 'converted', 'cancelled', 'expired'].includes(quote.status)) return 'وضعیت پیش‌فاکتور معتبر نیست.';
  if (quote.reserveStock !== undefined && typeof quote.reserveStock !== 'boolean') return 'تنظیم رزرو کالا معتبر نیست.';
  if (quote.validUntil && !validQuoteDate(quote.validUntil)) return 'تاریخ پایان اعتبار پیش‌فاکتور معتبر نیست.';
  if (!quote.reserveStock) return;
  if (!quote.validUntil) return 'برای رزرو کالا تاریخ پایان اعتبار الزامی است.';
  for (const item of quoteReservationItems(data, quote, now)) {
    if (!Number.isFinite(item.qty) || item.qty <= 0) return 'تعداد ردیف رزروشده باید مثبت باشد.';
    if (item.productId && !data.products.some((product) => product.id === item.productId)) return 'کالای رزروشده پیدا نشد.';
    if (data.products.some((product) => product.id === item.productId && product.kind === 'product' && product.archived)) return 'کالای بایگانی‌شده قابل رزرو نیست.';
  }
}
export function validateReservationChange(next: ReservationData, before?: ReservationData, now = new Date()): string | undefined {
  for (const quote of next.quotes) {
    const old = before?.quotes.find((item) => item.id === quote.id);
    const invoiceChanged = quote.linkedInvoiceId && JSON.stringify(before?.invoices.find((item) => item.id === quote.linkedInvoiceId)) !== JSON.stringify(next.invoices.find((item) => item.id === quote.linkedInvoiceId));
    if (!before || invoiceChanged || JSON.stringify(old) !== JSON.stringify(quote)) {
      const issue = validateQuoteReservation(quote, next, now);
      if (issue) return issue;
    }
  }
  for (const product of next.products) {
    const old = before?.products.find((item) => item.id === product.id);
    const reserved = reservedStock(next, product.id, now);
    const priorReserved = before ? reservedStock(before, product.id, now) : 0;
    if (priorReserved > 0 && (product.kind !== 'product' || product.archived)) return 'قبل از تغییر نوع یا بایگانی کالا، رزروهای فعال آن را لغو کنید.';
    if (reserved > 0 && (!before || reserved !== priorReserved || product.stock !== old?.stock) && product.stock + 0.0001 < reserved) {
      return 'موجودی قابل فروش «' + product.name + '» کافی نیست. موجودی واقعی: ' + product.stock + '؛ رزروشده: ' + reserved + '.';
    }
  }
}
