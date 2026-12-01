'use client';

import { useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ArrowUpFromLine, Banknote, CircleDollarSign, FilePlus2, Plus, Wallet } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { AppNavbarContent } from '@/components/app-navbar';
import { buildViewHref, invoiceViewHref, PROJECT_DETAIL_PATH, projectHref, withInvoiceReturn } from '@/components/app-routes';
import { MoneyTransactionFields, type MoneyDraft } from '@/components/forms/money-transaction-fields';
import { InvoiceStatus, QuoteStatus } from '@/components/management/shared';
import { ProjectBudgetCard } from '@/components/project-budget-card';
import { ProjectInvoiceAllocationDialog } from '@/components/project-invoice-allocation-dialog';
import { ProjectMaterialsCard } from '@/components/project-materials-card';
import { ProjectMilestones } from '@/components/project-milestones';
import { projectStatusLabels } from '@/components/project-status';
import { AttachmentList } from '@/components/ui/attachment-list';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, EmptyRow } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MetricCard } from '@/components/ui/metric-card';
import { RecordAction, RecordRow } from '@/components/ui/record-row';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { FilterChoices, FilterSelect } from '@/components/ui/table-toolbar';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { useUrlValue } from '@/hooks/use-url-value';
import { projectPurchaseInvoiceAllocation, projectPurchaseReturnAllocation } from '@/lib/accounting';
import { projectFinancialSummary } from '@/lib/domain/project-summary';
import { notify } from '@/lib/feedback';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { uploadProjectAttachment } from '@/lib/storage';
import { useAccountingStore } from '@/lib/store';
import type { Invoice, Project, ProjectStatus, Quote } from '@/lib/types';
import { invoiceTotal, money, uid } from '@/lib/utils';

const sections = [
  { value: 'documents', label: 'اسناد و تحویل' },
  { value: 'costs', label: 'بودجه و هزینه‌ها' },
  { value: 'receipts', label: 'دریافت‌ها' },
] as const;
type ProjectSection = typeof sections[number]['value'];
type FinancialSummary = ReturnType<typeof projectFinancialSummary>;

function ProjectSwitcher() {
  const router = useRouter();
  const params = useSearchParams();
  const id = useId();
  const projects = useAccountingStore((state) => state.projects);
  const customers = useAccountingStore((state) => state.customers);
  const options = useMemo(() => {
    const names = new Map(customers.map((customer) => [customer.id, customer.name]));
    return projects.map((project) => ({ value: project.id, label: project.title, description: names.get(project.customerId) }));
  }, [projects, customers]);
  const selected = params.get('projectId') || '';
  return <div className="w-40 sm:w-56">
    <label htmlFor={id} className="sr-only">انتخاب پروژه</label>
    <SearchableSelect id={id} value={selected} options={options} disabled={!options.length} placeholder="انتخاب پروژه" searchPlaceholder="نام پروژه یا طرف‌حساب"
      onChange={(value) => { if (value !== selected) router.push(projectHref(value, { q: params.get('q') || '', status: params.get('status') || '' })); }} />
  </div>;
}

export function ProjectDetailView() {
  const params = useSearchParams();
  const selectedId = params.get('projectId');
  const project = useAccountingStore((state) => state.projects.find((item) => item.id === selectedId));
  const hydrated = useAccountingStore((state) => state.hydrated);
  const listHref = projectHref(null, { q: params.get('q') || '', status: params.get('status') || '' });
  return <div className="flex flex-col gap-5" dir="rtl">
    <AppNavbarContent title={project?.title || 'جزئیات پروژه'} subtitle={project ? projectStatusLabels[project.status] : undefined}
      actions={<><ProjectSwitcher /><Button variant="outline" asChild><Link href={listHref}><ArrowRight data-icon="inline-start" /> فهرست پروژه‌ها</Link></Button></>} />
    {!hydrated ? <p role="status" className="text-sm text-slate-500">در حال بارگذاری پروژه…</p>
      : project ? <ProjectWorkspace key={project.id} project={project} returnTo={PROJECT_DETAIL_PATH + '?' + params.toString()} />
        : <Card><CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p>{selectedId ? 'پروژهٔ انتخاب‌شده پیدا نشد.' : 'یک پروژه را از فهرست انتخاب کنید.'}</p>
          <Button asChild><Link href={listHref}>مشاهدهٔ فهرست پروژه‌ها</Link></Button>
        </CardContent></Card>}
  </div>;
}

function ProjectWorkspace({ project, returnTo }: { project: Project; returnTo: string }) {
  const [section, setSection] = useUrlValue<ProjectSection>('section', 'documents', (value) => sections.find((item) => item.value === value)?.value ?? 'documents');
  const store = useAccountingStore(useShallow((state) => ({
    adjustments: state.adjustments, checks: state.checks, customers: state.customers,
    invoices: state.invoices, moneyTransactions: state.moneyTransactions, payments: state.payments, products: state.products,
    projects: state.projects, quotes: state.quotes, returns: state.returns, stockMovements: state.stockMovements, currency: state.settings.currency,
  })));
  const save = useAccountingStore((state) => state.upsertProject);
  const statusAction = usePersistedAction();
  const summary = useMemo(() => projectFinancialSummary(store, project.id), [store, project.id]);
  const invoices = store.invoices.filter((invoice) => invoice.projectId === project.id);
  const customer = store.customers.find((item) => item.id === project.customerId);

  return <>
    <Card>
      <CardContent className="flex flex-wrap items-end justify-between gap-3">
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          <div><dt className="text-xs text-slate-500">طرف‌حساب</dt><dd className="mt-1">
            {customer ? <RecordAction href={buildViewHref('ledger', { customerId: customer.id })}>{customer.name}</RecordAction> : '—'}
          </dd></div>
          <div><dt className="text-xs text-slate-500">موعد تحویل</dt><dd className="mt-1 font-semibold">{formatPersianDate(project.dueDate || '')}</dd></div>
          <div><dt className="text-xs text-slate-500">مبلغ توافقی</dt><dd className="mt-1 font-semibold">{money(project.agreedAmount, 4)} {store.currency}</dd></div>
        </dl>
        <div className="flex flex-col gap-1">
          <FilterSelect aria-label="تغییر وضعیت پروژه" value={project.status} disabled={statusAction.busy} onChange={(event) => {
            const status = event.target.value as ProjectStatus;
            void statusAction.run(() => save({ ...project, status }));
          }}>
            {Object.entries(projectStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </FilterSelect>
          {statusAction.error && <p role="alert" className="text-xs text-rose-700">{statusAction.error}</p>}
        </div>
        {project.notes?.trim() && <p className="w-full whitespace-pre-wrap border-t pt-3 text-sm leading-6 text-slate-500">{project.notes}</p>}
      </CardContent>
    </Card>

    <ProjectFinancialMetrics summary={summary} currency={store.currency} />
    <FilterChoices label="بخش پروندهٔ پروژه" value={section} options={sections} onChange={setSection} />
    {section === 'documents' && <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ProjectDocuments project={project} invoices={invoices} quotes={store.quotes.filter((quote) => quote.projectId === project.id)}
        salePortions={summary.salePortions} currency={store.currency} returnTo={returnTo} />
      <div className="flex min-w-0 flex-col gap-4">
        <ProjectMilestones project={project} invoices={invoices} currency={store.currency} returnTo={returnTo} />
        <ProjectAttachments projectId={project.id} />
      </div>
    </div>}
    {section === 'costs' && <div className="grid items-start gap-4 xl:grid-cols-2">
      <ProjectCosts projectId={project.id} summary={summary} returnTo={returnTo} />
      <div className="flex min-w-0 flex-col gap-4">
        <ProjectBudgetCard project={project} spent={summary.cost + summary.costOfGoodsSold} currency={store.currency} />
        <ProjectMaterialsCard projectId={project.id} materialCost={summary.materialCost} />
      </div>
    </div>}
    {section === 'receipts' && <ProjectReceipts project={project} advances={summary.projectAdvances} currency={store.currency} />}
  </>;
}

function ProjectFinancialMetrics({ summary, currency }: { summary: FinancialSummary; currency: string }) {
  const { estimatedProfit, income, cost, costOfGoodsSold, inventoryPurchases, received, closures } = summary;
  const deductions = closures.forgiveness + closures['small-difference'] + closures['bad-debt'];
  const format = (amount: number) => money(amount, 4) + ' ' + currency;
  return <section aria-label="خلاصهٔ مالی پروژه" className="flex flex-col gap-3">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricCard title="سود خالص پروژه" subtitle="برآورد بر پایهٔ هزینه‌های ثبت‌شده" value={estimatedProfit}
        formattedValue={format(estimatedProfit)} rolling={false} icon={CircleDollarSign}
        tone={estimatedProfit < 0 ? 'danger' : estimatedProfit > 0 ? 'success' : 'neutral'} />
      <MetricCard title="درآمد خالص" subtitle="فروش قطعی پس از کسر مرجوعی و مالیات" value={income} formattedValue={format(income)} rolling={false} icon={Banknote} tone="success" />
      <MetricCard title="هزینهٔ ثبت‌شده" subtitle="هزینهٔ مستقیم و بهای کالای فروخته‌شده" value={cost + costOfGoodsSold} formattedValue={format(cost + costOfGoodsSold)} rolling={false} icon={Wallet} tone="warning" />
      <MetricCard title="تسویهٔ مؤثر" subtitle="سهم پروژه از تسویهٔ فاکتورها" value={received} formattedValue={format(received)} rolling={false} icon={CircleDollarSign} tone="info" />
    </div>
    <Card interactive={false} spotlight={false}>
      <details className="px-5 py-3 text-sm">
        <summary className="cursor-pointer font-semibold">جزئیات محاسبهٔ سود</summary>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div><dt className="text-slate-500">هزینهٔ مستقیم</dt><dd className="font-semibold">{format(cost)}</dd></div>
          <div><dt className="text-slate-500">بهای کالای فروخته‌شده</dt><dd className="font-semibold">{format(costOfGoodsSold)}</dd></div>
          <div><dt className="text-slate-500">کالای خریداری‌شده برای انبار</dt><dd className="font-semibold">{format(inventoryPurchases)}</dd></div>
          <div><dt className="text-slate-500">کسر از سود بابت بستن مانده</dt><dd className="font-semibold">{format(deductions)}</dd></div>
        </dl>
        <p className="mt-3 text-xs leading-5 text-slate-500">هزینهٔ مستقیم شامل مخارج دستی، خدمات خرید و مصالح مصرف‌شده است. کالای خریداری‌شده هنگام فروش یا مصرف وارد هزینه می‌شود.</p>
      </details>
    </Card>
  </section>;
}

function ProjectDocuments({ project, invoices, quotes, salePortions, currency, returnTo }: {
  project: Project; invoices: Invoice[]; quotes: Quote[];
  salePortions: FinancialSummary['salePortions']; currency: string; returnTo: string;
}) {
  const [allocating, setAllocating] = useState(false);
  const sales = new Set(salePortions.map(({ invoice }) => invoice.id));
  const documents = [
    ...salePortions.map(({ invoice, portion }) => ({ invoice, amount: portion.total, lineCount: portion.lines.length })),
    ...invoices.filter((invoice) => invoice.kind === 'purchase' || (invoice.status === 'draft' && !sales.has(invoice.id)))
      .map((invoice) => ({ invoice, amount: invoiceTotal(invoice), lineCount: invoice.items.length })),
  ];
  return <Card className="min-w-0">
    <CardHeader className="flex-wrap">
      <CardTitle>اسناد پروژه</CardTitle>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" asChild><Link href={withInvoiceReturn(buildViewHref('sale-new', { projectId: project.id }), returnTo)}><FilePlus2 data-icon="inline-start" /> فاکتور فروش</Link></Button>
        <Button size="sm" variant="outline" asChild><Link href={withInvoiceReturn(buildViewHref('purchase-new', { projectId: project.id }), returnTo)}>فاکتور خرید</Link></Button>
        <Button size="sm" variant="outline" asChild><Link href={buildViewHref('quotes', { projectId: project.id })}>پیش‌فاکتور</Link></Button>
        <Button size="sm" variant="outline" onClick={() => setAllocating(true)}>تخصیص از فاکتور موجود</Button>
      </div>
    </CardHeader>
    <DataTable minWidth={410}>
      <thead><tr><th>سند</th><th>وضعیت</th><th>مبلغ</th></tr></thead>
      <tbody>
        {quotes.map((quote) => {
          const href = buildViewHref('quotes', { quoteId: quote.id, projectId: project.id });
          return <RecordRow key={quote.id} href={href}>
            <td><RecordAction href={href}>{quote.number}</RecordAction><p className="text-xs text-slate-500">پیش‌فاکتور</p></td>
            <td><QuoteStatus status={quote.status} /></td>
            <td className="whitespace-nowrap">{money(invoiceTotal(quote), 4)} {currency}</td>
          </RecordRow>;
        })}
        {documents.map(({ invoice, amount, lineCount }) => {
          const href = withInvoiceReturn(invoiceViewHref(invoice.id, invoice.kind), returnTo);
          const partial = lineCount < invoice.items.length;
          return <RecordRow key={invoice.id} href={href}>
            <td><RecordAction href={href}>{invoice.number}</RecordAction><p className="text-xs text-slate-500">فاکتور {invoice.kind === 'sale' ? 'فروش' : 'خرید'}</p></td>
            <td><InvoiceStatus status={invoice.status} /></td>
            <td className="whitespace-nowrap">{money(amount, 4)} {currency}{partial && <p className="text-xs text-slate-500">سهم پروژه از {lineCount} ردیف</p>}</td>
          </RecordRow>;
        })}
        {!quotes.length && !documents.length && <EmptyRow cols={3} text="هنوز سندی به پروژه متصل نشده است." />}
      </tbody>
    </DataTable>
    {allocating && <ProjectInvoiceAllocationDialog project={project} onClose={() => setAllocating(false)} />}
  </Card>;
}

function ProjectAttachments({ projectId }: { projectId: string }) {
  const attachments = useAccountingStore((state) => state.attachments);
  const addAttachment = useAccountingStore((state) => state.addAttachment);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const attachment = await uploadProjectAttachment(projectId, file);
      const result = addAttachment(attachment);
      if (!result.ok) throw new Error(result.message || 'ثبت پیوست انجام نشد.');
      notify('پیوست به پروژه اضافه شد.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'بارگذاری پیوست انجام نشد.', 'error');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  return <Card>
    <CardHeader className="flex-wrap">
      <CardTitle>پیوست‌ها</CardTitle>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}><ArrowUpFromLine data-icon="inline-start" /> {busy ? 'در حال بارگذاری…' : 'افزودن PDF یا تصویر'}</Button>
    </CardHeader>
    <CardContent>
      <AttachmentList attachments={attachments.filter((item) => item.projectId === projectId)} emptyText="هنوز پیوستی ثبت نشده است." />
      <input ref={fileInput} type="file" className="hidden" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => void upload(event.target.files?.[0])} />
    </CardContent>
  </Card>;
}

function ProjectCosts({ projectId, summary, returnTo }: { projectId: string; summary: FinancialSummary; returnTo: string }) {
  const { products, currency } = useAccountingStore(useShallow((state) => ({ products: state.products, currency: state.settings.currency })));
  const [creating, setCreating] = useState(false);
  const { expenses, purchaseInvoices, purchaseReturns } = summary;
  const services = purchaseInvoices.flatMap((invoice) => {
    const returned = purchaseReturns.filter((item) => item.originalInvoiceId === invoice.id)
      .reduce((sum, item) => sum + projectPurchaseReturnAllocation(item, invoice, products).service, 0);
    const cost = Math.max(0, projectPurchaseInvoiceAllocation(invoice, products).service - returned);
    return cost > 0 ? [{ invoice, cost }] : [];
  });
  return <Card className="min-w-0">
    <CardHeader className="flex-wrap"><CardTitle>هزینهٔ مستقیم</CardTitle>
      <Button size="sm" onClick={() => setCreating(true)}><Plus data-icon="inline-start" /> ثبت هزینهٔ دستی</Button>
    </CardHeader>
    <DataTable minWidth={330}>
      <thead><tr><th>شرح</th><th>تاریخ</th><th>مبلغ</th></tr></thead>
      <tbody>
        {expenses.map((item) => <tr key={item.id}><td>{item.description}</td><td>{formatPersianDate(item.date)}</td><td className="whitespace-nowrap">{money(item.amount, 4)} {currency}</td></tr>)}
        {services.map(({ invoice, cost }) => {
          const href = withInvoiceReturn(invoiceViewHref(invoice.id, 'purchase'), returnTo);
          return <RecordRow key={invoice.id} href={href}><td><RecordAction href={href}>خدمات فاکتور {invoice.number}</RecordAction></td>
            <td>{formatPersianDate(invoice.date)}</td><td className="whitespace-nowrap">{money(cost, 4)} {currency}</td></RecordRow>;
        })}
        {!expenses.length && !services.length && <EmptyRow cols={3} text="هزینهٔ دستی یا خدمات خرید ثبت نشده است." />}
      </tbody>
    </DataTable>
    {creating && <ProjectExpenseDialog projectId={projectId} onClose={() => setCreating(false)} />}
  </Card>;
}

function ProjectExpenseDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { accounts, currency, add } = useAccountingStore(useShallow((state) => ({
    accounts: state.accounts, currency: state.settings.currency, add: state.addMoneyTransaction,
  })));
  const [draft, setDraft] = useState<MoneyDraft>(() => ({
    kind: 'expense', date: todayIso(), amount: 0, description: '', categoryAccountId: '', settlementAccountId: '',
  }));
  const { run, busy, error } = usePersistedAction();
  const valid = draft.amount > 0 && !!draft.description.trim() && !!draft.categoryAccountId && !!draft.settlementAccountId;
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent dir="rtl" showCloseButton={!busy}>
      <DialogHeader><DialogTitle>هزینهٔ دستی پروژه</DialogTitle><DialogDescription>مخارجی را ثبت کنید که فاکتور خرید ندارند.</DialogDescription></DialogHeader>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        if (!valid || busy) return;
        const now = new Date().toISOString();
        void run(() => add({ ...draft, id: uid('transaction'), projectId, status: 'final', createdAt: now, updatedAt: now }), () => {
          notify('هزینهٔ پروژه ثبت شد.', 'success');
          onClose();
        });
      }}>
        <MoneyTransactionFields value={draft} onChange={setDraft} accounts={accounts} currency={currency} fixedKind disabled={busy} />
        {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p>}
        <DialogFooter className="sm:col-span-2">
          <Button type="submit" disabled={!valid || busy}>{busy ? 'در حال ذخیره…' : 'ثبت هزینه'}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>انصراف</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function ProjectReceipts({ project, advances, currency }: { project: Project; advances: FinancialSummary['projectAdvances']; currency: string }) {
  return <Card>
    <CardHeader className="flex-wrap">
      <CardTitle>دریافت‌های علی‌الحساب</CardTitle>
      {project.status !== 'cancelled' && <Button size="sm" asChild><Link href={buildViewHref('payments', { customerId: project.customerId, projectId: project.id, newPayment: 'receipt' })}><Plus data-icon="inline-start" /> ثبت علی‌الحساب</Link></Button>}
    </CardHeader>
    <DataTable minWidth={450}>
      <thead><tr><th>سند دریافت</th><th>تاریخ</th><th>مبلغ</th><th>اعتبار مؤثر تخصیص‌نیافته</th></tr></thead>
      <tbody>
        {advances.map(({ payment, remaining }) => {
          const href = buildViewHref('payments', { recordId: payment.id });
          return <RecordRow key={payment.id} href={href}>
            <td><RecordAction href={href}>{payment.documentNumber}</RecordAction></td>
            <td>{formatPersianDate(payment.date)}</td>
            <td className="whitespace-nowrap">{money(payment.amount, 4)} {currency}</td>
            <td className="whitespace-nowrap">{money(remaining, 4)} {currency}</td>
          </RecordRow>;
        })}
        {!advances.length && <EmptyRow cols={4} text="برای این پروژه علی‌الحساب ثبت نشده است." />}
      </tbody>
    </DataTable>
  </Card>;
}
