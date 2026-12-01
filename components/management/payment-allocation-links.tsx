import { buildViewHref, invoiceViewHref } from '@/components/app-routes';
import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import { RecordAction } from '@/components/ui/record-row';
import { allocatedAmountForPayment, PAYMENT_EPSILON, paymentAllocations } from '@/lib/payment-allocations';
import type { Invoice, Payment } from '@/lib/types';
import { money } from '@/lib/utils';

export function PaymentAllocationLinks({ payment, invoices, currency, closedCredit = 0 }: {
  payment: Payment;
  invoices: readonly Invoice[];
  currency: string;
  closedCredit?: number;
}) {
  const allocations = paymentAllocations(payment);
  if (!allocations.length && !payment.openingAllocation && !closedCredit) return null;
  const remainder = payment.amount - allocatedAmountForPayment(payment) - closedCredit;
  const ledgerHref = buildViewHref('ledger', { customerId: payment.customerId });
  const targets = [
    ...allocations.map(({ invoiceId, amount }) => {
      const invoice = invoices.find((item) => item.id === invoiceId);
      return { id: 'invoice:' + invoiceId, amount, label: invoice ? <>فاکتور <bdi>{invoice.number}</bdi></> : 'فاکتور مرتبط',
        href: invoice ? invoiceViewHref(invoice.id, invoice.kind) : undefined, historyId: invoice?.id };
    }),
    ...(payment.openingAllocation ? [{ id: 'opening', amount: payment.openingAllocation, label: 'ماندهٔ اول دوره', href: ledgerHref, historyId: undefined }] : []),
    ...(closedCredit > 0 ? [{ id: 'credit', amount: closedCredit, label: 'بستن بستانکاری', href: ledgerHref, historyId: undefined }] : []),
  ];
  return <div className="grid gap-1 text-xs">
    <ul className="max-h-56 divide-y divide-slate-200 overflow-y-auto">
      {targets.map(({ id, amount, label, href, historyId }) => <li key={id} className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1">
        <RecordAction href={href}>{label}</RecordAction>
        <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
          <span><bdi>{money(amount, 4)}</bdi> {currency}</span>
          {historyId && <InvoicePaymentHistoryButton invoiceId={historyId} />}
        </span>
      </li>)}
    </ul>
    {remainder > PAYMENT_EPSILON && <span className="text-amber-800">تخصیص‌نیافته <bdi>{money(remainder, 4)}</bdi> {currency}</span>}
  </div>;
}
