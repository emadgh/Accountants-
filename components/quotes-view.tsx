'use client';
import { FilterSearch, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { useUrlValue } from '@/hooks/use-url-value';
import { DocumentProductPicker } from '@/components/forms/document-product-picker';
import { productLinePatch, patchDocumentLine } from '@/lib/domain/document-line';
import { useShallow } from 'zustand/react/shallow';

import { useAccountingNavigation } from '@/components/accounting-app';
import { AppNavbarContent } from '@/components/app-navbar';
import { NumberEdit } from '@/components/forms/document-number-edit';
import { PartyPicker } from '@/components/forms/party-picker';
import { QuoteStatus, quoteStatusLabels } from '@/components/management/shared';
import { Button } from '@/components/ui/button';
import { Card,CardContent,CardHeader,CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { confirmDialog, notify } from '@/lib/feedback';
import { useReservationClock } from '@/hooks/use-reservation-clock';
import { effectiveQuoteStatus, quoteExpired, quoteReservationItems } from '@/lib/domain/quote-reservations';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Quote } from '@/lib/types';
import { invoiceTotal,money,normalizeDateKey,uid } from '@/lib/utils';
import { ArrowRight, Check,FilePlus2,Send,X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { RecordAction } from '@/components/ui/record-row';
import { buildViewHref } from '@/components/app-routes';
import { useEffect,useMemo,useState } from 'react';

export function QuotesView() {
  const submission = usePersistedAction();
  const now = useReservationClock();
  const [reserveStock, setReserveStock] = useState(false);
  const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
  const store = useAccountingStore(useShallow((state) => ({ convertQuoteToInvoice: state.convertQuoteToInvoice, customers: state.customers, invoices: state.invoices, products: state.products, projects: state.projects, quotes: state.quotes, reserveDocumentNumber: state.reserveDocumentNumber, setQuoteStatus: state.setQuoteStatus, expireQuotes: state.expireQuotes, settings: state.settings, upsertQuote: state.upsertQuote })));
  const navigation = useAccountingNavigation();
  const searchParams = useSearchParams();
  const focusedQuoteId = searchParams.get('quoteId') || '';
  const initialProjectId = searchParams.get('projectId') || '';
  const initialProject = store.projects.find((project) => project.id === initialProjectId);
  const [query, setQuery] = useUrlValue<string>('q', '');
  const [statusFilter, setStatusFilter] = useUrlValue<'all' | Quote['status']>('status', 'all', (value) => Object.hasOwn(quoteStatusLabels, value) ? value as Quote['status'] : 'all');
  const [creating, setCreating] = useState(Boolean(initialProject) && !focusedQuoteId);
  const [customerId, setCustomerId] = useState(initialProject?.customerId || '');
  const [projectId, setProjectId] = useState(initialProject?.id || '');
  const [validUntil, setValidUntil] = useState('');
  const [items, setItems] = useState<Array<{ id: string; productId?: string; description: string; unit: string; qty: string; unitPrice: string }>>([{ id: 'quote-line-1', description: '', unit: 'عدد', qty: '1', unitPrice: '' }]);
  const [notes, setNotes] = useState('');
  const [customerError, setCustomerError] = useState('');
  const [itemsError, setItemsError] = useState('');
  const [saveError, setSaveError] = useState('');
  const quotes = useMemo(() => store.quotes.filter((quote) => focusedQuoteId ? quote.id === focusedQuoteId : (statusFilter === 'all' || effectiveQuoteStatus(quote, now) === statusFilter) && `${quote.number} ${quote.customerName} ${quote.items.map((item) => item.description).join(' ')}`.toLowerCase().includes(query.toLowerCase())), [store.quotes, query, statusFilter, focusedQuoteId, now]);

  useEffect(() => {
    if (!initialProjectId || focusedQuoteId) return;
    const project = store.projects.find((item) => item.id === initialProjectId);
    if (!project) return;
    setCreating(true);
    setProjectId(project.id);
    setCustomerId(store.customers.some((customer) => customer.id === project.customerId) ? project.customerId : '');
  }, [initialProjectId, focusedQuoteId, store.projects, store.customers]);

  const startNewQuote = () => {
    setEditingQuote(null); setReserveStock(false); setValidUntil(''); setItems([{ id: 'quote-line-1', description: '', unit: 'عدد', qty: '1', unitPrice: '' }]); setNotes('');
    const project = initialProjectId ? store.projects.find((item) => item.id === initialProjectId) : undefined;
    setCreating(true);
    setProjectId(project?.id || '');
    setCustomerId(project && store.customers.some((customer) => customer.id === project.customerId) ? project.customerId : '');
  };

  const editQuote = (quote: Quote) => {
    setEditingQuote(quote); setCreating(true); setCustomerId(quote.customerId); setProjectId(quote.projectId || ''); setValidUntil(quote.validUntil || ''); setReserveStock(Boolean(quote.reserveStock)); setNotes(quote.notes); setSaveError(''); setCustomerError(''); setItemsError('');
    setItems(quote.items.map((item) => ({ ...item, qty: String(item.qty), unitPrice: String(item.unitPrice) })));
  };
  const save = async (status: Quote['status']) => {
    setCustomerError(''); setItemsError(''); setSaveError('');
    const customer = store.customers.find((item) => item.id === customerId);
    if (!customer) { setCustomerError('مشتری را انتخاب کنید.'); return; }
    if (!items.length || items.some((item) => !item.description.trim() || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0 || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0)) {
      setItemsError('شرح، تعداد مثبت و مبلغ معتبر را برای همه ردیف‌ها وارد کنید.');
      return;
    }
    if (reserveStock && !validUntil) { setSaveError('برای رزرو کالا پایان اعتبار را تعیین کنید.'); return; }
    const now = new Date().toISOString();
    const quote: Quote = {
      ...(editingQuote || {}), id: editingQuote?.id || uid('quote'), number: editingQuote?.number || store.reserveDocumentNumber('quote'), status, reserveStock,
      customerId: customer.id, customerName: customer.name, customerPhone: customer.phone, customerAddress: customer.address,
      businessProfileId: editingQuote?.businessProfileId || store.settings.defaultBusinessProfileId, date: editingQuote?.date || todayIso(),
      validUntil: validUntil || undefined,
      items: items.map((item) => ({ ...editingQuote?.items.find((row) => row.id === item.id), id: item.id || uid('quote_item'), productId: item.productId || undefined, description: item.description.trim(), unit: item.unit, qty: Number(item.qty), unitPrice: Number(item.unitPrice), discount: editingQuote?.items.find((row) => row.id === item.id)?.discount || 0 })),
      discount: editingQuote?.discount || 0, tax: editingQuote?.tax || 0, shipping: editingQuote?.shipping || 0, notes: notes.trim(), projectId: projectId || undefined,
      createdAt: editingQuote?.createdAt || now, updatedAt: now,
    };
    const saved = await submission.run(() => store.upsertQuote(quote));
    const result = saved;
    if (!result.ok) { setSaveError(result.message || 'ذخیره پیش‌فاکتور انجام نشد.'); return; }
    setEditingQuote(null); setReserveStock(false); setCreating(false); setCustomerId(''); setItems([{ id: 'quote-line-1', description: '', unit: 'عدد', qty: '1', unitPrice: '' }]); setNotes(''); setValidUntil(''); setProjectId('');
    notify('پیش‌فاکتور ذخیره شد.', 'success');
  };

  const mark = async (quote: Quote, status: Quote['status']) => {
    if (status === 'cancelled' && !await confirmDialog('پیش‌فاکتور لغو و رزروهای فعال آن آزاد شوند؟', { title: 'لغو پیش‌فاکتور / رزرو', confirmLabel: 'لغو و آزادسازی' })) return;
    const result = await submission.run(() => store.setQuoteStatus(quote.id, status));
    if (!result.ok) notify(result.message || 'تغییر وضعیت انجام نشد.', 'error');
  };

  const convert = async (quote: Quote) => {
    const saved = await submission.run(() => store.convertQuoteToInvoice(quote.id));
    if (!saved.ok || !saved.result) return notify(saved.message || 'تبدیل ذخیره نشد.', 'error');
    const result = saved.result;
    if (!result.ok || !result.invoice) return notify(result.message || 'تبدیل انجام نشد.', 'error');
    notify('پیش‌نویس فاکتور فروش ساخته شد.', 'success');
    navigation.viewInvoice(result.invoice.id, 'sale');
  };

  const rows = quotes.map((quote) => ({
    quote, status: effectiveQuoteStatus(quote, now), amount: invoiceTotal(quote),
    invoice: store.invoices.find((item) => item.id === quote.linkedInvoiceId),
    project: store.projects.find((item) => item.id === quote.projectId),
  }));
  const columns: RecordColumn<typeof rows[number]>[] = [
    { id: 'number', title: 'شماره', sortValue: ({ quote }) => quote.number, cell: ({ quote }) => (
      <RecordAction href={focusedQuoteId ? undefined : buildViewHref('quotes', { quoteId: quote.id })}><bdi>{quote.number}</bdi></RecordAction>
    ) },
    { id: 'party', title: 'طرف‌حساب / پروژه', sortValue: ({ quote }) => quote.customerName, cell: ({ quote, project }) => <>
      <RecordAction href={buildViewHref('ledger', { customerId: quote.customerId })}>{quote.customerName}</RecordAction>
      {project && <div className="mt-1 text-xs"><RecordAction href={buildViewHref('projects', { projectId: project.id })}>{project.title}</RecordAction></div>}
    </> },
    { id: 'items', title: 'شرح', cell: ({ quote }) => <p className="min-w-32 max-w-64 text-xs leading-5 text-slate-600">{quote.items.map((item) => item.description).join('، ')}</p> },
    { id: 'status', title: 'وضعیت', sortValue: ({ status }) => quoteStatusLabels[status], cell: ({ quote, status }) => {
      const reserved = quote.reserveStock ? quoteReservationItems(store, quote, now) : [];
      const stock = reserved.filter((item) => store.products.some((product) => product.id === item.productId && product.kind === 'product'));
      return <><QuoteStatus status={status} />
        {quote.reserveStock && <p className="mt-1 max-w-44 text-xs text-slate-600">{stock.length
          ? 'رزرو فعال · ' + stock.map((item) => item.description + ': ' + money(item.qty)).join('، ')
          : quoteExpired(quote, now) ? 'رزرو با پایان اعتبار آزاد شده' : 'رزرو غیرفعال / مصرف‌شده'}</p>}
      </>;
    } },
    { id: 'due', title: 'اعتبار تا', className: 'whitespace-nowrap',
      sortValue: ({ quote }) => quote.validUntil ? normalizeDateKey(quote.validUntil) : null,
      cell: ({ quote }) => formatPersianDate(quote.validUntil || '') },
    { id: 'amount', title: 'مبلغ', className: 'whitespace-nowrap font-bold', sortValue: ({ amount }) => amount, cell: ({ amount }) => <bdi>{money(amount, 4)} {store.settings.currency}</bdi> },
  ];

  return <div className="flex flex-col gap-5" dir="rtl">
    <AppNavbarContent title={focusedQuoteId && rows[0] ? 'پیش‌فاکتور ' + rows[0].quote.number : 'پیش‌فاکتورها'}
      subtitle="ثبت، پیگیری اعتبار و تبدیل به فاکتور فروش"
      leading={focusedQuoteId ? <Button asChild size="icon" variant="ghost"><Link href="/quotes" aria-label="بازگشت به فهرست پیش‌فاکتورها"><ArrowRight /></Link></Button> : undefined}
      actions={<>
        <Button onClick={startNewQuote} disabled={submission.busy || creating}><FilePlus2 data-icon="inline-start" /> پیش‌فاکتور جدید</Button>
        <Button variant="outline" disabled={submission.busy} onClick={async () => {
          const result = await submission.run(() => store.expireQuotes());
          if (!result.ok) notify(result.message || 'به‌روزرسانی انجام نشد.', 'error');
          else notify('وضعیت پایان اعتبار به‌روزرسانی شد.', 'success');
        }}>ثبت انقضاها</Button>
      </>}
    />

    {creating && <Card><CardHeader><CardTitle>{editingQuote ? 'ویرایش / تمدید پیش‌فاکتور' : 'ثبت پیش‌فاکتور'}</CardTitle><Button variant="ghost" size="sm" onClick={() => setCreating(false)}>بستن</Button></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {saveError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 lg:col-span-3">{saveError}</p>}
      <FieldGroup className="sm:col-span-2 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-3">
        <Field label="مشتری" error={customerError}><PartyPicker value={customerId} onChange={setCustomerId} /></Field>
        <Field label="پروژه (اختیاری)"><Select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">بدون پروژه</option>{store.projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</Select></Field>
        <Field label={reserveStock ? 'اعتبار تا (الزامی برای رزرو)' : 'اعتبار تا'}><JalaliDatePicker clearable={!reserveStock} required={reserveStock} value={validUntil} onChange={setValidUntil} placeholder="بدون تاریخ پایان" /></Field>
      </FieldGroup>
      <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-3"><input type="checkbox" checked={reserveStock} onChange={(event) => setReserveStock(event.target.checked)} /> رزرو کالاهای این پیش‌فاکتور تا پایان اعتبار؛ رزرو هنگام صدور فعال می‌شود و خدمات را شامل نمی‌شود.</label>
      <div className="space-y-2 sm:col-span-2 lg:col-span-3"><div className="flex items-center justify-between"><span className="text-xs font-black text-slate-600">ردیف‌های خدمت / کالا</span><Button type="button" size="sm" variant="outline" onClick={() => setItems((rows) => [...rows, { id: uid('quote_line'), description: '', unit: 'عدد', qty: '1', unitPrice: '' }])}><FilePlus2 className="h-3.5 w-3.5" /> افزودن ردیف</Button></div>{items.map((item, index) => <div key={item.id} className="grid gap-2 rounded-xl border border-slate-100 p-2 sm:grid-cols-[1fr_1.5fr_.5fr_.7fr_auto]"><DocumentProductPicker quoteId={editingQuote?.id} products={store.products} value={item.productId || ''} onChange={(productId) => { const product = store.products.find(candidate => candidate.id === productId); const patch = productLinePatch(product); setItems(rows => patchDocumentLine(rows, item.id, { ...patch, qty: item.qty, unitPrice: product ? String(patch.unitPrice) : item.unitPrice })); }} /><Input aria-label={`شرح ردیف ${index + 1}`} aria-invalid={!!itemsError && !item.description.trim()} value={item.description} onChange={(event) => { setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, description: event.target.value } : row)); setItemsError(''); }} placeholder="شرح ردیف" /><NumberEdit label={`تعداد ردیف ${index + 1}`} value={Number(item.qty)} invoiceStyle={false} onChange={(value) => { setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, qty: String(value) } : row)); setItemsError(''); }} /><NumberEdit label={`مبلغ واحد ردیف ${index + 1}`} value={Number(item.unitPrice)} invoiceStyle={false} formatted onChange={(value) => { setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, unitPrice: String(value) } : row)); setItemsError(''); }} /><Button type="button" size="icon" variant="ghost" disabled={items.length === 1} onClick={() => setItems((rows) => rows.filter((row) => row.id !== item.id))} aria-label="حذف ردیف"><X className="h-4 w-4 text-rose-500" /></Button></div>)}{itemsError && <p role="alert" className="text-xs text-rose-600">{itemsError}</p>}</div>
      <label className="space-y-1 text-xs font-bold text-slate-600 sm:col-span-2 lg:col-span-3">یادداشت<Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="توضیحات اختیاری" /></label>
      <div className="flex items-center justify-between gap-3 sm:col-span-2 lg:col-span-3"><span className="text-sm text-slate-500">مبلغ برآوردی: <b className="text-slate-900">{money(items.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.unitPrice || 0), 0))} {store.settings.currency}</b></span><div className="flex gap-2"><Button variant="outline" disabled={submission.busy} onClick={() => void save('draft')}>ذخیره پیش‌نویس</Button><Button disabled={submission.busy} onClick={() => void save(editingQuote?.status === 'accepted' ? 'accepted' : 'issued')}><Send className="h-4 w-4" /> {editingQuote ? 'ذخیره و فعال‌سازی' : 'ثبت و ارسال'}</Button></div></div>
    </CardContent></Card>}

    <Card>
      {!focusedQuoteId && <TableToolbar>
        <FilterSearch placeholder="جست‌وجو در شماره، مشتری یا شرح" value={query} onChange={setQuery} />
        <FilterSelect aria-label="فیلتر وضعیت پیش‌فاکتور" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}>
          <option value="all">همهٔ وضعیت‌ها</option>
          {Object.entries(quoteStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </FilterSelect>
      </TableToolbar>}
      <RecordTable tableId="quotes" rows={rows} columns={columns} rowId={({ quote }) => quote.id} minWidth={790}
        resetKey={JSON.stringify([query, statusFilter, focusedQuoteId])}
        emptyText={focusedQuoteId ? 'پیش‌فاکتور موردنظر پیدا نشد.' : 'پیش‌فاکتوری مطابق فیلتر پیدا نشد.'}
        actions={({ quote, status, invoice }) => <>
          {!invoice && !quote.linkedInvoiceId && <Button size="sm" variant="outline" disabled={submission.busy} onClick={() => editQuote(quote)}>ویرایش / تمدید</Button>}
          {status === 'issued' && <>
            <Button size="sm" variant="outline" disabled={submission.busy} onClick={() => void mark(quote, 'accepted')}><Check data-icon="inline-start" /> پذیرفته شد</Button>
            <Button size="sm" variant="ghost" disabled={submission.busy} onClick={() => void mark(quote, 'rejected')}>رد شد</Button>
          </>}
          {status === 'accepted' && <Button size="sm" disabled={submission.busy} onClick={() => void convert(quote)}>تبدیل به فاکتور</Button>}
          {(status === 'issued' || status === 'accepted' || (quote.status === 'converted' && invoice?.status === 'draft')) &&
            <Button size="sm" variant="danger" disabled={submission.busy} onClick={() => void mark(quote, 'cancelled')}>لغو / آزادسازی رزرو</Button>}
          {invoice && <Button size="sm" variant="outline" onClick={() => navigation.viewInvoice(invoice.id, 'sale')}>مشاهدهٔ فاکتور</Button>}
        </>} />
    </Card>
  </div>;
}
