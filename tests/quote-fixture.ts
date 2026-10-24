import { createEmptyAccountingData } from '../lib/data';
import { normalizeAccountingData } from '../lib/domain/shared';
import type { Invoice, Quote } from '../lib/types';
export function reservationFixture() {
  const raw = createEmptyAccountingData();
  raw.customers.push({ id: 'customer', code: 'C1', name: 'مشتری تست', kind: 'both', status: 'active', phone: '', address: '', nationalId: '', economicCode: '', postalCode: '', openingBalance: 0 });
  raw.products.push({ id: 'product', code: 'P1', name: 'کالای تست', kind: 'product', unit: 'عدد', stock: 10, minStock: 0, salePrice: 100, buyPrice: 20, averageCost: 20 });
  const quote: Quote = { id: 'quote', number: 'Q-1', status: 'issued', reserveStock: true, validUntil: '2031-01-01', date: '2030-01-01', customerId: 'customer', customerName: 'مشتری تست', customerPhone: '', customerAddress: '', businessProfileId: 'business_default', items: [{ id: 'quote-line', productId: 'product', description: 'کالای تست', unit: 'عدد', qty: 6, unitPrice: 100, discount: 0 }], discount: 0, tax: 0, shipping: 0, notes: '', createdAt: '2030-01-01', updatedAt: '2030-01-01' };
  const invoice: Invoice = { id: 'invoice', number: 'S1', kind: 'sale', status: 'draft', businessProfileId: 'business_default', templateId: 'classic', paperSize: 'A4', date: '2030-01-01', customerId: 'customer', customerName: 'مشتری تست', customerPhone: '', customerAddress: '', items: [{ ...quote.items[0], id: 'line', qty: 5 }], discount: 0, tax: 0, shipping: 0, notes: '', createdAt: '2030-01-01', updatedAt: '2030-01-01' };
  return { data: normalizeAccountingData(raw), quote, invoice };
}
