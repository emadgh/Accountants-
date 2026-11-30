'use client';

import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useRouter } from 'next/navigation';
import { AppNavbarContent } from '@/components/app-navbar';
import { invoiceViewHref, installmentHref, withInvoiceReturn } from '@/components/app-routes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RecordAction } from '@/components/ui/record-row';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { useUrlValue } from '@/hooks/use-url-value';
import { paymentCapacity } from '@/lib/domain/payment-capacity';
import { getReceivableDueItems } from '@/lib/receivables';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { money, normalizeDateKey } from '@/lib/utils';

const filters = [
  { id: 'all', label: 'همه مطالبات' },
  { id: 'overdue', label: 'سررسید گذشته' },
  { id: 'upcoming', label: 'تا ۷ روز آینده' },
  { id: 'undated', label: 'بدون سررسید' },
] as const;
type Filter = typeof filters[number]['id'];

export function ReceivablesView() {
  const router = useRouter();
  const [filter, setFilter] = useUrlValue<Filter>('filter', 'all', (value) => filters.find(({ id }) => id === value)?.id ?? 'all');
  const { invoices, payments, checks, returns, adjustments, currency } = useAccountingStore(useShallow((state) => ({
    invoices: state.invoices, payments: state.payments, checks: state.checks, returns: state.returns, adjustments: state.adjustments, currency: state.settings.currency,
  })));
  const today = todayIso();
  const through = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const allRows = useMemo(() => {
    const dated = getReceivableDueItems(invoices, payments, checks, returns, adjustments);
    const undated = invoices
      .filter((invoice) => invoice.kind === 'sale' && ['final', 'partial'].includes(invoice.status) && !invoice.dueDate && !invoice.installments?.length)
      .map((invoice) => ({
        id: invoice.id, invoiceId: invoice.id, invoiceNumber: invoice.number, customerName: invoice.customerName,
        dueDate: '', amount: paymentCapacity(invoice, { payments, checks, returns, adjustments }).outstanding,
        installmentId: undefined, installmentNumber: undefined, downPayment: false,
      }))
      .filter((row) => row.amount > 0.01);
    return [...dated, ...undated].map((row) => ({ ...row, dueKey: normalizeDateKey(row.dueDate) }));
  }, [invoices, payments, checks, returns, adjustments]);
  const rows = allRows.filter(({ dueKey }) =>
    filter === 'all' || (filter === 'undated' ? !dueKey : !!dueKey && (filter === 'overdue' ? dueKey < today : dueKey >= today && dueKey <= through))
  );
  type Row = typeof rows[number];
  const sourceHref = '/receivables' + (filter === 'all' ? '' : '?filter=' + filter);
  const invoiceHref = (row: Row) => withInvoiceReturn(invoiceViewHref(row.invoiceId, 'sale'), sourceHref);
  const rowHref = (row: Row) => row.installmentId
    ? installmentHref(row.invoiceId, row.installmentId) + '&from=receivables&filter=' + filter
    : invoiceHref(row);
  const columns: RecordColumn<Row>[] = [
    { id: 'invoice', title: 'فاکتور', sortValue: (row) => row.invoiceNumber, cell: (row) => <RecordAction href={invoiceHref(row)}>{row.invoiceNumber}</RecordAction> },
    { id: 'customer', title: 'طرف حساب', sortValue: (row) => row.customerName, cell: (row) => row.customerName || '—' },
    { id: 'due', title: 'سررسید', sortValue: (row) => row.dueKey || null, cell: (row) => row.dueDate ? <RecordAction href={rowHref(row)}>{formatPersianDate(row.dueDate)}</RecordAction> : 'بدون سررسید' },
    { id: 'kind', title: 'نوع', cell: (row) => row.downPayment ? 'پیش‌پرداخت' : row.installmentNumber ? `قسط ${row.installmentNumber}` : 'ماندهٔ فاکتور' },
    { id: 'amount', title: 'ماندهٔ دریافت', sortValue: (row) => row.amount, cell: (row) => money(row.amount) + ' ' + currency },
  ];

  return <div className="grid gap-4">
    <AppNavbarContent title="مطالبات فروش" subtitle="ماندهٔ دریافت فاکتورها و اقساط به تفکیک سررسید" />
    <div className="flex flex-wrap gap-2" aria-label="فیلتر سررسید">
      {filters.map(({ id, label }) => <Button key={id} variant={filter === id ? 'default' : 'outline'} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</Button>)}
    </div>
    <Card><RecordTable key={filter} rows={rows} columns={columns} rowId={(row) => row.id} onOpenRow={(row) => router.push(rowHref(row))} emptyText="مطالبه‌ای با این فیلتر وجود ندارد." /></Card>
  </div>;
}
