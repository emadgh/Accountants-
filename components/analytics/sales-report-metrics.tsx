import { MetricCard } from '@/components/ui/metric-card';
import { balanceClosureLabels, balanceClosureTotals } from '@/lib/balance-closures';
import type { AccountAdjustment, BalanceClosureKind } from '@/lib/types';
import { money } from '@/lib/utils';

export function SalesReportMetrics({ sales, saleReturns, purchases, purchaseReturns, cost, count, currency, closures, received }: {
  sales: number; saleReturns: number; purchases: number; purchaseReturns: number; cost: number;
  count: number; currency: string; closures: AccountAdjustment[]; received?: number;
}) {
  const amounts = balanceClosureTotals(closures);
  const profit = sales - saleReturns - cost;
  return <>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <MetricCard title="فروش خالص" value={sales - saleReturns} unit={currency} subtitle={'فروش ' + money(sales) + ' · مرجوعی ' + money(saleReturns)} />
      <MetricCard title="خرید خالص" value={purchases - purchaseReturns} unit={currency} subtitle={'خرید ' + money(purchases) + ' · مرجوعی ' + money(purchaseReturns)} />
      <MetricCard title="بهای تمام‌شده فروش" value={cost} unit={currency} />
      <MetricCard title="سود ناخالص تقریبی" value={profit} unit={currency} subtitle="بر اساس بهای ثبت‌شدهٔ کالا" />
      <MetricCard title="تعداد سند" value={count} />
      {received !== undefined && <MetricCard title="دریافت مؤثر از مشتریان" value={received} unit={currency} subtitle="خالص پس از برگشت چک در بازه" />}
    </div>
    {!!closures.length && <div className="grid gap-3 sm:grid-cols-3">
      {(Object.keys(amounts) as BalanceClosureKind[]).map((kind) =>
        <MetricCard key={kind} title={balanceClosureLabels[kind]} value={amounts[kind]} unit={currency} subtitle="خالص پس از برگشت سند در بازه" />)}
    </div>}
  </>;
}
