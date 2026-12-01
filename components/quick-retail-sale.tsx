'use client';
import { useShallow } from 'zustand/react/shallow';

import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Minus, Plus, ScanBarcode, ShoppingCart, Trash2 } from 'lucide-react';
import { AppNavbarContent } from '@/components/app-navbar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { FormattedInput } from '@/components/ui/formatted-input';
import { SettlementAccountSelect } from '@/components/forms/settlement-account-select';
import { RegisterClosingDialog } from '@/components/register-closing-dialog';
import { Field } from '@/components/ui/field';
import { useAccountingNavigation } from '@/components/accounting-app';
import { inventoryAvailability } from '@/lib/domain/quote-reservations';
import { retailWalkInCustomer } from '@/lib/domain/retail-customer';
import { useReservationClock } from '@/hooks/use-reservation-clock';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, Payment } from '@/lib/types';
import { cn, invoiceTotal, money, uid } from '@/lib/utils';
import { todayIso } from '@/lib/standards';
import { notify } from '@/lib/feedback';
import { flushAccountingPersistence } from '@/lib/storage';
import { formatDocumentNumber } from '@/lib/standards';

type CartLine = { productId: string; qty: number; unitPrice: number; discount: number };

export function QuickRetailSale() {
  const reservationNow = useReservationClock();
  const store = useAccountingStore(useShallow((state) => ({ customers: state.customers, finalizeInvoiceWithPayment: state.finalizeInvoiceWithPayment, products: state.products, quotes: state.quotes, invoices: state.invoices, settings: state.settings })));
  const navigation = useAccountingNavigation();
  const searchRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [query, setQuery] = useState('');
  const [activeResult, setActiveResult] = useState(-1);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState(retailWalkInCustomer.id);
  const [amountReceived, setAmountReceived] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'mixed'>('cash');
  const [cashAmount, setCashAmount] = useState<number | null>(null);
  const [cashAccountId, setCashAccountId] = useState<string>();
  const [cardAccountId, setCardAccountId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [customerError, setCustomerError] = useState('');
  const [cartError, setCartError] = useState('');
  const [receiptError, setReceiptError] = useState('');
  const products = store.products.filter((product) => product.kind === 'product' && !product.archived);
  const walkIn = customerId === retailWalkInCustomer.id;
  const customer = store.customers.find((item) => item.id === customerId) ?? (walkIn ? retailWalkInCustomer : undefined);
  const matching = useMemo(() => products.filter((product) => `${product.name} ${product.code} ${product.sku || ''} ${product.barcode || ''}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8), [products, query]);
  const priceFor = (productId: string) => {
    const product = products.find((item) => item.id === productId);
    if (!product) return 0;
    const customerPrice = customerId ? product.customerPrices?.[customerId] : undefined;
    const groupPrice = customer?.priceGroup ? product.customerGroupPrices?.[customer.priceGroup] : undefined;
    return Number(customerPrice ?? groupPrice ?? product.salePrice);
  };
  const gross = cart.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
  const discount = cart.reduce((sum, line) => sum + Math.min(line.unitPrice * line.qty, line.discount), 0);
  const total = Math.max(0, gross - discount);

  const addProduct = (productId: string) => {
    setCart((previous) => {
      const found = previous.find((item) => item.productId === productId);
      return found ? previous.map((item) => item.productId === productId ? { ...item, qty: item.qty + 1 } : item) : [...previous, { productId, qty: 1, unitPrice: priceFor(productId), discount: 0 }];
    });
    setQuery('');
    setActiveResult(-1);
    searchRef.current?.focus();
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!query || !matching.length) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveResult((current) => current < 0 && step < 0 ? matching.length - 1 : (current + step + matching.length) % matching.length);
      return;
    }
    if (event.key === 'Escape' && query) { setQuery(''); setActiveResult(-1); return; }
    if (event.key !== 'Enter' || !query.trim()) return;
    event.preventDefault();
    const code = query.trim().toLowerCase();
    const exact = products.find((product) => [product.barcode, product.sku, product.code].some((value) => value?.trim().toLowerCase() === code));
    if (matching[activeResult]) addProduct(matching[activeResult].id);
    else if (exact) addProduct(exact.id);
    else if (matching[0]) addProduct(matching[0].id);
    else notify('کالا با این بارکد یا جست‌وجو پیدا نشد.', 'warning');
  };

  const checkout = async () => {
    if (submitting.current) return;
    setCustomerError(''); setCartError(''); setReceiptError('');
    if (!customer) { const message = 'برای ثبت فروش مشتری انتخاب کنید.'; setCustomerError(message); return notify(message, 'error'); }
    if (!cart.length) { const message = 'سبد فروش خالی است.'; setCartError(message); return notify(message, 'error'); }
    const lines = cart.map((line) => ({ line, product: products.find((item) => item.id === line.productId) }));
    const invalid = lines.find(({ line, product }) => !product || !Number.isFinite(line.qty) || line.qty <= 0 || !Number.isFinite(line.unitPrice) || line.unitPrice < 0 || !Number.isFinite(line.discount) || line.discount < 0 || line.discount > line.unitPrice * line.qty);
    if (invalid) { const message = 'تعداد، قیمت یا تخفیف یکی از اقلام معتبر نیست.'; setCartError(message); return notify(message, 'error'); }
    const shortage = lines.find(({ line, product }) => Boolean(product && inventoryAvailability(store, product.id, reservationNow).available < line.qty));
    if (shortage?.product) { const message = `موجودی ${shortage.product.name} کافی نیست؛ موجودی قابل فروش ${money(inventoryAvailability(store, shortage.product.id, reservationNow).available)} ${shortage.product.unit} است.`; setCartError(message); return notify(message, 'error'); }
    const now = new Date().toISOString();
    const invoice: Invoice = {
      id: uid('invoice'), number: formatDocumentNumber(store.settings.numbering.sale), businessProfileId: store.settings.defaultBusinessProfileId,
      templateId: store.settings.defaultInvoiceTemplateId, paperSize: store.settings.defaultInvoicePaperSize,
      kind: 'sale', status: 'draft', date: todayIso(), customerId: customer.id, customerName: customer.name,
      customerPhone: customer.phone, customerAddress: customer.address, customerNationalId: customer.nationalId,
      customerEconomicCode: customer.economicCode, customerPostalCode: customer.postalCode,
      items: lines.map(({ line, product }) => ({ id: uid('line'), productId: product!.id, description: product!.name, unit: product!.unit, qty: line.qty, unitPrice: line.unitPrice, discount: line.discount })),
      discount: 0, tax: 0, shipping: 0, notes: 'ثبت‌شده از فروش سریع', createdAt: now, updatedAt: now,
    };
    const expectedTotal = invoiceTotal(invoice);
    const received = amountReceived ?? (walkIn ? expectedTotal : 0);
    if (!Number.isFinite(received) || received < 0 || received > expectedTotal) { const message = 'مبلغ دریافتی باید بین صفر و مبلغ فاکتور باشد.'; setReceiptError(message); return notify(message, 'error'); }
    const cash = cashAmount ?? 0;
    if (paymentMethod === 'mixed' && (!Number.isFinite(cash) || cash <= 0 || cash >= received)) {
      setReceiptError('برای دریافت ترکیبی، سهم نقد را کمتر از کل دریافتی و بیشتر از صفر وارد کنید.');
      return;
    }
    const methods: Array<{ method: 'cash' | 'card'; amount: number }> = paymentMethod === 'mixed'
      ? [{ method: 'cash', amount: cash }, { method: 'card', amount: received - cash }]
      : received > 0 ? [{ method: paymentMethod, amount: received }] : [];
    const sequence = store.settings.numbering.receipt;
    const receipts: Payment[] = methods.map(({ method, amount }, index) => ({
      id: uid('payment'), documentNumber: formatDocumentNumber({ ...sequence, next: sequence.next + index }), invoiceId: invoice.id,
      customerId: customer.id, direction: 'receipt', method, amount, date: invoice.date, notes: 'دریافت هنگام فروش سریع',
      settlementAccountId: method === 'cash' ? cashAccountId : cardAccountId,
    }));
    submitting.current = true;
    setBusy(true);
    try {
      const finalized = store.finalizeInvoiceWithPayment(invoice, receipts);
      if (!finalized.ok || !finalized.invoice) { const message = finalized.message || 'ثبت فروش انجام نشد.'; setCartError(message); return notify(message, 'error'); }
      await flushAccountingPersistence();
      notify(received >= expectedTotal ? 'فروش و دریافت کامل ثبت شد.' : received > 0 ? 'فروش و دریافت جزئی ثبت شد.' : 'فروش با مانده دریافتنی ثبت شد.', 'success');
      setCart([]); setAmountReceived(null); setCashAmount(null);
      navigation.viewInvoice(finalized.invoice.id, 'sale');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'ذخیره فروش روی سرور انجام نشد؛ اطلاعات سبد حفظ شده است.';
      setReceiptError(message);
      notify(message, 'error');
    } finally { submitting.current = false; setBusy(false); }
  };

  return <div className="space-y-5" dir="rtl" onKeyDown={(event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing && cart.length && customer) {
      event.preventDefault();
      void checkout();
    }
  }}>
    <AppNavbarContent title="فروش سریع کالا" subtitle="جست‌وجو یا اسکن بارکد، ثبت فروش و دریافت"
      actions={<RegisterClosingDialog defaultCash={cashAccountId} defaultCard={cardAccountId} />} />
    <div className="grid gap-5 xl:grid-cols-[1.2fr_.8fr]">
      <div className="space-y-4"><Card><CardHeader><CardTitle className="flex items-center gap-2"><ScanBarcode className="h-5 w-5 text-sky-600" />جست‌وجو / بارکد</CardTitle></CardHeader><CardContent className="space-y-3"><Input ref={searchRef} autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setActiveResult(-1); }} onKeyDown={handleSearchKeyDown} aria-label="جست‌وجو یا اسکن بارکد کالا" placeholder="اسکن بارکد یا جست‌وجوی نام، SKU و کد" dir="auto" />{query && <div className="divide-y rounded-xl border border-slate-200">{matching.map((product, index) => <button key={product.id} onClick={() => addProduct(product.id)} className={cn('flex w-full items-center justify-between gap-3 p-3 text-right hover:bg-slate-50', activeResult === index && 'bg-sky-50 ring-1 ring-inset ring-sky-400')}><span><b>{product.name}</b><span className="mr-2 text-xs text-slate-400">{product.sku || product.barcode || product.code}</span></span><span className="text-left text-xs text-slate-500">{money(priceFor(product.id))} · قابل فروش {money(inventoryAvailability(store, product.id, reservationNow).available)} · رزرو {money(inventoryAvailability(store, product.id, reservationNow).reserved)}</span></button>)}{!matching.length && <div className="p-4 text-sm text-slate-400">کالایی پیدا نشد.</div>}</div>}</CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShoppingCart className="h-5 w-5 text-sky-600" />سبد فروش <span className="text-xs font-normal text-slate-400">{cart.length} قلم</span></CardTitle></CardHeader><CardContent className="space-y-3">{cart.map((line) => { const product = products.find((item) => item.id === line.productId); if (!product) return null; return <div key={line.productId} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_auto_auto_auto]"><div className="min-w-0"><b className="block truncate text-sm">{product.name}</b><span className="text-xs text-slate-500">موجودی واقعی {money(product.stock)} · رزرو {money(inventoryAvailability(store, product.id, reservationNow).reserved)} · قابل فروش {money(inventoryAvailability(store, product.id, reservationNow).available)} {product.unit}</span><FormattedInput aria-label={`قیمت واحد ${product.name}`} className="mt-1 h-8 w-36 px-2" min={0} value={line.unitPrice} onValueChange={(unitPrice) => setCart((items) => items.map((item) => item.productId === product.id ? { ...item, unitPrice } : item))} /></div><div className="flex items-center gap-1"><Button size="icon" variant="outline" onClick={() => setCart((items) => items.map((item) => item.productId === product.id ? { ...item, qty: Math.max(1, item.qty - 1) } : item))}><Minus className="h-3.5 w-3.5" /></Button><Input aria-label={`تعداد ${product.name}`} className="h-9 w-16 px-2 text-center" type="number" min="1" step="any" value={line.qty} onChange={(event) => setCart((items) => items.map((item) => item.productId === product.id ? { ...item, qty: Number(event.target.value) } : item))} /><Button size="icon" variant="outline" onClick={() => setCart((items) => items.map((item) => item.productId === product.id ? { ...item, qty: item.qty + 1 } : item))}><Plus className="h-3.5 w-3.5" /></Button></div><label className="flex items-center gap-2 text-xs text-slate-500">تخفیف<FormattedInput className="h-9 w-28 px-2" min={0} max={line.unitPrice * line.qty} value={line.discount} onValueChange={(discount) => setCart((items) => items.map((item) => item.productId === product.id ? { ...item, discount } : item))} /></label><Button size="icon" variant="ghost" className="text-rose-600" title="حذف از سبد" onClick={() => setCart((items) => items.filter((item) => item.productId !== product.id))}><Trash2 className="h-4 w-4" /></Button></div>; })}{!cart.length && <div className="py-8 text-center text-sm text-slate-400">با جست‌وجو یا اسکن بارکد کالا را به سبد اضافه کنید.</div>}{cartError && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{cartError}</div>}</CardContent></Card>
      </div>
      <Card className="h-fit"><CardHeader><CardTitle>مشتری و دریافت</CardTitle></CardHeader><CardContent className="space-y-4"><label className="space-y-1 text-xs font-bold text-slate-600">مشتری<Select value={customerId} onChange={(event) => { const nextCustomerId = event.target.value; const nextCustomer = store.customers.find((item) => item.id === nextCustomerId); setCustomerId(nextCustomerId); setAmountReceived(null); setCashAmount(null); setCart((items) => items.map((line) => { const product = products.find((item) => item.id === line.productId); if (!product) return line; const customerPrice = nextCustomerId ? product.customerPrices?.[nextCustomerId] : undefined; const groupPrice = nextCustomer?.priceGroup ? product.customerGroupPrices?.[nextCustomer.priceGroup] : undefined; return { ...line, unitPrice: Number(customerPrice ?? groupPrice ?? product.salePrice) }; })); }}><option value={retailWalkInCustomer.id}>مشتری گذری</option>{store.customers.filter((item) => item.id !== retailWalkInCustomer.id && item.kind !== 'supplier' && item.status !== 'archived').map((item) => <option key={item.id} value={item.id}>{item.name}{item.priceGroup ? ` · ${item.priceGroup}` : ''}</option>)}</Select></label>{customerError && <span className="text-xs text-rose-600" role="alert">{customerError}</span>}<div className="rounded-2xl bg-slate-50 p-4"><div className="flex justify-between text-sm"><span>ناخالص</span><span>{money(gross)} {store.settings.currency}</span></div><div className="mt-2 flex justify-between text-sm"><span>تخفیف</span><span>{money(discount)} {store.settings.currency}</span></div><div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-base font-black"><span>جمع فروش</span><span>{money(total)} {store.settings.currency}</span></div></div><div className="grid gap-2 sm:grid-cols-2"><label className="space-y-1 text-xs font-bold text-slate-600">مبلغ دریافتی<FormattedInput onClear={() => setAmountReceived(null)} min={0} max={total} value={amountReceived} onValueChange={setAmountReceived} placeholder={walkIn ? money(total) : '۰'} /></label><label className="space-y-1 text-xs font-bold text-slate-600">روش دریافت<Select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}><option value="cash">نقد</option><option value="card">کارت</option><option value="mixed">نقد و کارت</option></Select></label></div>
        {(amountReceived ?? (walkIn ? total : 0)) > 0 && <div className="grid gap-2 sm:grid-cols-2">
          {paymentMethod !== 'card' && <Field label="صندوق دریافت"><SettlementAccountSelect method="cash" value={cashAccountId} onChange={setCashAccountId} disabled={busy} /></Field>}
          {paymentMethod !== 'cash' && <Field label="حساب دریافت کارت"><SettlementAccountSelect method="card" value={cardAccountId} onChange={setCardAccountId} disabled={busy} /></Field>}
        </div>}
        {paymentMethod === 'mixed' && <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-bold text-slate-600">سهم نقد<FormattedInput min={0} max={amountReceived ?? (walkIn ? total : 0)} value={cashAmount} onValueChange={setCashAmount} onClear={() => setCashAmount(null)} /></label>
          <div className="self-end py-2 text-sm text-slate-600">سهم کارت <strong>{money(Math.max(0, (amountReceived ?? (walkIn ? total : 0)) - (cashAmount ?? 0)), 4)} {store.settings.currency}</strong></div>
        </div>}{receiptError && <div className="text-xs text-rose-600" role="alert">{receiptError}</div>}<div className="text-xs leading-5 text-slate-500">موجودی پیش از ثبت قطعی کنترل می‌شود. فاکتور، موجودی و دریافت در یک فرمان ثبت می‌شوند؛ {walkIn ? 'فروش به مشتری گذری باید کامل تسویه شود.' : 'دریافت کمتر از کل، مانده فاکتور را باز می‌گذارد.'}</div><Button className="w-full" disabled={busy || !cart.length || !customer} onClick={checkout}>ثبت فروش نهایی</Button><p className="text-xs text-slate-500">کلیدهای جهت‌دار برای انتخاب کالا، Enter برای افزودن و Ctrl+Enter برای ثبت فروش</p></CardContent></Card>
    </div>
  </div>;
}
