'use client';
import { useShallow } from 'zustand/react/shallow';

import { useEffect, useRef, useState } from 'react';
import { AppNavbarContent } from '@/components/app-navbar';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Database,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAccountingStore } from '@/lib/store';
import type { AccountingData } from '@/lib/types';
import { parseAccountingBackupFile, type AccountingBackupPreview } from '@/lib/backup';
import {
  createAccountingSnapshot,
  deleteAccountingSnapshot,
  getAccountingStorageInfo,
  importAccountingData,
  listAccountingSnapshots,
  restoreAccountingSnapshot,
  downloadAccountingArchive,
  importAccountingArchive,
  type AccountingSnapshotMeta,
} from '@/lib/storage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { MetricCard } from '@/components/ui/metric-card';
import { Panel } from '@/components/ui/panel';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { confirmDialog, notify } from '@/lib/feedback';
import { Alert, AlertDescription } from '@/components/ui/alert';

type ImportCandidate = {
  data: AccountingData;
  preview: AccountingBackupPreview;
  filename: string;
  file: File;
  packaged: boolean;
};

function formatBytes(value: number) {
  if (value < 1024) return value + ' B';
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
  return (value / (1024 * 1024)).toFixed(1) + ' MB';
}

function reasonLabel(reason: AccountingSnapshotMeta['reason']) {
  if (reason === 'auto') return 'خودکار';
  if (reason === 'manual') return 'دستی';
  if (reason === 'before-import') return 'قبل از Import';
  if (reason === 'before-restore') return 'قبل از Restore';
  if (reason === 'before-clear') return 'قبل از پاک‌سازی';
  if (reason === 'migration') return 'قبل از مهاجرت';
  return 'مهاجرت';
}

export function StorageBackupPanel({ subtitle }: { subtitle: string }) {
  const store = useAccountingStore(useShallow((state) => ({ replaceAll: state.replaceAll })));
  const fileRef = useRef<HTMLInputElement>(null);
  const [snapshots, setSnapshots] = useState<AccountingSnapshotMeta[]>([]);
  const [storageInfo, setStorageInfo] = useState<{ backend: string; payloadSize: number; snapshotCount: number; schemaVersion: number } | null>(null);
  const [candidate, setCandidate] = useState<ImportCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const refresh = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [items, info] = await Promise.all([listAccountingSnapshots(), getAccountingStorageInfo()]);
      setSnapshots(items);
      setStorageInfo(info);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'خواندن نسخه‌های پشتیبان انجام نشد.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const exportData = async () => {
    setBusy(true);
    try {
      const blob = await downloadAccountingArchive();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'accountants-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'دریافت نسخهٔ پشتیبان انجام نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectImportFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await parseAccountingBackupFile(file);
      setCandidate({ ...parsed, filename: file.name, file });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'فایل پشتیبان معتبر نیست.', 'error');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!candidate) return;
    setBusy(true);
    try {
      if (candidate.packaged) await importAccountingArchive(candidate.file);
      else await importAccountingData(candidate.data);
      store.replaceAll(candidate.data);
      setCandidate(null);
      notify('پشتیبان بازیابی شد. نسخه قبل از Import در Snapshotهای محلی نگهداری شد.', 'success');
      window.setTimeout(() => void refresh(), 200);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'بازیابی پشتیبان انجام نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const createSnapshot = async () => {
    setBusy(true);
    try {
      const id = await createAccountingSnapshot('manual');
      if (!id) {
        notify('Snapshot در فایل دیتابیس در دسترس نیست.', 'warning');
        return;
      }
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'ثبت نسخهٔ پشتیبان انجام نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const restoreSnapshot = async (snapshot: AccountingSnapshotMeta) => {
    if (!(await confirmDialog('Snapshot انتخاب‌شده جایگزین داده فعلی شود؟ قبل از Restore یک Snapshot از وضعیت فعلی ساخته می‌شود.', { title: 'Restore Snapshot', confirmLabel: 'Restore', danger: true }))) return;
    setBusy(true);
    try {
      await restoreAccountingSnapshot(snapshot.id);
      window.location.reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Restore انجام نشد.', 'error');
      setBusy(false);
    }
  };

  const removeSnapshot = async (snapshot: AccountingSnapshotMeta) => {
    if (!(await confirmDialog('این Snapshot محلی حذف شود؟', { title: 'حذف Snapshot', confirmLabel: 'حذف', danger: true }))) return;
    setBusy(true);
    try {
      await deleteAccountingSnapshot(snapshot.id);
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'حذف نسخهٔ پشتیبان انجام نشد.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const columns: RecordColumn<AccountingSnapshotMeta>[] = [
    { id: 'time', title: 'زمان ثبت', sortValue: (item) => item.createdAt,
      cell: (item) => new Date(item.createdAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }) },
    { id: 'reason', title: 'دلیل ثبت', cell: (item) => <Badge>{reasonLabel(item.reason)}</Badge> },
    { id: 'format', title: 'محتوا', cell: (item) => <Badge className={item.format === 'full' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}>{item.format === 'full' ? 'داده و پیوست' : 'فقط داده'}</Badge> },
    { id: 'size', title: 'حجم', sortValue: (item) => item.size, cell: (item) => <bdi>{formatBytes(item.size)}</bdi> },
  ];
  return <>
    <AppNavbarContent title="تنظیمات" subtitle={subtitle} actions={<>
      <Button disabled={busy} onClick={() => void exportData()}><ArrowDownToLine data-icon="inline-start" /> دانلود پشتیبان</Button>
      <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}><ArrowUpFromLine data-icon="inline-start" /> انتخاب فایل بازیابی</Button>
    </>} />
    <input ref={fileRef} type="file" className="hidden" accept="application/json,.json,application/zip,.zip" onChange={(event) => void selectImportFile(event.target.files?.[0])} />
    <div className="grid gap-3 sm:grid-cols-3">
      <MetricCard size="sm" title="ذخیره‌سازی" value={storageInfo ? 'SQLite' : '—'} icon={Database} rolling={false} tone="info"
        footer={storageInfo && <bdi className="break-all">{storageInfo.backend}</bdi>} />
      <MetricCard size="sm" title="نسخهٔ ساختار داده" value={storageInfo ? `v${storageInfo.schemaVersion}` : '—'} rolling={false} />
      <MetricCard size="sm" title="حجم پایگاه داده" value={storageInfo ? formatBytes(storageInfo.payloadSize) : '—'} rolling={false} tone="purple" />
    </div>
    {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}
    <Card>
      <CardHeader className="flex-wrap">
        <div><CardTitle>نسخه‌های ذخیره‌شده روی سرور</CardTitle>
          <CardDescription>پیش از تغییر داده، سامانه حداکثر هر ۶ ساعت یک نسخهٔ خودکار می‌سازد و تا ۱۵ نسخه نگه می‌دارد.</CardDescription></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="icon" disabled={busy || loading} onClick={() => void refresh()} aria-label="به‌روزرسانی فهرست پشتیبان"><RefreshCw /></Button>
          <Button size="sm" disabled={busy || loading} onClick={() => void createSnapshot()}><HardDriveDownload data-icon="inline-start" /> ثبت نسخه روی سرور</Button>
        </div>
      </CardHeader>
      <RecordTable tableId="backup-snapshots" rows={snapshots} rowId={(item) => item.id} columns={columns} loading={loading} minWidth={560}
        emptyText={loadError ? 'فهرست نسخه‌های پشتیبان در دسترس نیست.' : 'هنوز نسخه‌ای روی سرور ثبت نشده است.'}
        actions={(snapshot) => <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void restoreSnapshot(snapshot)}><RotateCcw data-icon="inline-start" /> بازیابی</Button>
          <Button variant="ghost" size="icon" className="text-rose-600" disabled={busy} onClick={() => void removeSnapshot(snapshot)} aria-label="حذف نسخهٔ پشتیبان"><Trash2 /></Button>
        </>} />
    </Card>

    <Dialog open={!!candidate} onOpenChange={(open) => !open && !busy && setCandidate(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-black"><ShieldCheck className="h-5 w-5 text-emerald-600" /> Preview بازیابی Backup</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">قبل از جایگزینی داده‌ها، محتوا و نسخه فایل بررسی شده است. وضعیت فعلی نیز Snapshot می‌شود.</DialogDescription>
        </DialogHeader>
        {candidate && <div className="space-y-4">
          <Panel variant="subtle" padding="sm">
            <div className="font-black">{candidate.filename}</div>
            <div className="mt-1 text-xs text-slate-500">{candidate.preview.source === 'legacy' ? 'Backup قدیمی' : 'Backup نسخه‌دار'} · Schema v{candidate.preview.schemaVersion || 0}{candidate.preview.checksumVerified === true ? ' · Checksum تایید شد' : ''}</div>
          </Panel>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[['مشتری', candidate.preview.customers], ['کالا/خدمت', candidate.preview.products], ['فاکتور', candidate.preview.invoices], ['پیش‌فاکتور', candidate.preview.quotes], ['پروژه', candidate.preview.projects], ['پیوست', candidate.preview.attachments], ['پرداخت', candidate.preview.payments], ['پروفایل', candidate.preview.businessProfiles]].map(([label, value]) => <MetricCard key={String(label)} size="sm" title={String(label)} value={Number(value)} align="center" />)}
          </div>
          {!!candidate.preview.warnings.length && <Alert className="rounded-xl border-amber-200 bg-amber-50 text-xs leading-6 text-amber-800 [&>svg]:text-amber-700"><AlertDescription className="text-xs leading-6">{candidate.preview.warnings.map((warning) => <div key={warning}>• {warning}</div>)}</AlertDescription></Alert>}
          {!!candidate.preview.blockingIssues.length && <Alert variant="destructive"><AlertDescription>
            <p>برای بازیابی، این مقادیر را در دادهٔ مبدأ بررسی کنید و دوباره خروجی بگیرید.</p>
            <ul className="list-disc ps-4">{candidate.preview.blockingIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
          </AlertDescription></Alert>}
          <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setCandidate(null)}>انصراف</Button><Button disabled={busy || candidate.preview.blockingIssues.length > 0} onClick={() => void confirmImport()}><RotateCcw className="h-4 w-4" /> تایید و بازیابی</Button></div>
        </div>}
      </DialogContent>
    </Dialog>
  </>;
}
