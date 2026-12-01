import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Panel } from '@/components/ui/panel';
import { UnsavedChangesBadge } from '@/components/ui/unsaved-changes';
import styles from './invoice-tools.module.css';

export function InvoiceToolsPanel({ number, status, unsaved, saved, groups, children }: {
  number: string; status: string; unsaved: boolean; saved: boolean; groups: ReactNode; children: ReactNode;
}) {
  return <Panel padding="sm" className="invoice-editor-tools screen-only mx-auto w-full max-w-[210mm]" spotlight={false}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
      <div>
        <div className="text-sm font-black text-slate-900">ابزارهای فاکتور</div>
        <div className="text-xs text-slate-500">شماره {number || 'جدید'} · {status}</div>
      </div>
      <UnsavedChangesBadge visible={unsaved} />
      {saved && <span className="flex items-center gap-1 text-xs font-bold text-emerald-600"><CheckCircle2 className="h-4 w-4" /> ذخیره شد</span>}
    </div>
    <div className={'invoice-tool-actions mt-3 ' + styles.groups}>{groups}</div>
    {children}
  </Panel>;
}
