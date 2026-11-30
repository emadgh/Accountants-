import { invoiceViewHref } from '@/components/app-routes';
import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import { RecordAction } from '@/components/ui/record-row';
import { allocatedPaymentAmount, PAYMENT_EPSILON, paymentAllocations } from '@/lib/payment-allocations';
import type { Invoice, Payment } from '@/lib/types';
import { money } from '@/lib/utils';

export function PaymentAllocationLinks({ payment, invoices, currency, showHistory = false }: {
  payment: Payment;
  invoices: readonly Invoice[];
  currency: string;
  showHistory?: boolean;
}) {
  const allocations = paymentAllocations(payment);
  if (!allocations.length) return null;
  const remainder = payment.amount - allocatedPaymentAmount(allocations);
  return <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
    {allocations.map(({ invoiceId, amount }) => {
      const invoice = invoices.find((item) => item.id === invoiceId);
      return invoice && <span key={invoiceId} className="inline-flex items-center gap-1 whitespace-nowrap">
        <RecordAction href={invoiceViewHref(invoice.id, invoice.kind)} label={'فاکتور ' + invoice.number}>{invoice.number}</RecordAction>
        <span>· {money(amount, 4)} {currency}</span>
        {showHistory && <InvoicePaymentHistoryButton invoiceId={invoice.id} />}
      </span>;
    })}
    {remainder > PAYMENT_EPSILON && <span className="text-slate-600">تخصیص‌نیافته {money(remainder, 4)} {currency}</span>}
  </div>;
}
