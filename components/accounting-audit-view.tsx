'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyRow } from '@/components/ui/data-table';
import type { AuditEntry } from '@/lib/persistence/command-audit';

const actionLabels: Record<string, string> = {
  finalizeInvoice: 'قطعی کردن فاکتور',
  finalizeInvoiceWithPayment: 'فروش سریع',
  reviseInvoice: 'اصلاح فاکتور',
  voidInvoice: 'ابطال فاکتور',
  addPayment: 'ثبت دریافت یا پرداخت',
  allocatePayment: 'تخصیص دریافت یا پرداخت',
  finalizeReturn: 'قطعی کردن مرجوعی',
  refundReturn: 'ثبت استرداد مرجوعی',
  applyReturnCredit: 'تخصیص اعتبار مرجوعی',
  addMoneyTransaction: 'ثبت گردش مالی',
  voidMoneyTransaction: 'ابطال گردش مالی',
  reconcileBank: 'ثبت مغایرت‌گیری بانک',
  reverseBankReconciliation: 'لغو مغایرت‌گیری',
  setFinancialPeriodLock: 'تغییر قفل دوره',
  addRecurringTransaction: 'ساخت الگوی تراکنش',
  pauseRecurringTransaction: 'تغییر وضعیت الگو',
  postRecurringTransaction: 'ثبت نوبت تراکنش',
  closeRegister: 'بستن روز صندوق',
  reverseRegisterClosing: 'لغو بستن روز صندوق',
  'settings.update': 'تغییر تنظیمات',
  'attachments.upsert': 'ذخیرهٔ پیوست',
  'import.json': 'ورود داده',
  'import.zip': 'ورود بستهٔ پشتیبان',
  'snapshot.restore': 'بازیابی نسخهٔ پشتیبان',
  'database.clear': 'پاک‌سازی داده',
};

const dateTime = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });

export function AccountingAuditView() {
  const [before, setBefore] = useState<number | null>(null);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch('/api/accounting-data?audit=1' + (before ? `&before=${before}` : ''), { signal: controller.signal, cache: 'no-store' });
        const payload = await response.json() as { entries: AuditEntry[]; next: number | null; error?: string };
        if (!response.ok) throw new Error(payload.error || 'خواندن تاریخچه انجام نشد.');
        setEntries((current) => before ? [...current, ...payload.entries] : payload.entries);
        setNext(payload.next);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'خواندن تاریخچه انجام نشد.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [before]);

  return <section className="space-y-3">
    <DataTable>
      <thead><tr><th>زمان ثبت</th><th>کاربر</th><th>عملیات</th><th>بازنگری</th></tr></thead>
      <tbody>
      {entries.map((entry) => <tr key={entry.revision}>
        <td className="whitespace-nowrap">{dateTime.format(new Date(entry.createdAt))}</td>
        <td>{entry.actor}</td>
        <td><ul className="space-y-1">{entry.actions.map((action, index) => <li key={index}>
          {actionLabels[action.name] || <bdi>{action.name}</bdi>}
          {action.recordId && <> · <bdi className="break-all text-slate-500">{action.recordId}</bdi></>}
        </li>)}</ul></td>
        <td>{entry.revision.toLocaleString('fa-IR')}</td>
      </tr>)}
      {!entries.length && <EmptyRow cols={4} text={loading ? 'در حال خواندن تاریخچه…' : error || 'هنوز عملیاتی در تاریخچه ثبت نشده است.'} />}
      </tbody>
    </DataTable>
    {!!entries.length && error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {next !== null && <Button variant="outline" disabled={loading} onClick={() => { setError(''); setLoading(true); setBefore(next); }}>عملیات قدیمی‌تر</Button>}
  </section>;
}
