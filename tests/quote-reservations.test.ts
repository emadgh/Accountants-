import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeDomainOperation } from '../lib/domain/engine';
import { effectiveQuoteStatus, inventoryAvailability, quoteExpired, validateReservationChange } from '../lib/domain/quote-reservations';
import { validateAccountingData } from '../lib/accounting-validation';
import { parseAccountingBackup } from '../lib/backup';
import { reservationFixture } from './quote-fixture';
afterEach(() => vi.useRealTimers());
describe('quote stock reservations', () => {

  it('restores expired reservations without retaining their capacity', async () => {
    const { data, quote } = reservationFixture();
    data.quotes.push({ ...quote, validUntil: '2000-01-01' });
    const restored = (await parseAccountingBackup(JSON.stringify(data))).data;
    expect(validateAccountingData(restored)).toMatchObject({ ok: true });
    expect(inventoryAvailability(restored, 'product').reserved).toBe(0);
  });
  it('resizes an existing reservation without counting itself twice and can turn reservation off', () => {
    const { data, quote } = reservationFixture();
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    const resized = executeDomainOperation(reserved, 'upsertQuote', [{ ...quote, items: [{ ...quote.items[0], qty: 8 }] }]);
    expect(resized.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(resized.data, 'product').reserved).toBe(8);
    const released = executeDomainOperation(resized.data, 'upsertQuote', [{ ...resized.data.quotes[0], reserveStock: false }]);
    expect(released.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(released.data, 'product').reserved).toBe(0);
    expect(released.data.journalEntries).toEqual(data.journalEntries);
  });
  it('cancels a converted draft reservation without losing its links and requires free stock again', () => {
    const { data, quote } = reservationFixture();
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    const converted = executeDomainOperation(executeDomainOperation(reserved, 'setQuoteStatus', [quote.id, 'accepted']).data, 'convertQuoteToInvoice', [quote.id]).data;
    const cancelled = executeDomainOperation(converted, 'setQuoteStatus', [quote.id, 'cancelled']).data;
    expect(cancelled.invoices).toEqual(converted.invoices);
    expect(cancelled.quotes[0].linkedInvoiceId).toBe(converted.invoices[0].id);
    expect(executeDomainOperation(cancelled, 'upsertQuote', [{ ...cancelled.quotes[0], linkedInvoiceId: undefined, status: 'issued' }]).result).toMatchObject({ ok: false });
    const competitor = executeDomainOperation(cancelled, 'upsertQuote', [{ ...quote, id: 'competitor', number: 'Q2', items: [{ ...quote.items[0], qty: 10 }] }]).data;
    expect(executeDomainOperation(competitor, 'finalizeInvoice', [converted.invoices[0]]).result).toMatchObject({ ok: false });
  });

  it('reserves duplicate goods rows without journals or stock movements; services and drafts reserve nothing', () => {
    const { data, quote } = reservationFixture();
    quote.items = [{ ...quote.items[0], qty: 3 }, { ...quote.items[0], id: 'second', qty: 3 }];
    const next = executeDomainOperation(data, 'upsertQuote', [quote]);
    expect(next.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(next.data, 'product')).toEqual({ physical: 10, reserved: 6, available: 4 });
    expect(next.data.stockMovements).toEqual(data.stockMovements);
    expect(next.data.journalEntries).toEqual(data.journalEntries);
    const draft = executeDomainOperation(data, 'upsertQuote', [{ ...quote, status: 'draft' }]);
    expect(inventoryAvailability(draft.data, 'product').reserved).toBe(0);
    const service = structuredClone(data); service.products[0].kind = 'service';
    expect(inventoryAvailability(executeDomainOperation(service, 'upsertQuote', [quote]).data, 'product').reserved).toBe(0);
  });
  it('requires valid deadline, rejects overbooking, and rolls back all effects of another sale', () => {
    const { data, quote, invoice } = reservationFixture();
    expect(executeDomainOperation(data, 'upsertQuote', [{ ...quote, validUntil: undefined }]).result).toMatchObject({ ok: false });
    expect(executeDomainOperation(data, 'upsertQuote', [{ ...quote, validUntil: '2026-02-30' }]).result).toMatchObject({ ok: false });
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    const second = executeDomainOperation(reserved, 'upsertQuote', [{ ...quote, id: 'second', number: 'Q2' }]);
    expect(second.result).toMatchObject({ ok: false }); expect(second.data).toEqual(reserved);
    const sale = executeDomainOperation(reserved, 'finalizeInvoice', [invoice]);
    expect(sale.result).toMatchObject({ ok: false, code: 'RESERVATION_CONFLICT' }); expect(sale.data).toEqual(reserved);
  });
  it('transfers the same reservation to a single draft and consumes only its own reservation on posting', () => {
    const { data, quote } = reservationFixture();
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    const accepted = executeDomainOperation(reserved, 'setQuoteStatus', [quote.id, 'accepted']).data;
    const converted = executeDomainOperation(accepted, 'convertQuoteToInvoice', [quote.id], 'reservation_seed_001');
    expect(converted.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(converted.data, 'product').reserved).toBe(6);
    const replay = executeDomainOperation(converted.data, 'convertQuoteToInvoice', [quote.id]);
    expect(replay.data.invoices).toHaveLength(1);
    const other = executeDomainOperation(converted.data, 'upsertQuote', [{ ...quote, id: 'second', number: 'Q2', items: [{ ...quote.items[0], qty: 4 }] }]).data;
    const draft = other.invoices[0];
    expect(executeDomainOperation(other, 'saveInvoiceDraft', [{ ...draft, items: [{ ...draft.items[0], qty: 7 }] }]).result).toMatchObject({ ok: false });
    const posted = executeDomainOperation(other, 'finalizeInvoice', [draft]);
    expect(posted.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(posted.data, 'product')).toEqual({ physical: 4, reserved: 4, available: 0 });
    expect(validateAccountingData(posted.data, other)).toMatchObject({ ok: true });
  });
  it('releases on rejection, cancellation or deleting the linked draft and cannot reclassify reserved goods', () => {
    const { data, quote } = reservationFixture();
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    for (const status of ['rejected', 'cancelled']) expect(inventoryAvailability(executeDomainOperation(reserved, 'setQuoteStatus', [quote.id, status]).data, 'product').reserved).toBe(0);
    expect(executeDomainOperation(reserved, 'upsertProduct', [{ ...data.products[0], kind: 'service' }]).result).toMatchObject({ ok: false });
    expect(executeDomainOperation(reserved, 'addStockAdjustment', [{ productId: 'product', mode: 'count', quantity: 5, date: '2030-01-01', note: 'شمارش' }]).result).toMatchObject({ ok: false });
    const converted = executeDomainOperation(executeDomainOperation(reserved, 'setQuoteStatus', [quote.id, 'accepted']).data, 'convertQuoteToInvoice', [quote.id]).data;
    const removed = executeDomainOperation(converted, 'deleteInvoice', [converted.invoices[0].id]);
    expect(removed.result).toMatchObject({ ok: true });
    expect(inventoryAvailability(removed.data, 'product').reserved).toBe(0);
    expect(removed.data.quotes[0]).toMatchObject({ status: 'cancelled', linkedInvoiceId: undefined });
    expect(validateAccountingData(removed.data, converted)).toMatchObject({ ok: true });
  });
  it('expires precisely at Tehran midnight without any background write and blocks conversion', () => {
    const { data, quote } = reservationFixture();
    quote.validUntil = '2026-10-12';
    data.quotes.push(quote);
    const before = new Date('2026-10-12T20:29:59.999Z'), after = new Date('2026-10-12T20:30:00.000Z');
    expect(quoteExpired(quote, before)).toBe(false); expect(quoteExpired(quote, after)).toBe(true);
    expect(inventoryAvailability(data, 'product', before).reserved).toBe(6);
    expect(inventoryAvailability(data, 'product', after).reserved).toBe(0);
    expect(effectiveQuoteStatus(quote, after)).toBe('expired');
    vi.useFakeTimers(); vi.setSystemTime(after);
    expect(executeDomainOperation(data, 'setQuoteStatus', [quote.id, 'accepted']).result).toMatchObject({ ok: false });
    expect(executeDomainOperation({ ...data, quotes: [{ ...quote, status: 'accepted' }] }, 'convertQuoteToInvoice', [quote.id]).result).toMatchObject({ ok: false });
    expect(executeDomainOperation(data, 'expireQuotes', []).data.quotes[0].status).toBe('expired');
  });
  it('protects reservations during financial revisions and purchase returns', () => {
    const { data, quote, invoice } = reservationFixture();
    const sold = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, items: [{ ...invoice.items[0], qty: 2 }] }]).data;
    const reserved = executeDomainOperation(sold, 'upsertQuote', [quote]).data;
    const revision = executeDomainOperation(reserved, 'reviseInvoice', [{ ...reserved.invoices[0], items: [{ ...invoice.items[0], qty: 5 }] }, 'اصلاح']);
    expect(revision.result).toMatchObject({ ok: false }); expect(revision.data).toEqual(reserved);
    const bought = executeDomainOperation(data, 'finalizeInvoice', [{ ...invoice, id: 'purchase', kind: 'purchase', items: [{ ...invoice.items[0], qty: 4 }] }]).data;
    const allocated = executeDomainOperation(bought, 'upsertQuote', [quote]).data;
    const soldOther = executeDomainOperation(allocated, 'finalizeInvoice', [invoice]).data;
    const returned = executeDomainOperation(soldOther, 'finalizeReturn', [{ id: 'return', number: 'RET1', kind: 'purchase-return', status: 'draft', date: '2030-01-01', originalInvoiceId: 'purchase', originalInvoiceNumber: invoice.number, customerId: 'customer', customerName: 'مشتری تست', items: [{ id: 'return-line', originalItemId: 'line', productId: 'product', description: 'کالای تست', unit: 'عدد', qty: 4, unitPrice: 100 }], totalAmount: 400, notes: '', createdAt: '2030-01-01', updatedAt: '2030-01-01' }]);
    expect(returned.result).toMatchObject({ ok: false }); expect(returned.data).toEqual(soldOther);
  });
  it('restores old data without reservations and preserves new reservation metadata', async () => {
    const { data, quote } = reservationFixture();
    expect(validateAccountingData((await parseAccountingBackup(JSON.stringify(data))).data)).toMatchObject({ ok: true });
    const reserved = executeDomainOperation(data, 'upsertQuote', [quote]).data;
    const restored = (await parseAccountingBackup(JSON.stringify(reserved))).data;
    expect(restored.quotes[0]).toMatchObject({ reserveStock: true, validUntil: quote.validUntil });
    expect(inventoryAvailability(restored, 'product')).toEqual({ physical: 10, reserved: 6, available: 4 });
    const invalid = structuredClone(restored); invalid.quotes[0].items[0].qty = 11;
    expect(validateReservationChange(invalid)).toBeTruthy();
    expect(validateAccountingData(invalid).ok).toBe(false);
  });
});
