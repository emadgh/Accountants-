'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { InvoiceEditor } from '@/components/invoice-editor';
import { useAccountingNavigation } from '@/components/accounting-app';
import { buildViewHref, canGoBackInBrowser, invoiceBackLabel, invoiceReturnHref } from '@/components/app-routes';

export default function NewPurchasePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const navigation = useAccountingNavigation();
  const invoiceId = searchParams.get('invoiceId');
  const projectId = searchParams.get('projectId');
  const customerId = searchParams.get('customerId');
  const mode = invoiceId && searchParams.get('mode') !== 'edit' ? 'view' : 'edit';
  const returnTo = invoiceReturnHref(searchParams.get('returnTo'));

  return (
    <InvoiceEditor
      key={`purchase:${invoiceId || 'new'}:${projectId || ''}:${customerId || ''}`}
      kind="purchase"
      invoiceId={invoiceId}
      projectId={projectId}
      customerId={customerId}
      mode={mode}
      returnTo={returnTo}
      backLabel={invoiceBackLabel(returnTo)}
      onRequestEdit={() => { if (invoiceId) navigation.editInvoice(invoiceId, 'purchase'); }}
      onBack={() => {
        if (returnTo) router.replace(returnTo);
        else if (canGoBackInBrowser()) router.back();
        else router.replace(buildViewHref('purchases'));
      }}
    />
  );
}
