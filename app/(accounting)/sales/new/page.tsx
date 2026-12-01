'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { InvoiceEditor } from '@/components/invoice-editor';
import { useAccountingNavigation } from '@/components/accounting-app';
import { buildViewHref, canGoBackInBrowser, invoiceBackLabel, invoiceReturnHref } from '@/components/app-routes';

export default function NewSalePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const navigation = useAccountingNavigation();
  const invoiceId = searchParams.get('invoiceId');
  const projectId = searchParams.get('projectId');
  const milestoneId = searchParams.get('milestoneId');
  const customerId = searchParams.get('customerId');
  const mode = invoiceId && searchParams.get('mode') !== 'edit' ? 'view' : 'edit';
  const returnTo = invoiceReturnHref(searchParams.get('returnTo'));

  return (
    <InvoiceEditor
      key={`sale:${invoiceId || 'new'}:${projectId || ''}:${milestoneId || ''}:${customerId || ''}`}
      kind="sale"
      invoiceId={invoiceId}
      projectId={projectId}
      milestoneId={milestoneId}
      customerId={customerId}
      mode={mode}
      returnTo={returnTo}
      backLabel={invoiceBackLabel(returnTo)}
      onRequestEdit={() => { if (invoiceId) navigation.editInvoice(invoiceId, 'sale'); }}
      onBack={() => {
        if (returnTo) router.replace(returnTo);
        else if (canGoBackInBrowser()) router.back();
        else router.replace(buildViewHref('sales'));
      }}
    />
  );
}
