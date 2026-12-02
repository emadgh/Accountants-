'use client';
import { RecordAction, RecordRow } from '@/components/ui/record-row';
import { useRouter } from 'next/navigation';
import { buildViewHref, invoiceViewHref, installmentHref, withInvoiceReturn } from '@/components/app-routes';
import { paymentCapacity } from '@/lib/domain/payment-capacity';
import { useShallow } from 'zustand/react/shallow';

import { DataTable, EmptyRow } from '@/components/ui/data-table';
import { useMemo } from 'react';

import { useAccountingNavigation } from '@/components/accounting-app';
import { SalesPurchaseTrendChart } from '@/components/analytics/charts';
import { MonthlyCashOverview } from '@/components/analytics/monthly-cash-overview';
import { AppNavbarContent } from '@/components/app-navbar';
import { FadeContent } from '@/components/reactbits/fade-content';
import { Badge } from '@/components/ui/badge';
import { MetricCard, type MetricTone } from '@/components/ui/metric-card';
import { Panel } from '@/components/ui/panel';
import { buildTimeSeries, lastJalaliMonthsRange } from '@/lib/chart-data';
import { getReceivableDueBuckets } from '@/lib/receivables';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import { cn, invoiceTotal, money, normalizeDateKey } from '@/lib/utils';
import Link from 'next/link';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Boxes, CircleDollarSign, Clock3, FileText, Users } from 'lucide-react';

export function DashboardView() {
  const { invoices, returns, payments, adjustments, customers, products, checks, settings, projects } = useAccountingStore(useShallow((state) => ({ invoices: state.invoices, returns: state.returns, payments: state.payments, adjustments: state.adjustments, customers: state.customers, products: state.products, checks: state.checks, settings: state.settings, projects: state.projects })));
  const navigation = useAccountingNavigation();
  const router = useRouter();
  const saleInvoices = useMemo(() => invoices.filter((i) => i.kind === 'sale' && i.status !== 'draft' && i.status !== 'void'), [invoices]);
  const purchaseInvoices = useMemo(() => invoices.filter((i) => i.kind === 'purchase' && i.status !== 'draft' && i.status !== 'void'), [invoices]);
  const finalizedReturns = useMemo(() => returns.filter((document) => document.status === 'final'), [returns]);
  const today = todayIso();
  const { fromDate, toDate } = lastJalaliMonthsRange(today, 12);
  const withinRange = (date: string) => normalizeDateKey(date) >= fromDate && normalizeDateKey(date) <= toDate;
  const periodSales = saleInvoices.filter((invoice) => withinRange(invoice.date));
  const periodPurchases = purchaseInvoices.filter((invoice) => withinRange(invoice.date));
  const periodReturns = finalizedReturns.filter((document) => withinRange(document.date));
  const saleReturns = periodReturns.filter((document) => document.kind === 'sale-return').reduce((sum, document) => sum + document.totalAmount, 0);
  const purchaseReturns = periodReturns.filter((document) => document.kind === 'purchase-return').reduce((sum, document) => sum + document.totalAmount, 0);
  const totalSales = periodSales.reduce((s, i) => s + invoiceTotal(i), 0) - saleReturns;
  const totalPurchases = periodPurchases.reduce((s, i) => s + invoiceTotal(i), 0) - purchaseReturns;
  const receivable = saleInvoices.reduce((sum, invoice) => sum + paymentCapacity(invoice, { payments, checks, returns, adjustments }).outstanding, 0);
  const inventoryValue = products.filter((p) => p.kind === 'product' && !p.archived).reduce((s, p) => s + p.stock * Number(p.averageCost ?? p.buyPrice ?? 0), 0);
  const pendingChecks = checks.filter((c) => c.status === 'pending');
  const lowStock = products.filter((p) => p.kind === 'product' && !p.archived && p.stock <= p.minStock);
  const throughDate = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const { overdue, upcoming, scheduled, undated } = getReceivableDueBuckets(invoices, payments, checks, returns, today, throughDate, adjustments);
  const dueGroups = [
    { items: overdue, label: 'سررسید گذشته', row: 'border-rose-100 bg-rose-50/70', tone: 'text-rose-700' },
    { items: upcoming, label: 'نزدیک سررسید', row: 'border-amber-100 bg-amber-50/70', tone: 'text-amber-700' },
    { items: undated, label: 'بدون سررسید', row: 'border-slate-200 bg-slate-50', tone: 'text-slate-600' },
    { items: scheduled, label: 'سررسید دیرتر', row: 'border-slate-200 bg-slate-50', tone: 'text-slate-600' },
  ];
  const receivableCount = overdue.length + upcoming.length + undated.length + scheduled.length;
  const approvalProjects = projects.filter((project) => project.status === 'awaiting-approval');
  const followUpCount = receivableCount + approvalProjects.length;
  const salesPurchaseTrend = useMemo(() => {
    const events = [
      ...saleInvoices.map((invoice) => ({ date: invoice.date, series: 'sales' as const, amount: invoiceTotal(invoice) })),
      ...purchaseInvoices.map((invoice) => ({ date: invoice.date, series: 'purchases' as const, amount: invoiceTotal(invoice) })),
      ...finalizedReturns.map((document) => ({
        date: document.date,
        series: document.kind === 'sale-return' ? 'sales' as const : 'purchases' as const,
        amount: -Number(document.totalAmount || 0),
      })),
    ];
    return buildTimeSeries(fromDate, toDate, events, ['sales', 'purchases'], (event) => ({ [event.series]: event.amount }));
  }, [saleInvoices, purchaseInvoices, finalizedReturns, fromDate, toDate]);

  const cards: Array<{
    label: string;
    value: number;
    icon: typeof ArrowUpRight;
    hint: string;
    tone: MetricTone;
    href: string;
  }> = [
    { label: 'فروش خالص', value: totalSales, icon: ArrowUpRight, hint: '۱۲ ماه شمسی تا امروز', tone: 'success', href: buildViewHref('reports', { tab: 'sales', kind: 'sale', from: fromDate, to: toDate }) },
    { label: 'مانده دریافتنی', value: receivable, icon: CircleDollarSign, hint: 'ماندهٔ فاکتورهای باز', tone: 'info', href: buildViewHref('receivables') },
    { label: 'خرید خالص', value: totalPurchases, icon: ArrowDownLeft, hint: '۱۲ ماه شمسی تا امروز', tone: 'purple', href: buildViewHref('reports', { tab: 'sales', kind: 'purchase', from: fromDate, to: toDate }) },
    { label: 'ارزش موجودی', value: inventoryValue, icon: Boxes, hint: 'موجودی فعلی کالاهای فعال', tone: 'warning', href: buildViewHref('inventory') },
  ];

  return <div className="space-y-5">
    <AppNavbarContent title="داشبورد" subtitle="نمای کلی فروش، خرید، انبار و سررسیدها" actions={<Badge className="bg-sky-50 text-sky-700">واحد پول: {settings.currency}</Badge>} />
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card, index) => (
        <FadeContent key={card.label} delay={index * 70}>
          <Link href={card.href} className="block h-full rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600">
          <MetricCard
            className="h-full"
            title={card.label}
            value={card.value}
            unit={settings.currency}
            icon={card.icon}
            meta={card.hint}
            tone={card.tone}
          />
          </Link>
        </FadeContent>
      ))}
    </div>

    <MonthlyCashOverview />
    <div className="grid gap-5 xl:grid-cols-[1.35fr_.65fr]">
      <div className="space-y-5">
        <SalesPurchaseTrendChart
          data={salesPurchaseTrend.map((point) => ({ ...point, sales: Number(point.sales || 0), purchases: Number(point.purchases || 0) }))}
          currency={settings.currency}
          description="۱۲ ماه اخیر شمسی · مرجوعی‌های قطعی از مبلغ خالص کسر شده‌اند"
        />
        <Panel padding="none" spotlight interactive>
        <div className="border-b border-slate-100 px-5 py-4"><div className="flex items-center gap-2 font-black"><FileText className="h-5 w-5 text-sky-600" /> آخرین فاکتورها</div></div>
        <DataTable minWidth={620}><thead><tr><th>شماره</th><th>طرف حساب</th><th>نوع</th><th>وضعیت</th><th>مبلغ کل</th></tr></thead><tbody>
          {invoices.slice(0, 7).map((invoice) => <RecordRow
            key={invoice.id}
            href={invoiceViewHref(invoice.id, invoice.kind)}
          >
            <td className="font-bold">
              <RecordAction href={invoiceViewHref(invoice.id, invoice.kind)}>
                {invoice.number}
              </RecordAction>
            </td>
            <td>{invoice.customerName}</td>
            <td>{invoice.kind === 'sale' ? 'فروش' : 'خرید'}</td>
            <td><Status status={invoice.status} /></td>
            <td className="font-bold">{money(invoiceTotal(invoice))}</td>
          </RecordRow>)}
          {!invoices.length && <EmptyRow cols={5} text="فاکتوری ثبت نشده است." />}
        </tbody></DataTable>
        </Panel>
      </div>

      <div className="space-y-5">
        <Panel padding="none" spotlight interactive><div className="p-5"><div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2 font-black"><Clock3 className="h-5 w-5 text-amber-600" /> چک‌های در انتظار</div><Badge>{pendingChecks.length}</Badge></div>
          <div className="space-y-3">{pendingChecks.slice(0, 4).map((check) => <button type="button" key={check.id} onClick={() => navigation.openCheck(check.id)} className="w-full rounded-xl border border-slate-100 bg-slate-50 p-3 text-right hover:bg-sky-50"><div className="flex items-center justify-between gap-2"><span className="font-bold">{check.owner || 'بدون نام'}</span><span className="text-sm font-black text-slate-900">{money(check.amount)}</span></div><div className="mt-1 flex justify-between text-xs text-slate-500"><span>{check.bank} · {check.number}</span><span>سررسید {formatPersianDate(check.dueDate)}</span></div></button>)}{!pendingChecks.length && <div className="py-8 text-center text-sm text-slate-400">چک در انتظار ندارید.</div>}</div>
        </div></Panel>
        <Panel padding="none" spotlight interactive><div className="p-5"><div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2 font-black"><AlertTriangle className="h-5 w-5 text-rose-600" /> هشدار موجودی</div><Badge className={lowStock.length ? 'bg-rose-50 text-rose-700' : ''}>{lowStock.length}</Badge></div>
          <div className="space-y-2">{lowStock.slice(0, 5).map((p) => <button key={p.id} onClick={() => router.push(buildViewHref('inventory', { recordId: p.id }))} className="flex w-full items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-right text-sm hover:bg-rose-50"><span>{p.name}</span><span className="font-black text-rose-600">{money(p.stock)} {p.unit}</span></button>)}{!lowStock.length && <div className="py-5 text-center text-sm text-slate-400">موجودی‌ها در محدوده مناسب هستند.</div>}</div>
        </div></Panel>
        <Panel padding="none" spotlight interactive><div className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 font-black"><CircleDollarSign className="h-5 w-5 text-sky-600" /> مطالبات و پیگیری</div>
            <Badge>{followUpCount}</Badge>
          </div>
          <div className="grid gap-2">
            {dueGroups.flatMap(({ items, label, row, tone }) => items.slice(0, 3).map((item) => ({ item, label, row, tone }))).slice(0, 6)
              .map(({ item, label, row, tone }) => (
                <Link key={item.id} href={item.installmentId
                  ? installmentHref(item.invoiceId, item.installmentId) + '&from=dashboard'
                  : withInvoiceReturn(invoiceViewHref(item.invoiceId, 'sale'), '/')}
                  className={cn('flex min-h-9 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600', row)}>
                  <span className="truncate font-bold">{item.customerName} · <bdi>{item.invoiceNumber}</bdi>{item.downPayment ? ' · پیش‌پرداخت' : item.installmentNumber ? ` · قسط ${item.installmentNumber}` : ''} · {money(item.amount)}</span>
                  <span className={cn('shrink-0', tone)}>{label}</span>
                </Link>
              ))}
            {approvalProjects.slice(0, 3).map((project) => <button type="button" key={project.id} onClick={() => navigation.navigate('projects', { projectId: project.id })} className="w-full rounded-xl border border-sky-100 bg-sky-50/70 px-3 py-2 text-right text-xs font-bold">پروژه منتظر تأیید: {project.title}</button>)}
            {followUpCount === 0 && <div className="py-5 text-center text-sm text-slate-400">موردی برای پیگیری ندارید.</div>}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-2 text-xs">
            <RecordAction href={buildViewHref('receivables')}>مشاهده همه مطالبات</RecordAction>
            {overdue.length > 0 && <RecordAction href="/receivables?filter=overdue">همه سررسیدهای گذشته</RecordAction>}
            {upcoming.length > 0 && <RecordAction href="/receivables?filter=upcoming">همه سررسیدهای نزدیک</RecordAction>}
            {undated.length > 0 && <RecordAction href="/receivables?filter=undated">همه مطالبات بدون سررسید</RecordAction>}
            {approvalProjects.length > 0 && <RecordAction href="/projects?status=awaiting-approval">همه پروژه‌های منتظر تأیید</RecordAction>}
          </div>
          {followUpCount > 0 && <div className="mt-3 text-[11px] text-slate-600">
            {[...dueGroups.map(({ items, label }) => items.length ? `${items.length} ${label}` : ''),
              approvalProjects.length ? `${approvalProjects.length} پروژه منتظر تأیید` : ''].filter(Boolean).join(' · ')}
          </div>}
        </div></Panel>
      </div>
    </div>

    <div className="grid gap-4 sm:grid-cols-3">
      <MetricCard size="sm" icon={Users} title="طرف حساب‌ها" value={customers.length} />
      <MetricCard size="sm" icon={Boxes} title="کالا و خدمات" value={products.length} />
      <MetricCard size="sm" icon={CircleDollarSign} title="تراکنش‌های ثبت‌شده" value={payments.length} />
    </div>
  </div>;
}

function Status({ status }: { status: string }) {
  const map: Record<string, string> = { draft: 'پیش‌نویس', final: 'قطعی', partial: 'بخشی تسویه', settled: 'تسویه‌شده', void: 'باطل' };
  const cls: Record<string, string> = { draft: 'bg-slate-100 text-slate-600', final: 'bg-sky-50 text-sky-700', partial: 'bg-amber-50 text-amber-700', settled: 'bg-emerald-50 text-emerald-700', void: 'bg-rose-50 text-rose-700' };
  return <Badge className={cls[status]}>{map[status] || status}</Badge>;
}
