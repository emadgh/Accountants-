'use client';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useShallow } from 'zustand/react/shallow';

import { DataTable, EmptyRow } from '@/components/ui/data-table';
import { FilterChoices, FilterSearch, TableToolbar } from '@/components/ui/table-toolbar';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { FinancialStatementsView } from '@/components/financial-statements-view';
import { BankReconciliationView } from '@/components/bank-reconciliation-view';
import { AccountingAuditView } from '@/components/accounting-audit-view';
import { RecurringTransactionsView } from '@/components/recurring-transactions-view';
import { useUrlValue } from '@/hooks/use-url-value';
import { RecordAction, RecordRow } from '@/components/ui/record-row';
import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { buildViewHref, invoiceViewHref } from '@/components/app-routes';

import { AppNavbarContent } from '@/components/app-navbar';
import { MoneyTransactionFields } from '@/components/forms/money-transaction-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card,CardHeader,CardTitle } from '@/components/ui/card';
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { MetricCard } from '@/components/ui/metric-card';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { accountBalance,isBalancedJournal,journalTotals,systemAccountId } from '@/lib/accounting';
import { settlementKind } from '@/lib/domain/settlement-accounts';
import { confirmDialog,notify,promptDialog } from '@/lib/feedback';
import { persistOperation } from '@/lib/operation-result';
import { formatPersianDate,todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { Account,AccountType,JournalEntry,MoneyTransaction } from '@/lib/types';
import { money,normalizeDateKey,uid } from '@/lib/utils';
import { Ban,BookOpenCheck,History,Landmark,Plus,Repeat,Scale,Trash2,WalletCards } from 'lucide-react';
import { useMemo,useState } from 'react';

type Tab = 'accounts' | 'journal' | 'money' | 'statements' | 'reconciliation' | 'recurring' | 'audit';
type Detail = { kind: 'account' | 'journal' | 'money'; id: string };
const moneyLabels: Record<MoneyTransaction['kind'], string> = { income: 'درآمد', expense: 'هزینه', transfer: 'انتقال داخلی' };

export function AccountingCoreView() {
  const submission = usePersistedAction();
  const { accounts,
    journalEntries,
    moneyTransactions,
    invoices,
    settings,
    upsertAccount,
    deleteAccount,
    addMoneyTransaction,
    voidMoneyTransaction, } = useAccountingStore(useShallow((state) => ({ accounts: state.accounts, journalEntries: state.journalEntries, moneyTransactions: state.moneyTransactions, invoices: state.invoices, settings: state.settings, upsertAccount: state.upsertAccount, deleteAccount: state.deleteAccount, addMoneyTransaction: state.addMoneyTransaction, voidMoneyTransaction: state.voidMoneyTransaction })));

  const [tab, setTab] = useUrlValue<Tab>('tab', 'accounts', (value) => value === 'journal' || value === 'money' || value === 'statements' || value === 'reconciliation' || value === 'recurring' || value === 'audit' ? value : 'accounts');
  const [accountsQuery, setAccountsQuery] = useUrlValue<string>('accountsQuery', '');
  const [transactionsQuery, setTransactionsQuery] = useUrlValue<string>('transactionsQuery', '');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountDraft, setAccountDraft] = useState<Account>(() => blankAccount());
  const [moneyOpen, setMoneyOpen] = useState(false);
  const [creatingRecurring, setCreatingRecurring] = useState(false);
  const [moneyDraft, setMoneyDraft] = useState<MoneyTransaction>(() => blankMoney(accounts));

  const activeAccounts = accounts.filter((account) => account.active);
  const settlementAccounts = activeAccounts.filter((account) => settlementKind(account));
  const incomeAccounts = activeAccounts.filter((account) => account.type === 'revenue');
  const expenseAccounts = activeAccounts.filter((account) => account.type === 'expense');

  const trialBalance = useMemo(
    () => accounts.map((account) => ({ account, balance: accountBalance(account, journalEntries) })),
    [accounts, journalEntries]
  );
  const accountDetail = detail?.kind === 'account' ? trialBalance.find(({ account }) => account.id === detail.id) : undefined;
  const journalDetail = detail?.kind === 'journal' ? journalEntries.find((entry) => entry.id === detail.id) : undefined;
  const moneyDetail = detail?.kind === 'money' ? moneyTransactions.find((transaction) => transaction.id === detail.id) : undefined;
  const moneyJournals = moneyDetail ? journalEntries.filter((entry) => entry.sourceType === 'money-transaction' && entry.sourceId === moneyDetail.id) : [];
  const journalSource = (entry: JournalEntry) => {
    const label = entry.sourceReference || entry.sourceId;
    if (entry.sourceType === 'invoice') {
      const invoice = invoices.find((item) => item.id === entry.sourceId);
      return invoice ? <RecordAction href={invoiceViewHref(invoice.id, invoice.kind)}>{invoice.number}</RecordAction> : label;
    }
    if (entry.sourceType === 'return') return <RecordAction href={buildViewHref('returns', { recordId: entry.sourceId })}>{label}</RecordAction>;
    if (entry.sourceType === 'payment') return <RecordAction href={buildViewHref('payments', { recordId: entry.sourceId })}>{label}</RecordAction>;
    if (entry.sourceType === 'money-transaction' && moneyTransactions.some((item) => item.id === entry.sourceId)) {
      return <RecordAction onOpen={() => setDetail({ kind: 'money', id: entry.sourceId })}>{entry.sourceReference || 'درآمد / هزینه'}</RecordAction>;
    }
    return label;
  };

  const debitTotal = journalEntries.reduce((sum, entry) => sum + journalTotals(entry).debit, 0);
  const creditTotal = journalEntries.reduce((sum, entry) => sum + journalTotals(entry).credit, 0);
  const allBalanced = journalEntries.every(isBalancedJournal);

  const startAccount = () => {
    setAccountDraft(blankAccount());
    setAccountOpen(true);
  };

  const saveAccount = async () => { await submission.run(() => upsertAccount(accountDraft), () => setAccountOpen(false)); };

  const startMoney = (kind: MoneyTransaction['kind']) => {
    const settlementAccountId = settlementAccounts[0]?.id || systemAccountId(accounts, 'cash');
    const categoryAccountId = kind === 'transfer' ? settlementAccounts.find((account) => account.id !== settlementAccountId)?.id || '' : kind === 'income'
      ? incomeAccounts.find((account) => account.systemKey === 'other-income')?.id || incomeAccounts[0]?.id || ''
      : expenseAccounts.find((account) => account.systemKey === 'general-expense')?.id || expenseAccounts[0]?.id || '';
    setMoneyDraft({
      ...blankMoney(accounts),
      kind,
      settlementAccountId,
      categoryAccountId,
    });
    setMoneyOpen(true);
  };

  const saveMoney = async () => {
    const settlement = accounts.find((account) => account.id === moneyDraft.settlementAccountId);
    const category = accounts.find((account) => account.id === moneyDraft.categoryAccountId);
    const approved = await confirmDialog(
      `ثبت نهایی ${moneyLabels[moneyDraft.kind]} «${moneyDraft.description || 'بدون شرح'}» به مبلغ ${money(moneyDraft.amount)} ${settings.currency}. حساب ${moneyDraft.kind === 'transfer' ? 'مبدأ' : 'تسویه'} ${settlement?.name || '—'} · حساب ${moneyDraft.kind === 'transfer' ? 'مقصد' : 'سرفصل'} ${category?.name || '—'}. ادامه می‌دهید؟`,
      { title: 'تأیید ثبت قطعی', confirmLabel: 'ثبت قطعی و تراز' }
    );
    if (!approved) return;
    await submission.run(() => addMoneyTransaction(moneyDraft), () => setMoneyOpen(false));
  };

  const voidMoney = async (transaction: MoneyTransaction) => {
    const reason = await promptDialog('دلیل ابطال تراکنش را وارد کنید:', { title: 'ابطال تراکنش', confirmLabel: 'ابطال', danger: true, placeholder: 'دلیل ابطال...' });
    if (!reason?.trim()) return;
    const result = await persistOperation(() => voidMoneyTransaction(transaction.id, reason));
    if (!result.ok) notify(result.message || 'ابطال انجام نشد.', 'error');
  };

  const matching = (value: string, query: string) => value.toLocaleLowerCase('fa').includes(query.trim().toLocaleLowerCase('fa'));
  const openAccount = (id: string) => setDetail({ kind: 'account', id });
  const openMoney = (id: string) => setDetail({ kind: 'money', id });
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));
  const accountColumns: RecordColumn<typeof trialBalance[number]>[] = [
    { id: 'code', title: 'کد', sortValue: ({ account }) => account.code, cell: ({ account }) => <bdi>{account.code}</bdi> },
    { id: 'name', title: 'نام حساب', sortValue: ({ account }) => account.name, cell: ({ account }) => <RecordAction onOpen={() => openAccount(account.id)}>{account.name}</RecordAction> },
    { id: 'group', title: 'گروه', sortValue: ({ account }) => accountTypeLabel(account.type), cell: ({ account }) => accountTypeLabel(account.type) },
    { id: 'nature', title: 'ماهیت', cell: ({ account }) => account.normalBalance === 'debit' ? 'بدهکار' : 'بستانکار' },
    { id: 'balance', title: 'مانده', sortValue: ({ balance }) => balance, className: 'whitespace-nowrap',
      cell: ({ balance }) => <b className={balance < 0 ? 'text-rose-700' : undefined}><bdi>{money(Math.abs(balance), 4)} {settings.currency}</bdi>{balance < 0 ? ' خلاف ماهیت' : ''}</b> },
    { id: 'type', title: 'نوع', cell: ({ account }) => account.systemKey ? <Badge className="bg-sky-50 text-sky-700">سیستمی</Badge> : <Badge>تعریف کاربر</Badge> },
  ];
  const transactionColumns: RecordColumn<MoneyTransaction>[] = [
    { id: 'date', title: 'تاریخ', sortValue: ({ date }) => normalizeDateKey(date), cell: ({ date }) => formatPersianDate(date) },
    { id: 'kind', title: 'نوع', sortValue: ({ kind }) => moneyLabels[kind], cell: ({ kind }) => <Badge className={kind === 'income' ? 'bg-emerald-50 text-emerald-700' : kind === 'expense' ? 'bg-rose-50 text-rose-700' : 'bg-sky-50 text-sky-700'}>{moneyLabels[kind]}</Badge> },
    { id: 'description', title: 'شرح', sortValue: ({ description }) => description, cell: (item) => <>
      <RecordAction onOpen={() => openMoney(item.id)}>{item.description}</RecordAction>
      {item.reference && <p className="text-xs text-slate-500">{item.reference}</p>}
    </> },
    { id: 'settlement', title: 'حساب تسویه', cell: ({ settlementAccountId }) => accountNames.get(settlementAccountId) || '—' },
    { id: 'category', title: 'دستهٔ حساب', cell: ({ categoryAccountId }) => accountNames.get(categoryAccountId) || '—' },
    { id: 'amount', title: 'مبلغ', sortValue: ({ amount }) => amount, className: 'whitespace-nowrap font-bold', cell: ({ amount }) => <bdi>{money(amount, 4)} {settings.currency}</bdi> },
    { id: 'status', title: 'وضعیت', cell: ({ status }) => status === 'final' ? <Badge className="bg-emerald-50 text-emerald-700">قطعی</Badge> : <Badge className="bg-rose-50 text-rose-700">باطل</Badge> },
  ];

  return <div className="space-y-5">
    <AppNavbarContent
      title="حسابداری دوبل"
      subtitle="کدینگ حساب‌ها، دفتر روزنامه تراز و درآمد/هزینه مستقل"
      actions={<>
        {tab === 'accounts' && <Button onClick={startAccount}><Plus className="h-4 w-4" /> حساب جدید</Button>}
        {tab === 'money' && <>
          <Button onClick={() => startMoney('income')}><Plus className="h-4 w-4" /> ثبت درآمد</Button>
          <Button variant="outline" onClick={() => startMoney('expense')}><Plus className="h-4 w-4" /> ثبت هزینه</Button>
          <Button variant="outline" onClick={() => startMoney('transfer')}><Plus className="h-4 w-4" /> انتقال وجه</Button>
        </>}
        {tab === 'recurring' && <Button variant={creatingRecurring ? 'outline' : 'default'} onClick={() => setCreatingRecurring((open) => !open)}>
          {!creatingRecurring && <Plus data-icon="inline-start" />} {creatingRecurring ? 'بستن فرم الگو' : 'الگوی جدید'}
        </Button>}
      </>}
    />
    <Card><TableToolbar choices={<FilterChoices label="بخش حسابداری دوبل" value={tab} onChange={(value) => { setTab(value); setCreatingRecurring(false); }} options={[
      { value: 'accounts', label: <><Landmark /> حساب‌ها</> },
      { value: 'journal', label: <><BookOpenCheck /> دفتر روزنامه</> },
      { value: 'money', label: <><WalletCards /> تراکنش‌ها</> },
      { value: 'statements', label: <><Scale /> گزارش‌های دوره‌ای</> },
      { value: 'reconciliation', label: <><Landmark /> مغایرت‌گیری بانک</> },
      { value: 'audit', label: <><History /> تاریخچهٔ عملیات</> },
      { value: 'recurring', label: <><Repeat /> تراکنش تکرارشونده</> },
    ]} />} /></Card>

    {(tab === 'accounts' || tab === 'journal') && <div className="grid gap-4 sm:grid-cols-3">
      <MetricCard title="تعداد ثبت‌های روزنامه" value={journalEntries.length} />
      <MetricCard title="گردش بدهکار" value={debitTotal} unit={settings.currency} tone="info" />
      <MetricCard title="کنترل تراز" value={allBalanced && Math.abs(debitTotal - creditTotal) < 0.01 ? 'تراز' : 'نیاز به بررسی'} tone={allBalanced && Math.abs(debitTotal - creditTotal) < 0.01 ? 'success' : 'danger'} rolling={false} />
    </div>}

    {tab === 'accounts' && <Card>
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle>سرفصل حساب‌ها</CardTitle>
          <div className="mt-1 text-xs text-slate-500">ماندهٔ حساب‌ها از ثبت‌های دفتر روزنامه محاسبه می‌شود.</div>
        </div>
      </CardHeader>
      <TableToolbar><FilterSearch value={accountsQuery} onChange={setAccountsQuery} placeholder="جست‌وجوی کد یا نام حساب" /></TableToolbar>
      <RecordTable tableId="accounting-accounts" rows={trialBalance.filter(({ account }) => matching(account.code + ' ' + account.name, accountsQuery))}
        columns={accountColumns} rowId={({ account }) => account.id} minWidth={710} resetKey={accountsQuery}
        onOpenRow={({ account }) => openAccount(account.id)} actions={({ account }) => !account.systemKey &&
          <Button variant="ghost" size="icon" className="text-rose-600" aria-label={'حذف حساب ' + account.name} onClick={async () => {
            if (!await confirmDialog('حساب حذف شود؟', { title: 'حذف حساب', confirmLabel: 'حذف', danger: true })) return;
            const result = await persistOperation(() => deleteAccount(account.id));
            if (!result.ok) notify(result.message || 'حذف حساب انجام نشد.', 'error');
          }}><Trash2 className="size-4" /></Button>} />
    </Card>}

    {tab === 'journal' && <Card>
      <CardHeader><div><CardTitle>دفتر روزنامه</CardTitle><div className="mt-1 text-xs text-slate-500">هر ثبت دارای منبع عملیاتی و کنترل Debit = Credit است.</div></div></CardHeader>
      <DataTable minWidth={1000}>
        <thead><tr><th>تاریخ</th><th>شرح / منبع</th><th>حساب</th><th>بدهکار</th><th>بستانکار</th><th>وضعیت</th></tr></thead>
        <tbody>
          {journalEntries.slice().reverse().flatMap((entry) => {
            const totals = journalTotals(entry);
            return entry.lines.map((line, index) => {
              const account = accounts.find((item) => item.id === line.accountId);
              return <RecordRow key={entry.id + '-' + line.id} onOpen={() => setDetail({ kind: 'journal', id: entry.id })}>
                <td>{index === 0 ? (entry.date === 'ابتدای دوره' ? entry.date : formatPersianDate(entry.date)) : ''}</td>
                <td>{index === 0 ? <div><RecordAction onOpen={() => setDetail({ kind: 'journal', id: entry.id })}>{entry.description}</RecordAction><div className="mt-1 text-xs text-slate-500">{journalSource(entry)}</div></div> : ''}</td>
                <td><RecordAction onOpen={account ? () => setDetail({ kind: 'account', id: account.id }) : undefined}>{account ? account.code + ' — ' + account.name : line.accountId}</RecordAction></td>
                <td className="font-bold text-rose-700">{line.debit ? money(line.debit) : '—'}</td>
                <td className="font-bold text-emerald-700">{line.credit ? money(line.credit) : '—'}</td>
                <td>{index === 0 ? <Badge className={Math.abs(totals.debit - totals.credit) < 0.01 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}>{Math.abs(totals.debit - totals.credit) < 0.01 ? 'تراز' : 'نامتوازن'}</Badge> : ''}</td>
              </RecordRow>;
            });
          })}
          {!journalEntries.length && <EmptyRow cols={6} text="ثبت روزنامه‌ای وجود ندارد." />}
        </tbody>
      </DataTable>
    </Card>}

    {tab === 'statements' && <FinancialStatementsView onOpenJournal={(id) => setDetail({ kind: 'journal', id })} />}
    {tab === 'reconciliation' && <BankReconciliationView onOpenJournal={(id) => setDetail({ kind: 'journal', id })} />}
    {tab === 'audit' && <AccountingAuditView />}
    {tab === 'recurring' && <RecurringTransactionsView creating={creatingRecurring} onClose={() => setCreatingRecurring(false)} />}
    {tab === 'money' && <Card>
      <TableToolbar><FilterSearch value={transactionsQuery} onChange={setTransactionsQuery} placeholder="جست‌وجوی شرح یا مرجع تراکنش" /></TableToolbar>
      <RecordTable tableId="accounting-transactions" rows={moneyTransactions.filter((item) => matching(item.description + ' ' + (item.reference || ''), transactionsQuery))}
        columns={transactionColumns} rowId={(item) => item.id} minWidth={840} resetKey={transactionsQuery}
        emptyText="تراکنشی مطابق جست‌وجو پیدا نشد." onOpenRow={(item) => openMoney(item.id)}
        actions={(item) => item.status === 'final' && <Button variant="danger" size="sm" onClick={() => void voidMoney(item)}><Ban data-icon="inline-start" /> ابطال</Button>} />
    </Card>}

    <RecordDetailsDialog
      open={!!(accountDetail || journalDetail || moneyDetail)}
      onOpenChange={(open) => { if (!open) setDetail(null); }}
      title={accountDetail?.account.name || journalDetail?.description || moneyDetail?.description || 'جزئیات سند'}
      fields={accountDetail ? [
        { label: 'کد حساب', value: accountDetail.account.code },
        { label: 'گروه', value: accountTypeLabel(accountDetail.account.type) },
        { label: 'ماهیت', value: accountDetail.account.normalBalance === 'debit' ? 'بدهکار' : 'بستانکار' },
        { label: 'مانده', value: money(accountDetail.balance) + ' ' + settings.currency },
        { label: 'وضعیت', value: accountDetail.account.active ? 'فعال' : 'غیرفعال' },
      ] : journalDetail ? [
        { label: 'تاریخ', value: formatPersianDate(journalDetail.date) },
        { label: 'سند مبنا', value: journalSource(journalDetail) },
        { label: 'جمع بدهکار', value: money(journalTotals(journalDetail).debit) },
        { label: 'جمع بستانکار', value: money(journalTotals(journalDetail).credit) },
      ] : moneyDetail ? [
        { label: 'تاریخ', value: formatPersianDate(moneyDetail.date) },
        { label: 'مبلغ', value: money(moneyDetail.amount) + ' ' + settings.currency },
        { label: 'مرجع', value: moneyDetail.reference },
        { label: 'وضعیت', value: moneyDetail.status === 'final' ? 'قطعی' : 'باطل' },
        { label: 'ثبت‌های روزنامه', value: moneyJournals.length ? <div className="grid gap-1">{moneyJournals.map((entry) => <RecordAction key={entry.id} onOpen={() => setDetail({ kind: 'journal', id: entry.id })}>{entry.description}</RecordAction>)}</div> : undefined },
        { label: 'پروژه', value: moneyDetail.projectId ? <RecordAction href={buildViewHref('projects', { projectId: moneyDetail.projectId })}>نمایش پروژه</RecordAction> : undefined },
      ] : []}
    >
      {journalDetail && <DataTable>
        <thead><tr><th>حساب</th><th>بدهکار</th><th>بستانکار</th></tr></thead>
        <tbody>{journalDetail.lines.map((line) => {
          const account = accounts.find((item) => item.id === line.accountId);
          return <tr key={line.id}>
            <td><RecordAction onOpen={account ? () => setDetail({ kind: 'account', id: account.id }) : undefined}>{account ? account.code + ' — ' + account.name : line.accountId}</RecordAction></td>
            <td>{money(line.debit)}</td><td>{money(line.credit)}</td>
          </tr>;
        })}</tbody>
      </DataTable>}
    </RecordDetailsDialog>
    <Dialog open={accountOpen} onOpenChange={setAccountOpen}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader><DialogTitle className="text-lg font-black">حساب جدید</DialogTitle><DialogDescription className="text-sm text-slate-500">حساب‌های سیستمی ثابت هستند؛ حساب‌های تکمیلی برای درآمد و هزینه یا توسعه کدینگ قابل تعریف‌اند.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">{submission.error && <p role="alert" className="text-sm text-rose-600 sm:col-span-2">{submission.error}</p>}
          <Field label="کد حساب"><Input value={accountDraft.code} onChange={(event) => setAccountDraft({ ...accountDraft, code: event.target.value })} /></Field>
          <Field label="نام حساب"><Input value={accountDraft.name} onChange={(event) => setAccountDraft({ ...accountDraft, name: event.target.value })} /></Field>
          <Field label="گروه"><Select value={accountDraft.type} onChange={(event) => { const type = event.target.value as AccountType; setAccountDraft({ ...accountDraft, type, settlementKind: type === 'asset' ? accountDraft.settlementKind : undefined, normalBalance: type === 'asset' || type === 'expense' ? 'debit' : 'credit' }); }}><option value="asset">دارایی</option><option value="liability">بدهی</option><option value="equity">حقوق مالکانه</option><option value="revenue">درآمد</option><option value="expense">هزینه</option></Select></Field>
          {accountDraft.type === 'asset' && <Field label="نوع حساب دارایی"><Select value={accountDraft.settlementKind || ''} onChange={(event) => {
            const value = event.target.value;
            setAccountDraft({ ...accountDraft, settlementKind: value === 'bank' || value === 'cash' ? value : undefined, normalBalance: 'debit' });
          }}><option value="">سایر دارایی‌ها</option><option value="bank">حساب بانکی</option><option value="cash">صندوق</option></Select></Field>}
          <Field label="ماهیت"><Select value={accountDraft.normalBalance} onChange={(event) => setAccountDraft({ ...accountDraft, normalBalance: event.target.value as 'debit' | 'credit' })}><option value="debit">بدهکار</option><option value="credit">بستانکار</option></Select></Field>
          <div className="flex justify-end gap-2 sm:col-span-2"><Button variant="outline" onClick={() => setAccountOpen(false)}>انصراف</Button><Button disabled={submission.busy} onClick={() => void saveAccount()}>ذخیره حساب</Button></div>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={moneyOpen} onOpenChange={setMoneyOpen}>
      <DialogContent>
        <AccountingRecoveryNotice /><DialogHeader><DialogTitle className="text-lg font-black">ثبت {moneyLabels[moneyDraft.kind]}</DialogTitle><DialogDescription className="text-sm text-slate-500">ثبت قطعی است؛ برای اصلاح بعدی از ابطال و سند جدید استفاده کنید.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">{submission.error && <p role="alert" className="text-sm text-rose-600 sm:col-span-2">{submission.error}</p>}
          <MoneyTransactionFields value={moneyDraft} onChange={(draft) => setMoneyDraft({ ...moneyDraft, ...draft })} accounts={accounts} currency={settings.currency} disabled={submission.busy} />
          <div className="flex justify-end gap-2 sm:col-span-2"><Button variant="outline" onClick={() => setMoneyOpen(false)}>انصراف</Button><Button disabled={submission.busy || moneyDraft.amount <= 0 || !moneyDraft.description.trim()} onClick={saveMoney}><Scale className="h-4 w-4" /> ثبت قطعی و تراز</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

function blankAccount(): Account {
  return {
    id: uid('acct'),
    code: String(6000 + Math.floor(Math.random() * 900)),
    name: '',
    type: 'expense',
    normalBalance: 'debit',
    active: true,
  };
}

function blankMoney(accounts: Account[]): MoneyTransaction {
  return {
    id: uid('money'),
    kind: 'expense',
    status: 'final',
    date: todayIso(),
    amount: 0,
    settlementAccountId: accounts.find((account) => account.systemKey === 'cash')?.id || '',
    categoryAccountId: accounts.find((account) => account.systemKey === 'general-expense')?.id || '',
    description: '',
    reference: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function accountTypeLabel(type: AccountType) {
  if (type === 'asset') return 'دارایی';
  if (type === 'liability') return 'بدهی';
  if (type === 'equity') return 'حقوق مالکانه';
  if (type === 'revenue') return 'درآمد';
  return 'هزینه';
}


