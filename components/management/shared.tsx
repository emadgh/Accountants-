'use client';


import { Badge } from '@/components/ui/badge';
import type { CheckRecord, Quote, StockMovement } from '@/lib/types';


export function InvoiceStatus({ status }: { status: string }) {
  const x: Record<string, [string, string]> = { draft: ['پیش‌نویس', 'bg-slate-100 text-slate-600'], final: ['قطعی', 'bg-sky-50 text-sky-700'], partial: ['بخشی تسویه', 'bg-amber-50 text-amber-700'], settled: ['تسویه‌شده', 'bg-emerald-50 text-emerald-700'], void: ['باطل', 'bg-rose-50 text-rose-700'] };
  const [label, cls] = x[status] || [status, '']; return <Badge className={cls}>{label}</Badge>;
}

export const quoteStatusLabels: Record<Quote['status'], string> = {
  draft: 'پیش‌نویس', issued: 'ارسال‌شده', accepted: 'پذیرفته‌شده', rejected: 'ردشده',
  converted: 'تبدیل‌شده', cancelled: 'لغوشده', expired: 'منقضی‌شده',
};

const quoteTones: Record<Quote['status'], string> = {
  draft: 'bg-slate-100 text-slate-700', issued: 'bg-sky-50 text-sky-700', accepted: 'bg-emerald-50 text-emerald-700',
  rejected: 'bg-rose-50 text-rose-700', converted: 'bg-violet-50 text-violet-700',
  cancelled: 'bg-rose-50 text-rose-700', expired: 'bg-amber-50 text-amber-700',
};

export function QuoteStatus({ status }: { status: Quote['status'] }) {
  return <Badge className={quoteTones[status]}>{quoteStatusLabels[status]}</Badge>;
}
export function ReturnProgressBadge({ returned, total }: { returned: number; total: number }) {
  if (returned <= 0) return null;
  if (returned >= total - 0.0001) return <Badge className="bg-violet-50 text-violet-700">مرجوع کامل</Badge>;
  return <Badge className="bg-orange-50 text-orange-700">مرجوع جزئی</Badge>;
}


export function LedgerStatus({ status, effective, kind, creditClosure = false }: { status?: string; effective: boolean; kind: string; creditClosure?: boolean }) {
  if (kind === 'opening') return <Badge>اول دوره</Badge>;
  if (kind === 'adjustment') return <Badge className="bg-violet-50 text-violet-700">اصلاحیه</Badge>;
  if (kind === 'balance-closure') return <Badge className="bg-violet-50 text-violet-700">{creditClosure ? 'بستن بستانکاری' : 'بستن مانده'}</Badge>;
  if (kind === 'void') return <Badge className="bg-rose-50 text-rose-700">باطل</Badge>;
  if (status === 'pending') return <Badge className="bg-amber-50 text-amber-700">در انتظار</Badge>;
  if (status === 'bounced') return <Badge className="bg-rose-50 text-rose-700">برگشتی</Badge>;
  if (status === 'cleared') return <Badge className="bg-emerald-50 text-emerald-700">وصول / پاس</Badge>;
  return effective ? <Badge className="bg-emerald-50 text-emerald-700">موثر</Badge> : <Badge>اطلاعاتی</Badge>;
}

export function stockMovementLabel(movement: StockMovement) {
  if (movement.action === 'project-consumption') return 'مصرف در پروژه';
  if (movement.action === 'project-material-return') return 'برگشت مصالح پروژه';
  if (movement.type === 'opening') return movement.action === 'product-opening' ? 'موجودی اولیه کالا' : 'مانده انتقالی';
  if (movement.type === 'purchase') return movement.action === 'revision' ? 'خرید - Revision' : 'ورود از خرید';
  if (movement.type === 'sale') return movement.action === 'revision' ? 'فروش - Revision' : 'خروج از فروش';
  if (movement.type === 'sale-return') return 'ورود از مرجوعی فروش';
  if (movement.type === 'purchase-return') return 'خروج از مرجوعی خرید';
  if (movement.type === 'adjustment') return movement.action === 'count' ? 'اختلاف شمارش انبار' : 'اصلاح موجودی';
  return movement.action === 'void-reversal' ? 'برگشت بابت ابطال' : 'برگشت نسخه قبلی';
}

export function CheckStatus({ status }: { status: CheckRecord['status'] }) { return status === 'cleared' ? <Badge className="bg-emerald-50 text-emerald-700">وصول شده</Badge> : status === 'bounced' ? <Badge className="bg-rose-50 text-rose-700">برگشتی</Badge> : <Badge className="bg-amber-50 text-amber-700">در انتظار</Badge>; }

