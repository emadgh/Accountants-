import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { createEmptyAccountingData } from '../lib/data';
import { normalizeAccountingData } from '../lib/domain/shared';
import { parseAccountingBackup } from '../lib/backup';
import { invoicePaymentPosition, openingCreditPosition, openingPaymentCapacity, paymentCapacity, unappliedReceipts } from '../lib/domain/payment-capacity';
import { getReceivableDueItems } from '../lib/receivables';
import { buildCustomerLedger, customerNetBalance } from '../lib/utils';
import { todayIso } from '../lib/standards';
import type { AccountingData, Invoice } from '../lib/types';
const previousDirectory = process.env.ACCOUNTING_DATA_DIR;
const directory = mkdtempSync(join(tmpdir(), 'accountants-semantic-api-'));
let api: typeof import('../app/api/accounting-data/route');
let auth: typeof import('../app/api/auth/route');
let close: () => void;
beforeAll(async () => {
  process.env.ACCOUNTING_DATA_DIR = directory;
  api = await import('../app/api/accounting-data/route'); auth = await import('../app/api/auth/route');
  close = (await import('../lib/persistence/server-database')).closeServerDatabase;
});
afterAll(() => { close?.(); rmSync(directory, { recursive: true, force: true }); if (previousDirectory === undefined) delete process.env.ACCOUNTING_DATA_DIR; else process.env.ACCOUNTING_DATA_DIR = previousDirectory; });

describe('server owned financial commands', () => {
  it('uses the Tehran business day around midnight', () => {
    expect(todayIso(new Date('2026-11-30T20:29:00Z'))).toBe('2026-11-30');
    expect(todayIso(new Date('2026-11-30T20:30:00Z'))).toBe('2026-12-01');
  });
  it('atomically posts a sale and receipt, replays once, rejects stale tabs and direct journals', async () => {
    const setup = await auth.POST(new NextRequest('http://localhost/api/auth', { method: 'POST', headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'setup', username: 'admin', password: 'password-123' }) }));
    expect(setup.status).toBe(200);
    const cookie = `accountants_session=${setup.cookies.get('accountants_session')!.value}`;
    const request = (body: unknown, method = 'POST') => new NextRequest('http://localhost/api/accounting-data', { method, headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const base = createEmptyAccountingData();
    base.customers.push({ id: 'customer', code: 'C1', name: 'مشتری', kind: 'customer', status: 'active', phone: '', address: '', nationalId: '', economicCode: '', postalCode: '', openingBalance: 0 });
    const openingCustomer = { ...base.customers[0], id: 'opening-customer', code: 'C2', openingBalance: 80 };
    base.customers.push(openingCustomer);
    base.products.push({ id: 'product', code: 'P1', name: 'کالا', kind: 'product', unit: 'عدد', stock: 10, minStock: 0, salePrice: 100, buyPrice: 20, averageCost: 20 });
    const bootstrap = await api.PUT(request({ state: normalizeAccountingData(base), version: 9, replace: true, expectedRevision: 0, commandId: 'bootstrap_semantic_01' }, 'PUT'));
    expect(bootstrap.status, JSON.stringify(await bootstrap.clone().json())).toBe(200);
    const invoice: Invoice = { id: 'invoice', number: '300001', kind: 'sale', status: 'draft', businessProfileId: 'business_default', templateId: 'classic', paperSize: 'A4', date: '2026-01-01', customerId: 'customer', customerName: 'مشتری', customerPhone: '', customerAddress: '', items: [{ id: 'line', productId: 'product', description: 'کالا', unit: 'عدد', qty: 2, unitPrice: 100, discount: 0 }], discount: 0, tax: 0, shipping: 0, notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
    const payment = { id: 'receipt', documentNumber: 'R-0001', invoiceId: 'invoice', customerId: 'customer', direction: 'receipt', method: 'cash', amount: 200, date: '2026-01-01' };
    const command = { commandId: 'sale_with_receipt_001', expectedRevision: 1, commands: [{ type: 'domain.execute', action: 'finalizeInvoiceWithPayment', args: [invoice, payment], seed: 'sale_with_receipt_seed' }] };
    // Use the configured sequences rather than relying on demo numbering.
    const current = await (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json() as { data: AccountingData };
    const { formatDocumentNumber } = await import('../lib/standards');
    invoice.number = formatDocumentNumber(current.data.settings.numbering.sale);
    payment.documentNumber = formatDocumentNumber(current.data.settings.numbering.receipt);
    const badCommand = structuredClone(command); badCommand.commandId = 'failed_sale_receipt_01'; badCommand.commands[0].args[1] = { ...payment, amount: 201 };
    const failed = await api.POST(request(badCommand)); expect(failed.status).not.toBe(200);
    const unchanged = await (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json();
    expect(unchanged.revision).toBe(1); expect(unchanged.data.products[0].stock).toBe(10); expect(unchanged.data.invoices).toHaveLength(0);
    const response = await api.POST(request(command));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const saved = await response.json(); expect(saved.data.products[0].stock).toBe(8); expect(saved.data.invoices[0].status).toBe('settled'); expect(saved.data.payments).toHaveLength(1);
    expect(saved.data.journalEntries.some((entry: { sourceType: string }) => entry.sourceType === 'invoice')).toBe(true);
    const replay = await api.POST(request(command)); expect(replay.status).toBe(200); expect((await replay.json()).revision).toBe(2);
    const stale = await api.POST(request({ ...command, commandId: 'other_tab_command_01' })); expect(stale.status).toBe(409);
    const forged = await api.POST(request({ commandId: 'forged_journal_001', expectedRevision: 2, commands: [{ type: 'journalEntries.upsert', value: saved.data.journalEntries[0] }] })); expect(forged.status).toBe(400);
    const latest = await (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json(); expect(latest.data.payments).toHaveLength(1); expect(latest.revision).toBe(2);
    const auditUrl = 'http://localhost/api/accounting-data?audit=1';
    expect((await api.GET(new NextRequest(auditUrl))).status).toBe(401);
    const audit = await (await api.GET(new NextRequest(auditUrl, { headers: { cookie } }))).json();
    expect(audit.entries).toHaveLength(2);
    expect(audit.entries[0]).toMatchObject({ revision: 2, actor: 'admin', actions: [{ name: 'finalizeInvoiceWithPayment', recordId: invoice.id }] });
    expect(audit.entries[1]).toMatchObject({ revision: 1, actions: [{ name: 'import.json' }] });
    const reclassified = await api.POST(request({ commandId: 'reclassify_product_01', expectedRevision: 2, commands: [{ type: 'domain.execute', action: 'upsertProduct', args: [{ ...latest.data.products[0], kind: 'service', invoiceKinds: { invoice: 'service' } }], seed: 'reclassify_product_seed' }] }));
    expect(reclassified.status, JSON.stringify(await reclassified.clone().json())).toBe(200);
    const updated = await reclassified.json();
    expect(updated.data.products[0]).toMatchObject({ kind: 'service', stock: 8, invoiceKinds: { invoice: 'product' } });
    for (const key of ['invoices', 'payments', 'stockMovements', 'journalEntries']) expect(updated.data[key]).toEqual(latest.data[key]);
    const reloaded = await (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json();
    expect(reloaded.data.products[0].invoiceKinds).toEqual({ invoice: 'product' });

    const submit = (action: string, args: unknown[], revision: number) => api.POST(request({
      commandId: crypto.randomUUID(), expectedRevision: revision,
      commands: [{ type: 'domain.execute', action, args, seed: crypto.randomUUID() }],
    }));
    const openInvoice = { ...invoice, id: 'second-invoice', number: formatDocumentNumber(reloaded.data.settings.numbering.sale), items: [{ ...invoice.items[0], id: 'second-line' }] };
    const posted = await submit('finalizeInvoice', [openInvoice], reloaded.revision);
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(200);
    const postedData = await posted.json();
    const unlinked = { ...payment, id: 'unlinked-receipt', invoiceId: undefined, documentNumber: formatDocumentNumber(postedData.data.settings.numbering.receipt) };
    const received = await submit('addPayment', [unlinked], postedData.revision);
    expect(received.status, JSON.stringify(await received.clone().json())).toBe(200);
    const beforeLink = await received.json();

    const overpaid = await submit('linkPaymentToInvoice', [unlinked.id, invoice.id], beforeLink.revision);
    expect(overpaid.status).toBe(400);
    const linked = await submit('linkPaymentToInvoice', [unlinked.id, openInvoice.id], beforeLink.revision);
    expect(linked.status, JSON.stringify(await linked.clone().json())).toBe(200);
    const afterLink = await linked.json();
    expect(afterLink.data.payments).toEqual(beforeLink.data.payments.map((row: {id: string}) => row.id === unlinked.id ? { ...row, invoiceId: openInvoice.id } : row));
    expect(afterLink.data.invoices.find((row: Invoice) => row.id === openInvoice.id)?.status).toBe('settled');
    expect(afterLink.data.journalEntries).toEqual(beforeLink.data.journalEntries);
    expect(afterLink.data.stockMovements).toEqual(beforeLink.data.stockMovements);
    const secondLink = await submit('linkPaymentToInvoice', [unlinked.id, openInvoice.id], afterLink.revision);
    expect(secondLink.status).toBe(400);

    const thirdInvoice = { ...openInvoice, id: 'third-invoice', dueDate: '2026-01-15',
      number: 'S-ALLOCATION-03', items: [{ ...openInvoice.items[0], id: 'third-line' }] };
    const thirdPosted = await submit('finalizeInvoice', [thirdInvoice], afterLink.revision);
    expect(thirdPosted.status, JSON.stringify(await thirdPosted.clone().json())).toBe(200);
    const beforeSplit = await thirdPosted.json() as { data: AccountingData; revision: number };
    const allocations = [{ invoiceId: openInvoice.id, amount: 60 }, { invoiceId: thirdInvoice.id, amount: 120 }];
    const duplicate = await submit('allocatePayment', [unlinked.id, [allocations[0], allocations[0]]], beforeSplit.revision);
    expect(duplicate.status).toBe(400);
    const excessive = await submit('allocatePayment', [unlinked.id, [...allocations, { invoiceId: invoice.id, amount: 1 }]], beforeSplit.revision);
    expect(excessive.status).toBe(400);
    const excessiveTotal = await submit('allocatePayment', [unlinked.id, [{ ...allocations[0], amount: 100 }, allocations[1]]], beforeSplit.revision);
    expect(excessiveTotal.status).toBe(400);
    const split = await submit('allocatePayment', [unlinked.id, allocations], beforeSplit.revision);
    expect(split.status, JSON.stringify(await split.clone().json())).toBe(200);
    const read = async () => (await api.GET(new NextRequest('http://localhost/api/accounting-data', { headers: { cookie } }))).json() as Promise<{ data: AccountingData; revision: number }>;
    const persisted = await read();
    const splitPayment = persisted.data.payments.find((p) => p.id === unlinked.id)!;
    expect(splitPayment).toMatchObject({ amount: 200, allocations });
    expect(splitPayment.invoiceId).toBeUndefined();
    expect(persisted.data.payments).toHaveLength(beforeSplit.data.payments.length);
    expect(persisted.data.journalEntries).toEqual(beforeSplit.data.journalEntries);
    const net = (data: AccountingData) => customerNetBalance(invoice.customerId, data.invoices, data.payments, data.checks, data.adjustments, 0, data.returns);
    expect(net(persisted.data)).toBe(net(beforeSplit.data));
    const savedInvoice = (id: string) => persisted.data.invoices.find((row) => row.id === id)!;
    expect(paymentCapacity(savedInvoice(openInvoice.id), persisted.data)).toMatchObject({ outstanding: 140 });
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), persisted.data)).toMatchObject({ outstanding: 80 });
    expect(getReceivableDueItems(persisted.data.invoices, persisted.data.payments, persisted.data.checks, persisted.data.returns))
      .toContainEqual(expect.objectContaining({ invoiceId: thirdInvoice.id, amount: 80 }));
    expect((await parseAccountingBackup(JSON.stringify(persisted.data))).data.payments.find((p) => p.id === unlinked.id)?.allocations).toEqual(allocations);

    const check = { id: 'allocation-check', documentNumber: 'ALLOCATION-CHECK-01', direction: 'received', customerId: invoice.customerId,
      amount: 100, dueDate: '2026-01-20', number: '101', bank: '', owner: '', status: 'pending' };
    const checked = await submit('upsertCheck', [check], persisted.revision);
    expect(checked.status, JSON.stringify(await checked.clone().json())).toBe(200);
    const afterCheck = await read();
    const chequeReceipt = { ...unlinked, id: 'check-receipt', method: 'check', checkId: check.id, amount: 100,
      documentNumber: 'R-ALLOCATION-CHECK' };
    const chequeReceived = await submit('addPayment', [chequeReceipt], afterCheck.revision);
    expect(chequeReceived.status, JSON.stringify(await chequeReceived.clone().json())).toBe(200);
    const afterCheque = await read();
    const chequeSplit = await submit('allocatePayment', [chequeReceipt.id, [{ ...allocations[0], amount: 60 }, { ...allocations[1], amount: 40 }]], afterCheque.revision);
    expect(chequeSplit.status, JSON.stringify(await chequeSplit.clone().json())).toBe(200);
    const pending = await read();
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), pending.data)).toEqual({ outstanding: 80, reserved: 40, available: 40 });
    const cleared = await submit('upsertCheck', [{ ...check, status: 'cleared' }, '2026-01-21'], pending.revision);
    expect(cleared.status, JSON.stringify(await cleared.clone().json())).toBe(200);
    const afterClear = await read();
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), afterClear.data)).toEqual({ outstanding: 40, reserved: 0, available: 40 });
    expect(afterClear.data.journalEntries.filter((entry) => entry.sourceId === chequeReceipt.id)).toHaveLength(1);
    expect(afterClear.data.journalEntries.find((entry) => entry.sourceId === chequeReceipt.id)?.date).toBe('2026-01-21');
    const unapply = await submit('allocatePayment', [unlinked.id, []], afterClear.revision);
    expect(unapply.status, JSON.stringify(await unapply.clone().json())).toBe(200);
    const afterUnapply = await read();
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), afterUnapply.data)).toMatchObject({ outstanding: 160 });
    expect(afterUnapply.data.journalEntries).toEqual(afterClear.data.journalEntries);

    const reapplied = await submit('allocatePayment', [unlinked.id, [{ invoiceId: openInvoice.id, amount: 100 }, { invoiceId: thirdInvoice.id, amount: 100 }]], afterUnapply.revision);
    expect(reapplied.status, JSON.stringify(await reapplied.clone().json())).toBe(200);
    const beforeClosure = await read();
    const closure = { customerId: invoice.customerId, date: '2026-02-01', kind: 'bad-debt', note: 'تأیید عدم وصول',
      allocations: [{ invoiceId: openInvoice.id, amount: 40 }, { invoiceId: thirdInvoice.id, amount: 60 }] };
    const excessClosure = await submit('closeInvoiceBalances', [{ ...closure, allocations: [{ invoiceId: thirdInvoice.id, amount: 101 }] }], beforeClosure.revision);
    expect(excessClosure.status).toBe(400);
    const postedClosure = await submit('closeInvoiceBalances', [closure], beforeClosure.revision);
    expect(postedClosure.status, JSON.stringify(await postedClosure.clone().json())).toBe(200);
    const closed = await read();
    expect(net(closed.data)).toBe(0);
    expect(closed.data.payments).toEqual(beforeClosure.data.payments);
    expect(closed.data.stockMovements).toEqual(beforeClosure.data.stockMovements);
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), closed.data).outstanding).toBe(0);
    expect(closed.data.invoices.find((row) => row.id === thirdInvoice.id)?.status).toBe('settled');
    const expense = closed.data.accounts.find((row) => row.systemKey === 'bad-debt')!;
    const receivable = closed.data.accounts.find((row) => row.systemKey === 'accounts-receivable')!;
    const records = closed.data.adjustments.filter((row) => row.closure?.kind === 'bad-debt');
    expect(records).toHaveLength(2);
    for (const record of records) expect(closed.data.journalEntries.find((row) => row.sourceId === record.id)?.lines).toEqual([
      expect.objectContaining({ accountId: expense.id, debit: -record.amount, credit: 0 }),
      expect.objectContaining({ accountId: receivable.id, debit: 0, credit: -record.amount }),
    ]);
    const restored = (await parseAccountingBackup(JSON.stringify(closed.data))).data;
    expect(restored.adjustments).toEqual(closed.data.adjustments);
    expect(paymentCapacity(savedInvoice(thirdInvoice.id), restored).outstanding).toBe(0);
    const reversed = await submit('reverseBalanceClosure', [records[0].id, 'برگشت آزمایشی'], closed.revision);
    expect(reversed.status, JSON.stringify(await reversed.clone().json())).toBe(200);
    const afterReverse = await read();
    expect(net(afterReverse.data)).toBe(-records[0].amount);
    expect(afterReverse.data.payments).toEqual(closed.data.payments);
    const duplicateReversal = await submit('reverseBalanceClosure', [records[0].id, 'تکراری'], afterReverse.revision);
    expect(duplicateReversal.status).toBe(400);

    const bounced = await submit('upsertCheck', [{ ...check, status: 'bounced' }, '2026-01-23'], afterReverse.revision);
    expect(bounced.status, JSON.stringify(await bounced.clone().json())).toBe(200);
    const { data: afterBounce, revision: afterBounceRevision } = await read();
    const checkEntries = buildCustomerLedger(afterBounce.customers.find(({ id }) => id === invoice.customerId)!, afterBounce.invoices, afterBounce.payments, afterBounce.checks)
      .filter((entry) => entry.paymentId === chequeReceipt.id);
    expect(checkEntries.map(({ date, debit, credit }) => ({ date, debit, credit }))).toEqual([
      { date: '2026-01-21', debit: 0, credit: 100 }, { date: '2026-01-23', debit: 100, credit: 0 },
    ]);

    const openingInvoice = {
      ...openInvoice, id: 'opening-invoice', number: 'S-OPENING-SETTLEMENT',
      customerId: openingCustomer.id, items: [{ ...openInvoice.items[0], id: 'opening-invoice-line' }],
    };
    const openingInvoiceSaved = await submit('finalizeInvoice', [openingInvoice], afterBounceRevision);
    expect(openingInvoiceSaved.status, JSON.stringify(await openingInvoiceSaved.clone().json())).toBe(200);
    const withInvoice = await read();
    const openingReceipt = {
      ...unlinked, id: 'opening-receipt', customerId: openingCustomer.id, amount: 100,
      documentNumber: 'R-OPENING-SETTLEMENT',
    };
    const openingReceived = await submit('addPayment', [openingReceipt], withInvoice.revision);
    expect(openingReceived.status, JSON.stringify(await openingReceived.clone().json())).toBe(200);
    const beforeOpening = await read();
    expect(unappliedReceipts(beforeOpening.data.payments, beforeOpening.data.checks, beforeOpening.data.adjustments).get(openingCustomer.id)).toBe(100);
    expect((await submit('allocatePayment', [openingReceipt.id, [], 81], beforeOpening.revision)).status).toBe(400);
    expect((await submit('allocatePayment', [openingReceipt.id, [{ invoiceId: openingInvoice.id, amount: 21 }], 80], beforeOpening.revision)).status).toBe(400);
    const openSplit = await submit('allocatePayment', [openingReceipt.id, [{ invoiceId: openingInvoice.id, amount: 20 }], 80], beforeOpening.revision);
    expect(openSplit.status, JSON.stringify(await openSplit.clone().json())).toBe(200);
    const afterOpening = await read();
    expect(openingPaymentCapacity(openingCustomer, afterOpening.data)).toEqual({ applied: 80, reserved: 0, outstanding: 0, available: 0 });
    expect(paymentCapacity(openingInvoice, afterOpening.data).outstanding).toBe(180);
    expect(unappliedReceipts(afterOpening.data.payments, afterOpening.data.checks, afterOpening.data.adjustments).has(openingCustomer.id)).toBe(false);
    const openingNet = (data: AccountingData) => customerNetBalance(openingCustomer.id, data.invoices, data.payments, data.checks, data.adjustments, openingCustomer.openingBalance, data.returns);
    expect(openingNet(afterOpening.data)).toBe(openingNet(beforeOpening.data));
    expect(afterOpening.data.journalEntries).toEqual(beforeOpening.data.journalEntries);
    expect((await parseAccountingBackup(JSON.stringify(afterOpening.data))).data.payments.find((row) => row.id === openingReceipt.id))
      .toMatchObject({ amount: 100, openingAllocation: 80, allocations: [{ invoiceId: openingInvoice.id, amount: 20 }] });

    const excessReceipt = { ...openingReceipt, id: 'excess-receipt', documentNumber: 'R-EXCESS', amount: 181 };
    const excessReceived = await submit('addPayment', [excessReceipt], afterOpening.revision);
    expect(excessReceived.status, JSON.stringify(await excessReceived.clone().json())).toBe(200);
    const withExcess = await read();
    expect((await submit('allocatePayment', [excessReceipt.id, [{ invoiceId: openingInvoice.id, amount: 181 }]], withExcess.revision)).status).toBe(400);
    expect((await submit('repairPaymentInvoiceLinks', [[{ paymentId: excessReceipt.id, invoiceId: openingInvoice.id }]], withExcess.revision)).status).toBe(400);
    const historical = { ...withExcess.data, payments: withExcess.data.payments.map((row) => row.id === excessReceipt.id ? { ...row, invoiceId: openingInvoice.id } : row) };
    expect(invoicePaymentPosition(openingInvoice, historical)).toMatchObject({ paid: 201, outstanding: 0, available: 0, excess: 1 });
    expect(paymentCapacity(openingInvoice, historical, excessReceipt.id).available).toBe(180);

    expect(openingNet(withExcess.data)).toBe(-1);
    const tip = { customerId: openingCustomer.id, date: excessReceipt.date, kind: 'tip', amount: 1, note: 'انعام مورد تأیید مشتری' };
    expect((await submit('closeCustomerCredit', [{ ...tip, amount: 2 }], withExcess.revision)).status).toBe(400);
    const tipResponse = await submit('closeCustomerCredit', [tip], withExcess.revision);
    expect(tipResponse.status, JSON.stringify(await tipResponse.clone().json())).toBe(200);
    const withTip = await read();
    expect(openingNet(withTip.data)).toBe(0);
    expect(withTip.data.payments).toEqual(withExcess.data.payments);
    expect(withTip.data.invoices).toEqual(withExcess.data.invoices);
    expect(unappliedReceipts(withTip.data.payments, withTip.data.checks, withTip.data.adjustments).get(openingCustomer.id)).toBe(180);
    const tipRecord = withTip.data.adjustments.find((row) => row.creditClosure?.kind === 'tip')!;
    expect(tipRecord.creditClosure?.receipts).toEqual([{ paymentId: excessReceipt.id, amount: 1 }]);
    const otherIncome = withTip.data.accounts.find((row) => row.systemKey === 'other-income')!;
    expect(withTip.data.journalEntries.find((row) => row.sourceId === tipRecord.id)?.lines).toEqual([
      expect.objectContaining({ accountId: receivable.id, debit: 1, credit: 0 }),
      expect.objectContaining({ accountId: otherIncome.id, debit: 0, credit: 1 }),
    ]);
    expect((await submit('deletePayment', [excessReceipt.id, 'آزمایش'], withTip.revision)).status).toBe(400);
    expect((await submit('allocatePayment', [excessReceipt.id, [{ invoiceId: openingInvoice.id, amount: 181 }]], withTip.revision)).status).toBe(400);
    expect((await parseAccountingBackup(JSON.stringify(withTip.data))).data.adjustments).toContainEqual(tipRecord);
    const tipReversed = await submit('reverseBalanceClosure', [tipRecord.id, 'برگشت آزمایشی'], withTip.revision);
    expect(tipReversed.status, JSON.stringify(await tipReversed.clone().json())).toBe(200);
    const afterTipReversal = await read();
    expect(openingNet(afterTipReversal.data)).toBe(-1);
    expect(unappliedReceipts(afterTipReversal.data.payments, afterTipReversal.data.checks, afterTipReversal.data.adjustments).get(openingCustomer.id)).toBe(181);
    const lock = await submit('setFinancialPeriodLock', ['2026-01-31', 'بستن دی'], afterTipReversal.revision);
    expect(lock.status, JSON.stringify(await lock.clone().json())).toBe(200);
    const locked = await read();
    const lateEntry = { ...openingReceipt, id: 'late-entry', documentNumber: 'R-LATE', amount: 1 };
    const blocked = await submit('addPayment', [lateEntry], locked.revision);
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).code).toBe('FINANCIAL_PERIOD_LOCKED');
    expect((await read()).revision).toBe(locked.revision);
    const afterLock = await submit('addPayment', [{ ...lateEntry, date: '2026-02-01' }], locked.revision);
    expect(afterLock.status, JSON.stringify(await afterLock.clone().json())).toBe(200);
    const changed = await read();
    const unlock = await submit('setFinancialPeriodLock', ['', 'بازگشایی آزمایشی'], changed.revision);
    expect(unlock.status, JSON.stringify(await unlock.clone().json())).toBe(200);
    const unlocked = await read();
    expect(unlocked.data.settings.financialPeriodLock?.map(({ through }) => through)).toEqual(['2026-01-31', '']);

    const creditCustomer = { ...openingCustomer, id: 'opening-credit-customer', code: 'C3', openingBalance: -150 };
    const creditCustomerSaved = await submit('upsertCustomer', [creditCustomer], unlocked.revision);
    expect(creditCustomerSaved.status, JSON.stringify(await creditCustomerSaved.clone().json())).toBe(200);
    const beforeCreditInvoice = await read();
    expect((await submit('upsertCustomer', [{ ...creditCustomer, openingBalance: -300 }], beforeCreditInvoice.revision)).status).toBe(400);
    const creditInvoice = {
      ...invoice, id: 'opening-credit-invoice', number: 'S-OPENING-CREDIT', customerId: creditCustomer.id,
      items: [{ ...invoice.items[0], id: 'opening-credit-line', productId: undefined, qty: 1 }],
    };
    const creditInvoiceSaved = await submit('finalizeInvoice', [creditInvoice], beforeCreditInvoice.revision);
    expect(creditInvoiceSaved.status, JSON.stringify(await creditInvoiceSaved.clone().json())).toBe(200);
    const beforeCredit = await read();
    expect((await submit('applyOpeningCredit', [creditInvoice.id, 101], beforeCredit.revision)).status).toBe(400);
    expect((await submit('applyOpeningCredit', [openingInvoice.id, 1], beforeCredit.revision)).status).toBe(400);
    const appliedCredit = await submit('applyOpeningCredit', [creditInvoice.id, 100], beforeCredit.revision);
    expect(appliedCredit.status, JSON.stringify(await appliedCredit.clone().json())).toBe(200);
    const afterCredit = await read();
    const creditPayment = afterCredit.data.payments.find((row) => row.method === 'opening-credit')!;
    expect(creditPayment).toMatchObject({ customerId: creditCustomer.id, invoiceId: creditInvoice.id, amount: 100 });
    expect(openingCreditPosition(creditCustomer, afterCredit.data.payments)).toEqual({ credit: 150, applied: 100, available: 50 });
    expect(afterCredit.data.invoices.find((row) => row.id === creditInvoice.id)?.status).toBe('settled');
    expect(unappliedReceipts(afterCredit.data.payments, afterCredit.data.checks, afterCredit.data.adjustments).has(creditCustomer.id)).toBe(false);
    const creditNet = (data: AccountingData) => customerNetBalance(creditCustomer.id, data.invoices, data.payments, data.checks, data.adjustments, creditCustomer.openingBalance, data.returns);
    expect(creditNet(afterCredit.data)).toBe(creditNet(beforeCredit.data));
    const payable = afterCredit.data.accounts.find((row) => row.systemKey === 'accounts-payable')!;
    const creditJournal = afterCredit.data.journalEntries.find((row) => row.sourceId === creditPayment.id)!;
    expect(creditJournal.lines).toEqual([
      expect.objectContaining({ accountId: payable.id, debit: 100, credit: 0 }),
      expect.objectContaining({ accountId: receivable.id, debit: 0, credit: 100 }),
    ]);
    expect((await parseAccountingBackup(JSON.stringify(afterCredit.data))).data.payments).toContainEqual(creditPayment);
    expect((await submit('allocatePayment', [creditPayment.id, []], afterCredit.revision)).status).toBe(400);
    const secondCreditInvoice = {
      ...creditInvoice, id: 'second-credit-invoice', number: 'S-SECOND-OPENING-CREDIT',
      items: [{ ...creditInvoice.items[0], id: 'second-credit-line' }],
    };
    const secondCreditInvoiceSaved = await submit('finalizeInvoice', [secondCreditInvoice], afterCredit.revision);
    expect(secondCreditInvoiceSaved.status, JSON.stringify(await secondCreditInvoiceSaved.clone().json())).toBe(200);
    const beforeSecondCredit = await read();
    expect((await submit('applyOpeningCredit', [secondCreditInvoice.id, 51], beforeSecondCredit.revision)).status).toBe(400);
    const appliedSecondCredit = await submit('applyOpeningCredit', [secondCreditInvoice.id, 50], beforeSecondCredit.revision);
    expect(appliedSecondCredit.status, JSON.stringify(await appliedSecondCredit.clone().json())).toBe(200);
    const afterSecondCredit = await read();
    expect(openingCreditPosition(creditCustomer, afterSecondCredit.data.payments).available).toBe(0);
    expect(afterSecondCredit.data.invoices.find((row) => row.id === secondCreditInvoice.id)?.status).toBe('partial');
    const revokedCredit = await submit('deletePayment', [creditPayment.id, 'لغو تخصیص آزمایشی'], afterSecondCredit.revision);
    expect(revokedCredit.status, JSON.stringify(await revokedCredit.clone().json())).toBe(200);
    const afterRevocation = await read();
    expect(openingCreditPosition(creditCustomer, afterRevocation.data.payments).available).toBe(100);
    expect(paymentCapacity(creditInvoice, afterRevocation.data).outstanding).toBe(100);
    expect(creditNet(afterRevocation.data)).toBe(creditNet(afterSecondCredit.data));
    expect(afterRevocation.data.journalEntries.some((row) => row.reversalOf === creditJournal.id)).toBe(true);

    const followUp = { note: 'تماس انجام شد', nextDate: '2026-12-10' };
    const invalidFollowUp = await submit('setCollectionFollowUp', [secondCreditInvoice.id, { ...followUp, nextDate: '2026-02-30' }], afterRevocation.revision);
    expect(invalidFollowUp.status).toBe(400);
    const savedFollowUp = await submit('setCollectionFollowUp', [secondCreditInvoice.id, followUp], afterRevocation.revision);
    expect(savedFollowUp.status, JSON.stringify(await savedFollowUp.clone().json())).toBe(200);
    const afterFollowUp = await read();
    expect(afterFollowUp.data.invoices.find((row) => row.id === secondCreditInvoice.id)?.collectionFollowUp).toEqual(followUp);
    expect(afterFollowUp.data.journalEntries).toEqual(afterRevocation.data.journalEntries);
    expect(afterFollowUp.data.stockMovements).toEqual(afterRevocation.data.stockMovements);
    expect(afterFollowUp.data.payments).toEqual(afterRevocation.data.payments);
    const clearedFollowUp = await submit('setCollectionFollowUp', [secondCreditInvoice.id, { note: '' }], afterFollowUp.revision);
    expect(clearedFollowUp.status).toBe(200);
    expect((await read()).data.invoices.find((row) => row.id === secondCreditInvoice.id)?.collectionFollowUp).toBeUndefined();
  });
});
