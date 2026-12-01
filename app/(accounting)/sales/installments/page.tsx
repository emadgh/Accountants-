'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { InvoiceInstallments } from '@/components/invoice-installments';
import { buildViewHref, invoiceReturnHref, withInvoiceReturn } from '@/components/app-routes';

export default function SaleInstallmentsPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const invoiceId = searchParams.get('invoiceId');
  const installmentId = searchParams.get('installmentId');
  const invoiceMode = searchParams.get('returnMode') === 'edit' ? 'edit' : 'view';
  const fromReceivables = searchParams.get('from') === 'receivables';
  const filter = searchParams.get('filter');
  const returnTo = invoiceReturnHref(searchParams.get('returnTo'));
  const receivablesPath = buildViewHref('receivables');
  const receivablesHref = returnTo?.split('?')[0] === receivablesPath ? returnTo
    : filter === 'overdue' || filter === 'upcoming' || filter === 'undated' ? receivablesPath + '?filter=' + filter : receivablesPath;
  const fromDashboard = searchParams.get('from') === 'dashboard';
  const backHref = fromDashboard ? '/' : fromReceivables ? receivablesHref : invoiceId
    ? withInvoiceReturn(buildViewHref('sale-new', { invoiceId, invoiceMode }), searchParams.get('returnTo') || '')
    : buildViewHref('sales');
  const backLabel = fromDashboard ? 'بازگشت به داشبورد' : fromReceivables ? 'بازگشت به مطالبات' : invoiceId ? 'بازگشت به فاکتور' : 'بازگشت به فهرست فاکتورها';
  return <InvoiceInstallments invoiceId={invoiceId} installmentId={installmentId} backLabel={backLabel} onBack={() => router.replace(backHref)} />;
}
