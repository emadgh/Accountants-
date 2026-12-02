import { normalizeStoredDate } from '../standards';
import type { CheckRecord, Invoice, Payment, Product, ReturnDocument, ReturnItem, StockMovement } from '../types';
import { checkPaymentEvents, effectivePaymentAmount, invoiceLineNet, invoiceTotal } from '../utils';
import { recordsById } from './indexes';
export function daysAgoIso(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function normalizedDate(value: string) {
  if (!value || value === 'ابتدای دوره') return '';
  return normalizeStoredDate(value);
}

export function inRange(value: string, fromDate: string, toDate: string) {
  const date = normalizedDate(value);
  if (!date) return false;
  return date >= fromDate && date <= toDate;
}

export function before(value: string, dateLimit: string) {
  if (value === 'ابتدای دوره') return true;
  const date = normalizedDate(value);
  return !!date && date < dateLimit;
}

export function onOrBefore(value: string, dateLimit: string) {
  if (value === 'ابتدای دوره') return true;
  const date = normalizedDate(value);
  return !!date && date <= dateLimit;
}

export function invoiceAmountForProduct(invoice: Invoice, productId: string) {
  if (!productId) return invoiceTotal(invoice);
  const subtotal = invoice.items.reduce((sum, item) => sum + invoiceLineNet(item), 0);
  if (subtotal <= 0) return 0;
  const selected = invoice.items
    .filter((item) => item.productId === productId)
    .reduce((sum, item) => sum + invoiceLineNet(item), 0);
  return invoiceTotal(invoice) * (selected / subtotal);
}

export function returnLineNet(item: ReturnItem, originalInvoice?: Invoice) {
  const source = originalInvoice?.items.find((line) => line.id === item.originalItemId);
  return source && source.qty > 0 ? item.qty * invoiceLineNet(source) / source.qty : item.qty * item.unitPrice;
}

export function returnAmountForProduct(document: Pick<ReturnDocument, 'items' | 'totalAmount'>, productId: string, originalInvoice?: Invoice) {
  if (!productId) return Number(document.totalAmount || 0);
  const subtotal = document.items.reduce((sum, item) => sum + returnLineNet(item, originalInvoice), 0);
  if (subtotal <= 0) return 0;
  const selected = document.items
    .filter((item) => item.productId === productId)
    .reduce((sum, item) => sum + returnLineNet(item, originalInvoice), 0);
  return Number(document.totalAmount || 0) * (selected / subtotal);
}

export type CustomerReceiptEvent = { payment: Payment; date: string; amount: number };

export function customerReceiptEvents(payments: Payment[], checks: CheckRecord[], from: string, to: string) {
  const checksById = recordsById(checks);
  const byCustomer = new Map<string, CustomerReceiptEvent[]>();
  for (const payment of payments) {
    if (payment.direction !== 'receipt' || payment.refundOfReturnId) continue;
    const check = payment.checkId ? checksById.get(payment.checkId) : undefined;
    const events = payment.method === 'check' ? checkPaymentEvents(payment, check) : [];
    const entries = events.length
      ? events.map(({ date, cleared }) => ({ payment, date, amount: cleared ? payment.amount : -payment.amount }))
      : [{ payment, date: payment.date, amount: effectivePaymentAmount(payment, check ? [check] : []) }];
    const included = entries.filter(({ date, amount }) => amount !== 0 && inRange(date, from, to));
    if (!included.length) continue;
    const existing = byCustomer.get(payment.customerId);
    if (existing) existing.push(...included);
    else byCustomer.set(payment.customerId, included);
  }
  return byCustomer;
}

export function productNames(invoice: Invoice, products: Product[], productId: string) {
  if (productId) return products.find((item) => item.id === productId)?.name || '—';
  const names = [...new Set(invoice.items.map((item) => products.find((p) => p.id === item.productId)?.name || item.description).filter(Boolean))];
  return names.slice(0, 3).join('، ') + (names.length > 3 ? '…' : '');
}

export function movementSortKey(movement: StockMovement) {
  const date = movement.date === 'ابتدای دوره' ? '0000-00-00' : normalizedDate(movement.date);
  return date + '|' + movement.createdAt + '|' + movement.id;
}

export function movementLabel(movement: StockMovement) {
  if (movement.type === 'opening') return 'موجودی اول دوره';
  if (movement.type === 'purchase') return 'خرید';
  if (movement.type === 'sale') return 'فروش';
  if (movement.type === 'sale-return') return 'مرجوعی فروش';
  if (movement.type === 'purchase-return') return 'مرجوعی خرید';
  if (movement.type === 'adjustment') return movement.action === 'count' ? 'شمارش انبار' : 'اصلاح موجودی';
  return 'برگشت / اصلاح سند';
}

export function asOfInventory(product: Product, movements: StockMovement[], toDate: string) {
  const rows = movements
    .filter((movement) => movement.productId === product.id && onOrBefore(movement.date, toDate))
    .sort((a, b) => movementSortKey(a).localeCompare(movementSortKey(b)));
  const last = rows.at(-1);
  return {
    stock: last ? Number(last.balanceAfter || 0) : 0,
    averageCost: last ? Number(last.averageCostAfter || 0) : Number(product.averageCost || product.buyPrice || 0),
  };
}

