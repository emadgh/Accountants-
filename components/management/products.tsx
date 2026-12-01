'use client';
import { AppNavbarContent } from '@/components/app-navbar';
import { archiveFilterOptions, FilterChoices, FilterSearch, TableToolbar } from '@/components/ui/table-toolbar';
import { useUrlValue } from '@/hooks/use-url-value';
import { CustomerOptions } from '@/components/ui/customer-options';
import { RecordAction } from '@/components/ui/record-row';
import { useRecordId } from '@/hooks/use-record-id';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useAsyncSubmission } from '@/hooks/use-persisted-action';
import { useShallow } from 'zustand/react/shallow';

import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import tint from '@/components/ui/tinted-table.module.css';
import { persistOperation } from '@/lib/operation-result';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Select } from '@/components/ui/input';
import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { UnsavedChangesBadge, useUnsavedDraft } from '@/components/ui/unsaved-changes';
import { confirmDialog, notify } from '@/lib/feedback';
import { flushAccountingPersistence } from '@/lib/storage';
import { useAccountingStore } from '@/lib/store';
import type { Product } from '@/lib/types';
import { cn, money, uid } from '@/lib/utils';
import {
  Archive,
  Edit3, Eye,
  Plus,
  Trash2
} from 'lucide-react';
import { useState } from 'react';

import { inventoryAvailabilityByProduct } from '@/lib/domain/quote-reservations';
import { useReservationClock } from '@/hooks/use-reservation-clock';
export function ProductsView() {
  const submission = useAsyncSubmission();
  const now = useReservationClock();
  const { products, quotes, invoices, customers, upsertProduct, deleteProduct, settings } = useAccountingStore(useShallow((state) => ({ products: state.products, quotes: state.quotes, invoices: state.invoices, customers: state.customers, upsertProduct: state.upsertProduct, deleteProduct: state.deleteProduct, settings: state.settings })));
  const [q, setQ] = useUrlValue<string>('q', '');
  const [edit, setEdit] = useState<Product | null>(null);
  const [productId, selectProduct] = useRecordId();
  const selectedProduct = products.find((product) => product.id === productId);
  const setSelectedProduct = (product: Product | null) => selectProduct(product?.id ?? null);
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [archiveFilter, setArchiveFilter] = useUrlValue<'active' | 'archived' | 'all'>('status', 'active', (value) => value === 'archived' || value === 'all' ? value : 'active');
  const [priceCustomerId, setPriceCustomerId] = useState('');
  const [priceCustomerAmount, setPriceCustomerAmount] = useState<number | null>(null);
  const [priceGroupName, setPriceGroupName] = useState('');
  const [priceGroupAmount, setPriceGroupAmount] = useState<number | null>(null);
  const productDraft = useUnsavedDraft<Product>('کالا / خدمت');
  const list = products.filter((product) => archiveFilter === 'all' || Boolean(product.archived) === (archiveFilter === 'archived')).filter((product) => (product.name + ' ' + product.code + ' ' + product.sku + ' ' + product.barcode + ' ' + product.category).toLowerCase().includes(q.toLowerCase()));
  const startEdit = (product?: Product) => {
    const draft = product ? { ...product } : { id: uid('prd'), code: String(1000 + products.length + 1), name: '', kind: 'product' as const, unit: 'عدد', salePrice: 0, buyPrice: 0, averageCost: 0, stock: 0, minStock: 0, sku: '', barcode: '', category: '', archived: false, customerPrices: {}, customerGroupPrices: {} };
    setPriceCustomerId(''); setPriceCustomerAmount(null); setPriceGroupName(''); setPriceGroupAmount(null);
    productDraft.markClean(draft);
    setFormError('');
    setEdit(draft);
    setOpen(true);
  };
  const closeProductForm = () => productDraft.requestClose(edit, () => setOpen(false));
  const existing = edit ? products.some((product) => product.id === edit.id) : false;
  const availability = inventoryAvailabilityByProduct({ products, quotes, invoices }, now);
  const rows = list.map((product) => ({
    product,
    stock: availability.get(product.id),
  }));
  const columns: RecordColumn<typeof rows[number]>[] = [
    { id: 'code', title: 'کد / SKU', sortValue: ({ product }) => product.code, cell: ({ product }) => <strong>{product.code}{product.sku && <span className="block text-xs text-slate-500">SKU {product.sku}</span>}</strong> },
    { id: 'barcode', title: 'بارکد', cell: ({ product }) => <bdi>{product.barcode || '—'}</bdi> },
    { id: 'name', title: 'نام', sortValue: ({ product }) => product.name, cell: ({ product }) => <RecordAction onOpen={() => setSelectedProduct(product)}>{product.name}</RecordAction> },
    { id: 'category', title: 'دسته', sortValue: ({ product }) => product.category || null, cell: ({ product }) => product.category || '—' },
    { id: 'kind', title: 'نوع', cell: ({ product }) => <Badge className={product.kind === 'service' ? 'bg-violet-50 text-violet-700' : 'bg-sky-50 text-sky-700'}>{product.kind === 'service' ? 'خدمت' : 'کالا'}</Badge> },
    { id: 'price', title: 'قیمت فروش', sortValue: ({ product }) => product.salePrice, className: tint.amount, cell: ({ product }) => money(product.salePrice) + ' ' + settings.currency },
    { id: 'stock', title: 'موجودی واقعی', sortValue: ({ stock }) => stock?.physical ?? null, cell: ({ product, stock }) => stock ? <span className={stock.physical <= product.minStock ? 'font-bold text-rose-700' : ''}>{money(stock.physical)} {product.unit}</span> : '—' },
    { id: 'reserved', title: 'رزروشده', sortValue: ({ stock }) => stock?.reserved ?? null, cell: ({ stock }) => stock ? money(stock.reserved) : '—' },
    { id: 'available', title: 'قابل فروش', sortValue: ({ stock }) => stock?.available ?? null, cell: ({ stock }) => stock ? money(stock.available) : '—' },
    { id: 'status', title: 'وضعیت', sortValue: ({ product }) => Number(product.archived || false), cell: ({ product }) => <Badge className={product.archived ? 'bg-slate-100 text-slate-500' : 'bg-emerald-50 text-emerald-700'}>{product.archived ? 'آرشیو' : 'فعال'}</Badge> },
  ];

  return <div className="space-y-5">
    <AppNavbarContent title="کالا و خدمات" subtitle="تعریف کالا، خدمت و قیمت‌ها؛ تغییر موجودی کالای موجود فقط از بخش انبار انجام می‌شود" actions={<Button onClick={() => startEdit()}><Plus className="h-4 w-4" /> کالا / خدمت جدید</Button>} />
    <Card>
      <TableToolbar choices={<FilterChoices label="وضعیت بایگانی" value={archiveFilter} options={archiveFilterOptions} onChange={setArchiveFilter} />}><FilterSearch value={q} onChange={setQ} /></TableToolbar>
      <RecordTable tableId="products" rows={rows} columns={columns} resetKey={JSON.stringify([q, archiveFilter])} minWidth={900}
        rowId={({ product }) => product.id} onOpenRow={({ product }) => setSelectedProduct(product)}
        rowClassName={({ product }) => product.archived ? '' : cn(tint.row, product.kind === 'service' ? tint.violet : tint.blue)}
        emptyText="کالا یا خدمتی پیدا نشد." actions={({ product }) => <><Button variant="ghost" size="icon" onClick={() => setSelectedProduct(product)} title="نمایش جزئیات" aria-label={'نمایش جزئیات ' + product.name}><Eye className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => startEdit(product)} title="ویرایش"><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="icon" className={product.archived ? 'text-emerald-600' : 'text-amber-600'} onClick={() => { const result = upsertProduct({ ...product, archived: !product.archived }); if (!result.ok) notify(result.message || 'تغییر وضعیت کالا انجام نشد.', 'error'); }} title={product.archived ? 'فعال‌سازی' : 'آرشیو کردن'}><Archive className="h-4 w-4" /></Button><Button variant="ghost" size="icon" className="text-rose-600" onClick={async () => { if (await confirmDialog('این مورد حذف شود؟', { title: 'حذف کالا / خدمت', confirmLabel: 'حذف', danger: true })) { const result = await persistOperation(() => deleteProduct(product.id)); if (!result.ok) notify(result.message || 'حذف کالا / خدمت انجام نشد.', 'error'); } }} title="حذف"><Trash2 className="h-4 w-4" /></Button></>} />
    </Card>

    <Dialog open={open} onOpenChange={(nextOpen) => { if (nextOpen) setOpen(true); else void closeProductForm(); }}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader><div className="flex flex-wrap items-center gap-2"><DialogTitle className="text-lg font-black">تعریف کالا / خدمت</DialogTitle><UnsavedChangesBadge visible={productDraft.hasChanges(edit)} /></div><DialogDescription className="text-sm text-slate-500">موجودی اولیه فقط هنگام ایجاد کالا قابل ثبت است. بعد از آن هر تغییر موجودی در کاردکس ثبت می‌شود.</DialogDescription></DialogHeader>
        {edit && <div className="grid gap-3 sm:grid-cols-2">
          {formError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2">{formError}</p>}
          <Field label="نام *"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="کد"><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
          <Field label="SKU"><Input value={edit.sku || ''} onChange={(e) => setEdit({ ...edit, sku: e.target.value })} /></Field>
          <Field label="بارکد"><Input dir="ltr" value={edit.barcode || ''} onChange={(e) => setEdit({ ...edit, barcode: e.target.value })} /></Field>
          <Field label="دسته‌بندی"><Input value={edit.category || ''} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></Field>
          <Field label="نوع"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Product['kind'] })}><option value="product">کالا</option><option value="service">خدمت</option></Select></Field>
          <Field label="واحد"><Input value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} /></Field>
          <Field label="قیمت خرید / مبنا"><FormattedInput min={0} value={edit.buyPrice} onValueChange={(buyPrice) => setEdit({ ...edit, buyPrice })} /></Field>
          <Field label="قیمت فروش"><FormattedInput min={0} value={edit.salePrice} onValueChange={(salePrice) => setEdit({ ...edit, salePrice })} /></Field>
          {edit.kind === 'product' && <>
            <Field label={existing ? 'موجودی فعلی' : 'موجودی اولیه'}>
              <FormattedInput allowNegative disabled={existing} className={existing ? 'bg-slate-100' : ''} value={edit.stock} onValueChange={(stock) => setEdit({ ...edit, stock })} />
              {existing && <span className="mt-1 block text-[10px] leading-5 text-slate-400">برای تغییر موجودی از «انبار → شمارش / اصلاح موجودی» استفاده کنید.</span>}
            </Field>
            <Field label="حداقل موجودی"><FormattedInput min={0} value={edit.minStock} onValueChange={(minStock) => setEdit({ ...edit, minStock })} /></Field>
          </>}
          <div className="space-y-2 rounded-xl bg-slate-50 p-3 sm:col-span-2"><div className="text-xs font-black">قیمت‌های ویژه فروش</div><div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]"><Select value={priceCustomerId} onChange={(event) => setPriceCustomerId(event.target.value)}><option value="">مشتری</option><CustomerOptions customers={customers.filter((customer) => customer.kind !== 'supplier')} /></Select><FormattedInput onClear={() => setPriceCustomerAmount(null)} min={0} aria-label="قیمت مشتری" placeholder="قیمت مشتری" value={priceCustomerAmount} onValueChange={setPriceCustomerAmount} /><Button type="button" variant="outline" onClick={() => { if (!priceCustomerId || priceCustomerAmount === null || priceCustomerAmount < 0) return; setEdit({ ...edit, customerPrices: { ...(edit.customerPrices || {}), [priceCustomerId]: priceCustomerAmount } }); }}>افزودن</Button></div><div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]"><Input placeholder="گروه مشتری (مثلاً همکار)" value={priceGroupName} onChange={(event) => setPriceGroupName(event.target.value)} /><FormattedInput onClear={() => setPriceGroupAmount(null)} min={0} aria-label="قیمت گروه" placeholder="قیمت گروه" value={priceGroupAmount} onValueChange={setPriceGroupAmount} /><Button type="button" variant="outline" onClick={() => { const key = priceGroupName.trim(); if (!key || priceGroupAmount === null || priceGroupAmount < 0) return; setEdit({ ...edit, customerGroupPrices: { ...(edit.customerGroupPrices || {}), [key]: priceGroupAmount } }); }}>ثبت قیمت گروه</Button></div><div className="flex flex-wrap gap-2 text-[11px] text-slate-500">{Object.entries(edit.customerPrices || {}).map(([id, price]) => <span key={id} className="rounded-lg bg-white px-2 py-1">{customers.find((customer) => customer.id === id)?.name || id}: {money(price)}</span>)}{Object.entries(edit.customerGroupPrices || {}).map(([group, price]) => <span key={group} className="rounded-lg bg-white px-2 py-1">گروه {group}: {money(price)}</span>)}</div></div>
          <div className="flex items-center justify-between gap-2 sm:col-span-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(edit.archived)} onChange={(event) => setEdit({ ...edit, archived: event.target.checked })} /> آرشیو شده</label><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => void closeProductForm()}>انصراف</Button><Button disabled={submission.busy || !edit.name.trim()} onClick={() => submission.run(async () => { setFormError(''); const result = upsertProduct(edit); if (!result.ok) { setFormError(result.message || 'ذخیره کالا انجام نشد.'); return; } try { await flushAccountingPersistence(); } catch (error) { setFormError(error instanceof Error ? error.message : 'ذخیره کالا روی سرور انجام نشد. اطلاعات فرم حفظ شد.'); return; } productDraft.markClean(edit); setOpen(false); })}>ذخیره</Button></div></div>
        </div>}
      </DialogContent>
    </Dialog>
    <RecordDetailsDialog
      open={!!selectedProduct}
      onOpenChange={(open) => !open && setSelectedProduct(null)}
      title={selectedProduct?.name || 'جزئیات کالا / خدمت'}
      fields={selectedProduct ? [
        { label: 'کد', value: selectedProduct.code },
        { label: 'SKU', value: selectedProduct.sku || '—' },
        { label: 'بارکد', value: selectedProduct.barcode || '—' },
        { label: 'دسته', value: selectedProduct.category || '—' },
        { label: 'نوع', value: selectedProduct.kind === 'service' ? 'خدمت' : 'کالا' },
        { label: 'واحد', value: selectedProduct.unit },
        { label: 'قیمت خرید / مبنا', value: money(selectedProduct.buyPrice) + ' ' + settings.currency },
        { label: 'قیمت فروش', value: money(selectedProduct.salePrice) + ' ' + settings.currency },
        { label: 'موجودی', value: selectedProduct.kind === 'product' ? money(selectedProduct.stock) + ' ' + selectedProduct.unit : '—' },
        { label: 'حداقل موجودی', value: selectedProduct.kind === 'product' ? money(selectedProduct.minStock) + ' ' + selectedProduct.unit : '—' },
        { label: 'میانگین بهای تمام‌شده', value: selectedProduct.kind === 'product' ? money(selectedProduct.averageCost ?? selectedProduct.buyPrice) + ' ' + settings.currency : '—' },
      ] : []}
      onEdit={selectedProduct ? () => { const product = selectedProduct; setSelectedProduct(null); startEdit(product); } : undefined}
    />
  </div>;
}

