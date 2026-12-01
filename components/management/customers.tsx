'use client';
import { AppNavbarContent } from '@/components/app-navbar';
import { archiveFilterOptions, FilterChoices, FilterSearch, TableToolbar } from '@/components/ui/table-toolbar';
import { archivedCustomersLabel, groupCustomers } from '@/lib/customer-groups';
import { useUrlValue } from '@/hooks/use-url-value';
import { readRecordSortQuery, replaceRecordSortQuery } from '@/hooks/use-record-table-sort';
import { useSearchParams } from 'next/navigation';
import { RecordAction } from '@/components/ui/record-row';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useAsyncSubmission } from '@/hooks/use-persisted-action';
import { useShallow } from 'zustand/react/shallow';

import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import tint from '@/components/ui/tinted-table.module.css';
import { recordsByField } from '@/lib/domain/indexes';
import { persistOperation } from '@/lib/operation-result';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Textarea, Select } from '@/components/ui/input';
import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { UnsavedChangesBadge, useUnsavedDraft } from '@/components/ui/unsaved-changes';
import { confirmDialog, notify } from '@/lib/feedback';
import { validateOfficialFields } from '@/lib/standards';
import { flushAccountingPersistence } from '@/lib/storage';
import { useAccountingStore } from '@/lib/store';
import type { Customer } from '@/lib/types';
import { customerNetBalance, money, uid } from '@/lib/utils';
import {
  Archive,
  BookOpen, Check,
  Edit3, Eye,
  Plus,
  Trash2
} from 'lucide-react';
import { useMemo, useState } from 'react';


const customerKinds: Record<Customer['kind'], string> = { customer: 'مشتری', supplier: 'تأمین‌کننده', both: 'هر دو' };

export function CustomersView({ onOpenLedger }: { onOpenLedger?: (customerId: string) => void }) {
  const submission = useAsyncSubmission();
  const { customers, invoices, returns, payments, checks, adjustments, upsertCustomer, deleteCustomer, settings } = useAccountingStore(useShallow((state) => ({ customers: state.customers, invoices: state.invoices, returns: state.returns, payments: state.payments, checks: state.checks, adjustments: state.adjustments, upsertCustomer: state.upsertCustomer, deleteCustomer: state.deleteCustomer, settings: state.settings })));
  const [q, setQ] = useUrlValue<string>('q', '');
  const sort = readRecordSortQuery(useSearchParams());
  const [edit, setEdit] = useState<Customer | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const customerDraft = useUnsavedDraft<Customer>('طرف حساب');
  const [statusFilter, setStatusFilter] = useUrlValue<'all' | 'active' | 'archived'>('status', 'active', (value) => value === 'archived' || value === 'all' ? value : 'active');
  const list = customers.filter((customer) =>
    (statusFilter === 'all' || customer.status === statusFilter) &&
    (customer.name + ' ' + customer.phone + ' ' + customer.code).toLowerCase().includes(q.toLowerCase())
  );
  const { active, archived } = groupCustomers(list);
  const balances = useMemo(() => {
    const invoiceGroups = recordsByField(invoices, 'customerId');
    const paymentGroups = recordsByField(payments, 'customerId');
    const adjustmentGroups = recordsByField(adjustments, 'customerId');
    const returnGroups = recordsByField(returns, 'customerId');
    return new Map(customers.map((customer) => {
      const { id, openingBalance } = customer;
      return [id, customerNetBalance(id, [...(invoiceGroups.get(id) ?? [])], [...(paymentGroups.get(id) ?? [])], checks,
        [...(adjustmentGroups.get(id) ?? [])], openingBalance, [...(returnGroups.get(id) ?? [])])];
    }));
  }, [customers, invoices, payments, checks, adjustments, returns]);
  const balance = (customer: Customer) => balances.get(customer.id) ?? 0;
  const startEdit = (customer?: Customer) => {
    const draft: Customer = customer ? { ...customer } : {
      id: uid('cus'),
      code: String(100000 + customers.length + 1),
      name: '',
      kind: 'customer',
      status: 'active',
      phone: '',
      address: '',
      nationalId: '',
      economicCode: '',
      postalCode: '',
      openingBalance: 0,
      priceGroup: '',
    };
    customerDraft.markClean(draft);
    setFormError('');
    setEdit(draft);
    setOpen(true);
  };

  const closeCustomerForm = () => customerDraft.requestClose(edit, () => setOpen(false));

  const saveCustomer = () => submission.run(async () => {
    if (!edit) return;
    setFormError('');
    const errors = validateOfficialFields(edit);
    if (errors.length) {
      setFormError(errors.join(' '));
      return;
    }
    upsertCustomer(edit);
    try { await flushAccountingPersistence(); }
    catch (error) { setFormError(error instanceof Error ? error.message : 'ذخیره مشتری روی سرور انجام نشد. اطلاعات فرم حفظ شد.'); return; }
    customerDraft.markClean(edit);
    setOpen(false);
  });

  const columns: RecordColumn<Customer>[] = [
    { id: 'code', title: 'کد', sortValue: (customer) => customer.code, cell: (customer) => <strong><bdi>{customer.code}</bdi></strong> },
    { id: 'name', title: 'نام', sortValue: (customer) => customer.name, cell: (customer) => <RecordAction onOpen={() => setSelectedCustomer(customer)}>{customer.name}</RecordAction> },
    { id: 'kind', title: 'نوع', sortValue: (customer) => customerKinds[customer.kind], cell: (customer) => customerKinds[customer.kind] },
    { id: 'status', title: 'وضعیت', sortValue: (customer) => customer.status, cell: (customer) => <Badge className={customer.status === 'archived' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'}>{customer.status === 'archived' ? 'آرشیو' : 'فعال'}</Badge> },
    { id: 'phone', title: 'تلفن', sortValue: (customer) => customer.phone || null, cell: (customer) => <bdi>{customer.phone || '—'}</bdi> },
    { id: 'address', title: 'آدرس', sortValue: (customer) => customer.address || null, cell: (customer) => <div className="max-w-48 truncate" title={customer.address || undefined}>{customer.address || '—'}</div> },
    { id: 'balance', title: 'مانده حساب', sortValue: balance, className: 'whitespace-nowrap', cell: (customer) => {
      const amount = balance(customer);
      return <span className={amount > 0 ? 'font-bold text-rose-700' : amount < 0 ? 'font-bold text-emerald-700' : tint.amount}>
        {money(Math.abs(amount))} {settings.currency}{amount > 0 ? ' بدهکار' : amount < 0 ? ' بستانکار' : ''}
      </span>;
    } },
  ];
  const removeCustomer = async (customer: Customer) => {
    if (!await confirmDialog('طرف حساب حذف شود؟', { title: 'حذف طرف حساب', confirmLabel: 'حذف', danger: true })) return;
    const result = await persistOperation(() => deleteCustomer(customer.id));
    if (!result.ok) notify(result.message || 'حذف طرف حساب انجام نشد.', 'error');
  };

  return <div className="space-y-5">
    <AppNavbarContent title="مشتریان و تامین‌کنندگان" subtitle="مشخصات رسمی، مانده حساب و دسترسی به دفتر گردش طرف حساب" actions={<Button onClick={() => startEdit()}><Plus className="h-4 w-4" /> طرف حساب جدید</Button>} />
    <Card>
      <TableToolbar choices={<FilterChoices label="وضعیت بایگانی" value={statusFilter} options={archiveFilterOptions} onChange={setStatusFilter} />}><FilterSearch value={q} onChange={setQ} placeholder="نام، تلفن یا کد شخص..." /></TableToolbar>
      <RecordTable tableId="customers" rows={[...active, ...archived]} columns={columns} sort={sort} onSortChange={replaceRecordSortQuery}
        rowId={(customer) => customer.id} onOpenRow={setSelectedCustomer}
        rowGroup={(customer) => customer.status === 'archived' ? archivedCustomersLabel : null}
        resetKey={JSON.stringify([q, statusFilter])} emptyText="طرف حسابی پیدا نشد."
        actions={(customer) => <>
          {onOpenLedger && <Button variant="ghost" size="icon" onClick={() => onOpenLedger(customer.id)} title="دفتر حساب" aria-label={'دفتر حساب ' + customer.name}><BookOpen className="h-4 w-4" /></Button>}
          <Button variant="ghost" size="icon" onClick={() => setSelectedCustomer(customer)} title="نمایش جزئیات" aria-label={'نمایش جزئیات ' + customer.name}><Eye className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" onClick={() => startEdit(customer)} title="ویرایش" aria-label={'ویرایش ' + customer.name}><Edit3 className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" className={customer.status === 'archived' ? 'text-emerald-600' : 'text-amber-600'}
            onClick={() => upsertCustomer({ ...customer, status: customer.status === 'archived' ? 'active' : 'archived' })}
            aria-label={(customer.status === 'archived' ? 'بازگردانی ' : 'بایگانی ') + customer.name}
            title={customer.status === 'archived' ? 'بازگردانی' : 'بایگانی'}>{customer.status === 'archived' ? <Check className="h-4 w-4" /> : <Archive className="h-4 w-4" />}</Button>
          <Button variant="ghost" size="icon" className="text-rose-600" onClick={() => void removeCustomer(customer)} title="حذف" aria-label={'حذف ' + customer.name}><Trash2 className="h-4 w-4" /></Button>
        </>} />
    </Card>

    <Dialog open={open} onOpenChange={(nextOpen) => { if (nextOpen) setOpen(true); else void closeCustomerForm(); }}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader>
          <div className="flex flex-wrap items-center gap-2"><DialogTitle className="text-lg font-black">{edit && customers.some((customer) => customer.id === edit.id) ? 'ویرایش طرف حساب' : 'طرف حساب جدید'}</DialogTitle><UnsavedChangesBadge visible={customerDraft.hasChanges(edit)} /></div>
          <DialogDescription className="text-sm text-slate-500">اطلاعات حقوقی برای فاکتور رسمی قابل استفاده است. مانده اول دوره فقط هنگام ساخت طرف حساب تعیین می‌شود.</DialogDescription>
        </DialogHeader>
        {edit && <div className="grid gap-3 sm:grid-cols-2">
          {formError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2">{formError}</p>}
          <Field label="نام *"><Input value={edit.name} aria-invalid={!edit.name.trim()} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="کد شخص"><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
          <Field label="نوع"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Customer['kind'] })}><option value="customer">مشتری</option><option value="supplier">تامین‌کننده</option><option value="both">هر دو</option></Select></Field>
          <Field label="وضعیت"><Select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as Customer['status'] })}><option value="active">فعال</option><option value="archived">آرشیو</option></Select></Field>
          <Field label="گروه قیمت (اختیاری)"><Input value={edit.priceGroup || ''} onChange={(e) => setEdit({ ...edit, priceGroup: e.target.value.trimStart() })} placeholder="مثلاً همکار" /></Field>
          <Field label="تلفن"><Input dir="rtl" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
          <Field label="شناسه ملی"><FormattedInput format="nationalId" value={edit.nationalId} onValueChange={(nationalId) => setEdit({ ...edit, nationalId })} /></Field>
          <Field label="کد اقتصادی"><FormattedInput format="economicCode" value={edit.economicCode} onValueChange={(economicCode) => setEdit({ ...edit, economicCode })} /></Field>
          <Field label="کد پستی"><FormattedInput format="postalCode" value={edit.postalCode} onValueChange={(postalCode) => setEdit({ ...edit, postalCode })} /></Field>
          <Field label="مانده اول دوره">
            <FormattedInput allowNegative disabled={customers.some((customer) => customer.id === edit.id)} className={customers.some((customer) => customer.id === edit.id) ? 'bg-slate-100' : ''} value={edit.openingBalance || 0} onValueChange={(openingBalance) => setEdit({ ...edit, openingBalance })} />
            <span className="mt-1 block text-[10px] leading-5 text-slate-400">مثبت = بدهکار، منفی = بستانکار. اصلاحات بعدی از دفتر حساب ثبت می‌شوند.</span>
          </Field>
          <Field label="آدرس" className="sm:col-span-2"><Textarea value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="outline" onClick={() => void closeCustomerForm()}>انصراف</Button>
            <Button disabled={submission.busy || !edit.name.trim()} onClick={saveCustomer}><Check className="h-4 w-4" /> ذخیره</Button>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
    <RecordDetailsDialog
      open={!!selectedCustomer}
      onOpenChange={(open) => !open && setSelectedCustomer(null)}
      title={selectedCustomer?.name || 'جزئیات طرف حساب'}
      fields={selectedCustomer ? [
        { label: 'کد شخص', value: selectedCustomer.code },
        { label: 'نوع', value: selectedCustomer.kind === 'customer' ? 'مشتری' : selectedCustomer.kind === 'supplier' ? 'تأمین‌کننده' : 'مشتری و تأمین‌کننده' },
        { label: 'وضعیت', value: selectedCustomer.status === 'active' ? 'فعال' : 'آرشیو' },
        { label: 'تلفن', value: selectedCustomer.phone },
        { label: 'شناسه ملی', value: selectedCustomer.nationalId },
        { label: 'کد اقتصادی', value: selectedCustomer.economicCode },
        { label: 'کد پستی', value: selectedCustomer.postalCode },
        { label: 'آدرس', value: selectedCustomer.address, className: 'sm:col-span-2' },
        { label: 'مانده حساب', value: money(Math.abs(balance(selectedCustomer))) + ' ' + settings.currency + (balance(selectedCustomer) > 0 ? ' بدهکار' : balance(selectedCustomer) < 0 ? ' بستانکار' : ' تسویه'), className: 'sm:col-span-2' },
      ] : []}
      onEdit={selectedCustomer ? () => { const customer = selectedCustomer; setSelectedCustomer(null); startEdit(customer); } : undefined}
    />
  </div>;
}

