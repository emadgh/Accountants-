import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { reservationFixture } from './quote-fixture';
import { formatDocumentNumber } from '../lib/standards';
const previousDirectory = process.env.ACCOUNTING_DATA_DIR;
const directory = mkdtempSync(join(tmpdir(), 'accountants-reservation-api-'));
let api: typeof import('../app/api/accounting-data/route');
let close: () => void;
let db: ReturnType<typeof import('../lib/persistence/server-database')['getServerDatabase']>;
let cookie: string;
const unique = () => crypto.randomUUID().replace(/-/g, '');
const request = (body: unknown, method = 'POST', session = cookie) => new NextRequest('http://localhost/api/accounting-data', { method, headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', cookie: session }, body: JSON.stringify(body) });
const read = async () => (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json();
const command = (action: string, args: unknown[], revision: number) => ({ commandId: unique(), expectedRevision: revision, commands: [{ type: 'domain.execute', action, args, seed: unique() }] });
beforeAll(async () => {
  process.env.ACCOUNTING_DATA_DIR = directory;
  api = await import('../app/api/accounting-data/route');
  const auth = await import('../app/api/auth/route');
  const database = await import('../lib/persistence/server-database');
  close = database.closeServerDatabase; db = database.getServerDatabase();
  const setup = await auth.POST(new NextRequest('http://localhost/api/auth', { method: 'POST', headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'setup', username: 'reservation-admin', password: 'Reservation-2026!' }) }));
  expect(setup.status).toBe(200);
  cookie = 'accountants_session=' + setup.cookies.get('accountants_session')!.value;
});
beforeEach(async () => {
  const current = await read();
  const initialized = await api.PUT(request({ state: reservationFixture().data, version: 10, replace: true, expectedRevision: current.revision, commandId: unique() }, 'PUT'));
  expect(initialized.status, JSON.stringify(await initialized.clone().json())).toBe(200);
});
afterAll(() => { close?.(); rmSync(directory, { recursive: true, force: true }); if (previousDirectory === undefined) delete process.env.ACCOUNTING_DATA_DIR; else process.env.ACCOUNTING_DATA_DIR = previousDirectory; });

describe('reservation API transaction boundaries', () => {

  it('rejects an overbooked restore without advancing revision or installing data', async () => {
    const { data, quote } = reservationFixture();
    data.quotes.push({ ...quote, items: [{ ...quote.items[0], qty: 11 }] });
    const prior = await read();
    const restored = await api.PUT(request({ state: data, version: 10, replace: true, expectedRevision: prior.revision, commandId: unique() }, 'PUT'));
    expect(restored.status).toBe(400);
    const after = await read(); expect(after).toEqual(prior);
  });

  it('replays only once, rejects concurrent stale tabs and protects newly reserved capacity', async () => {
    const { quote } = reservationFixture();
    const initial = await read();
    const first = command('upsertQuote', [quote], initial.revision);
    const second = command('upsertQuote', [{ ...quote, id: 'second', number: 'Q2' }], initial.revision);
    const responses = await Promise.all([api.POST(request(first)), api.POST(request(second))]);
    expect(responses.map((item) => item.status).sort()).toEqual([200, 409]);
    const succeeded = responses[0].status === 200 ? first : second;
    expect((await api.POST(request(succeeded))).status).toBe(200);
    const current = await read(); expect(current.data.quotes).toHaveLength(1);
    const failed = responses[0].status !== 200 ? first : second;
    const retry = await api.POST(request({ ...failed, commandId: unique(), expectedRevision: current.revision }));
    expect(retry.status).toBe(400); expect((await read()).revision).toBe(current.revision);
  });
  it('rejects unauthenticated, non-admin and direct metadata writes', async () => {
    const { quote } = reservationFixture(); const initial = await read();
    const payload = command('upsertQuote', [quote], initial.revision);
    expect((await api.POST(request(payload, 'POST', ''))).status).toBe(401);
    db.prepare("UPDATE users SET role = 'viewer', permissions_json = '[]' WHERE username = 'reservation-admin'").run();
    try { expect((await api.POST(request(payload))).status).toBe(403); }
    finally { db.prepare("UPDATE users SET role = 'admin', permissions_json = '[\"*\"]' WHERE username = 'reservation-admin'").run(); }
    const forged = await api.POST(request({ commandId: unique(), expectedRevision: initial.revision, commands: [{ type: 'quotes.upsert', value: quote }] }));
    expect(forged.status).toBe(400); expect((await read()).data.quotes).toHaveLength(0);
  });
  it('saves neither sale nor receipt nor inventory effects when reserved stock prevents quick sale', async () => {
    const { quote, invoice } = reservationFixture();
    const initial = await read();
    expect((await api.POST(request(command('upsertQuote', [quote], initial.revision)))).status).toBe(200);
    const reserved = await read();
    invoice.number = formatDocumentNumber(reserved.data.settings.numbering.sale);
    const receipt = { id: 'receipt', documentNumber: formatDocumentNumber(reserved.data.settings.numbering.receipt), invoiceId: invoice.id, customerId: invoice.customerId, direction: 'receipt', method: 'cash', amount: 500, date: invoice.date };
    const result = await api.POST(request(command('finalizeInvoiceWithPayment', [invoice, receipt], reserved.revision)));
    expect(result.status).toBe(400);
    const next = await read();
    expect(next.revision).toBe(reserved.revision);
    for (const key of ['invoices', 'payments', 'stockMovements', 'journalEntries', 'products']) expect(next.data[key]).toEqual(reserved.data[key]);
  });
  it('persists reservation links and consumes the reservation atomically with the finalized invoice', async () => {
    const { quote } = reservationFixture();
    let current = await read();
    for (const [action, args] of [['upsertQuote', [quote]], ['setQuoteStatus', [quote.id, 'accepted']], ['convertQuoteToInvoice', [quote.id]]] as const) {
      const result = await api.POST(request(command(action, [...args], current.revision)));
      expect(result.status, JSON.stringify(await result.clone().json())).toBe(200);
      current = await read();
    }
    expect(current.data.quotes[0]).toMatchObject({ reserveStock: true, linkedInvoiceId: current.data.invoices[0].id });
    expect((await api.POST(request(command('finalizeInvoice', [current.data.invoices[0]], current.revision)))).status).toBe(200);
    const posted = await read();
    expect(posted.data.products[0].stock).toBe(4); expect(posted.data.invoices[0].status).toBe('final');
    expect(posted.data.quotes[0].status).toBe('converted');
  });
});
