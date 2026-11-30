'use client';
import { InvoicePaymentDialog } from '@/components/invoice-payment-dialog';
import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EMPTY_LIST_FILTERS, FilterBar, type ListFilters } from '@/components/ui/filter-bar';
import { RecordTable, type RecordColumn, type RecordSort } from '@/components/ui/record-table';
import { RecordAction } from '@/components/ui/record-row';
import tint from '@/components/ui/tinted-table.module.css';
import { replaceUrlQuery } from '@/hooks/use-url-value';
import { buildViewHref, invoiceViewHref, withInvoiceReturn } from '@/components/app-routes';
import { documentList } from '@/lib/domain/document-list';
import { confirmDialog, notify } from '@/lib/feedback';
import { persistOperation } from '@/lib/operation-result';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, InvoiceKind } from '@/lib/types';
import { cn, money, normalizeDateKey } from '@/lib/utils';
import { CircleDollarSign, Edit3, Eye, Plus, Trash2 } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { InvoiceStatus, PageHead, ReturnProgressBadge } from './shared';

const defaultSort: RecordSort = { column: 'date', descending: true };
const statuses = [
  { value: 'draft', label: 'پیش‌نویس' },
  { value: 'final', label: 'قطعی' },
  { value: 'partial', label: 'بخشی تسویه' },
  { value: 'settled', label: 'تسویه‌شده' },
  { value: 'void', label: 'باطل' },
];
const saleTones = {
  draft: tint.violet,
  final: tint.blue,
  partial: tint.amber,
  settled: tint.green,
  void: tint.rose,
} satisfies Record<Invoice['status'], string>;

export function InvoiceListView({ kind, onView, onEdit, onNew }: { kind: InvoiceKind; onView: (id: string) => void; onEdit: (id: string) => void; onNew: () => void }) {
  const data = useAccountingStore(useShallow((state) => ({ invoices: state.invoices, customers: state.customers, projects: state.projects, returns: state.returns, payments: state.payments, checks: state.checks, adjustments: state.adjustments, settings: state.settings })));
  const deleteInvoice = useAccountingStore((state) => state.deleteInvoice);
  const reserveDocumentNumber = useAccountingStore((state) => state.reserveDocumentNumber);
  const search = useSearchParams(); const pathname = usePathname();
  const filters = Object.fromEntries(Object.entries(EMPTY_LIST_FILTERS).map(([key, fallback]) => [key, search.get(key) || fallback])) as unknown as ListFilters;
  const setFilters = (value: Partial<ListFilters>) => replaceUrlQuery((params) => {
    params.delete('page');
    for (const [key, entry] of Object.entries(value) as Array<[keyof ListFilters, string]>) {
      if (entry === EMPTY_LIST_FILTERS[key]) params.delete(key);
      else params.set(key, entry);
    }
  });
  const [paymentAction, setPaymentAction] = useState<{ invoiceId: string; documentNumber: string } | null>(null);
  const rows = useMemo(() => documentList(data, kind, filters, todayIso()), [data, kind, search.toString()]);
  const salesTable = kind === 'sale';
  const amountClass = salesTable ? tint.amount : undefined;
  type Row = typeof rows[number];
  const columns: RecordColumn<Row>[] = [
    { id: 'number', title: 'شماره', sortValue: (row) => row.invoice.number, cell: (row) => <span className={salesTable ? tint.marker : undefined}><RecordAction href={withInvoiceReturn(invoiceViewHref(row.invoice.id, row.invoice.kind), pathname + (search.size ? '?' + search : ''))}>{row.invoice.number}</RecordAction></span> },
    { id: 'date', title: 'تاریخ', sortValue: (row) => normalizeDateKey(row.invoice.date) || null, cell: (row) => formatPersianDate(row.invoice.date) },
    { id: 'due', title: 'سررسید', sortValue: (row) => normalizeDateKey(row.invoice.dueDate || '') || null, cell: (row) => <span className={row.overdue ? 'font-bold text-rose-600' : ''}>{row.invoice.dueDate ? formatPersianDate(row.invoice.dueDate) : '—'}{row.overdue && <span className="block text-xs">سررسید گذشته</span>}</span> },
    { id: 'customer', title: 'طرف حساب', sortValue: (row) => row.invoice.customerName?.trim() || null, cell: (row) => <RecordAction href={row.invoice.customerId ? buildViewHref('ledger', { customerId: row.invoice.customerId }) : undefined}>{row.invoice.customerName || '—'}</RecordAction> },
    { id: 'status', title: 'وضعیت', sortValue: (row) => statuses.findIndex(({ value }) => value === row.invoice.status), cell: (row) => <div className="flex flex-wrap gap-1"><InvoiceStatus status={row.invoice.status} /><ReturnProgressBadge returned={row.returned} total={row.total} /></div> },
    { id: 'total', title: 'مبلغ کل', sortValue: (row) => row.total, cell: (row) => <div><b className={amountClass}>{money(row.total)}</b> {data.settings.currency}{row.returned > 0 && <div className="text-xs text-rose-600">مرجوعی: {money(row.returned)} · خالص: {money(row.netTotal)}</div>}</div> },
    { id: 'paid', title: 'پرداخت', sortValue: (row) => row.paid, cell: (row) => <div className="flex items-center gap-2">{row.posted && <InvoicePaymentHistoryButton invoiceId={row.invoice.id} />}<span className={amountClass}>{money(row.paid)}</span></div> },
    { id: 'remaining', title: 'مانده', sortValue: (row) => row.outstanding, cell: (row) => <div className={row.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'}><span className={amountClass}>{money(row.outstanding)}</span>{row.reserved > 0 && <span className="block text-xs text-amber-800">رزرو چک: {money(row.reserved)}</span>}</div> },
  ];
  const sortableColumns = columns.filter((column) => column.sortValue);
  const sortColumn = search.get('sort');
  const sortDirection = search.get('direction');
  const sort = sortableColumns.some(({ id }) => id === sortColumn) && sortColumn && (sortDirection === 'asc' || sortDirection === 'desc')
    ? { column: sortColumn, descending: sortDirection === 'desc' }
    : defaultSort;
  const setSort = ({ column, descending }: RecordSort) => replaceUrlQuery((params) => {
    params.delete('page');
    params.set('sort', column);
    params.set('direction', descending ? 'desc' : 'asc');
  });
  const page = Number(search.get('page') || '1');
  const pageIndex = Number.isSafeInteger(page) && page > 0 ? page - 1 : 0;
  const setPageIndex = (index: number) => replaceUrlQuery((params) => {
    if (index === 0) params.delete('page');
    else params.set('page', String(index + 1));
  });
  const dateSort = sort.column === 'date' || sort.column === 'due';
  const directionLabels = dateSort ? ['قدیمی‌ترین اول', 'جدیدترین اول']
    : sort.column === 'customer' ? ['الف تا ی', 'ی تا الف']
    : sort.column === 'status' ? ['پیش‌نویس تا باطل', 'باطل تا پیش‌نویس']
    : ['کمترین اول', 'بیشترین اول'];
  return <div className="flex flex-col gap-5"><PageHead title={kind === 'sale' ? 'فاکتورهای فروش' : 'فاکتورهای خرید'} subtitle="اسناد، سررسیدها و تسویه" action={<Button onClick={onNew}><Plus />فاکتور جدید</Button>} />
    <Card><CardHeader><FilterBar value={filters} onChange={setFilters} customers={data.customers} projects={data.projects} statuses={statuses}>
      <select aria-label="مانده" className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={filters.balance} onChange={(event) => setFilters({ balance: event.target.value })}><option value="all">همه مانده‌ها</option><option value="open">مانده‌دار</option><option value="settled">تسویه‌شده</option><option value="overdue">سررسید گذشته</option></select>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          مرتب‌سازی بر اساس
          <select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={sort.column} onChange={(event) => setSort({ column: event.target.value, descending: event.target.value === 'date' })}>
            {sortableColumns.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
        <select aria-label="جهت مرتب‌سازی" className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={sort.descending ? 'desc' : 'asc'} onChange={(event) => setSort({ ...sort, descending: event.target.value === 'desc' })}>
          <option value="asc">{directionLabels[0]}</option>
          <option value="desc">{directionLabels[1]}</option>
        </select>
      </div>
    </FilterBar></CardHeader>
    <RecordTable rows={rows} columns={columns} sort={sort} onSortChange={setSort} pageIndex={pageIndex} onPageChange={setPageIndex} rowId={(row) => row.invoice.id}
      rowClassName={salesTable ? (row) => cn(tint.row, row.overdue ? tint.orange : saleTones[row.invoice.status]) : undefined}
      onOpenRow={(row) => onView(row.invoice.id)} actions={(row) => <div className="flex flex-wrap items-center gap-1">
      <Button variant="ghost" size="icon" onClick={() => onView(row.invoice.id)} aria-label="نمایش فاکتور"><Eye /></Button>
      {!['settled', 'void'].includes(row.invoice.status) && <Button variant="ghost" size="icon" onClick={() => onEdit(row.invoice.id)} aria-label="ویرایش فاکتور"><Edit3 /></Button>}
      {row.posted && row.available > 0 && <Button variant="outline" size="sm" onClick={() => setPaymentAction({ invoiceId: row.invoice.id, documentNumber: reserveDocumentNumber(kind === 'sale' ? 'receipt' : 'payment') })}><CircleDollarSign />{kind === 'sale' ? 'دریافت' : 'پرداخت'}</Button>}
      {row.invoice.status === 'draft' && <Button variant="ghost" size="icon" aria-label="حذف پیش‌نویس" onClick={async () => { if (!await confirmDialog('پیش‌نویس حذف شود؟', { title: 'حذف پیش‌نویس', danger: true })) return; const result = await persistOperation(() => deleteInvoice(row.invoice.id)); if (!result.ok) notify(result.message || 'حذف انجام نشد.', 'error'); }}><Trash2 /></Button>}
    </div>} /></Card><InvoicePaymentDialog invoiceId={paymentAction?.invoiceId} documentNumber={paymentAction?.documentNumber} open={!!paymentAction} onOpenChange={(open) => { if (!open) setPaymentAction(null); }} /></div>;
}
