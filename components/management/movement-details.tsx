'use client';

import { RecordDetailsDialog } from '@/components/ui/record-details-dialog';
import { formatPersianDate } from '@/lib/standards';
import type { CustomerLedgerEntry, StockMovement } from '@/lib/types';
import { money } from '@/lib/utils';
import { stockMovementLabel } from './shared';

export function StockMovementDetails({ movement, currency, onClose }: {
  movement: StockMovement | null;
  currency: string;
  onClose: () => void;
}) {
  return <RecordDetailsDialog
    open={!!movement}
    onOpenChange={(open) => { if (!open) onClose(); }}
    title={movement ? stockMovementLabel(movement) : 'گردش انبار'}
    description={movement?.note || undefined}
    fields={movement ? [
      { label: 'تاریخ', value: formatPersianDate(movement.date) },
      { label: 'مرجع', value: movement.sourceReference },
      { label: 'تغییر موجودی', value: money(movement.quantity) },
      { label: 'مانده', value: money(movement.balanceAfter) },
      { label: 'بهای واحد', value: money(movement.unitCost) + ' ' + currency },
      { label: 'میانگین پس از حرکت', value: money(movement.averageCostAfter) + ' ' + currency },
    ] : []}
  />;
}

export function LedgerEntryDetails({ entry, currency, onClose }: {
  entry: CustomerLedgerEntry | null;
  currency: string;
  onClose: () => void;
}) {
  return <RecordDetailsDialog
    open={!!entry}
    onOpenChange={(open) => { if (!open) onClose(); }}
    title={entry?.title || 'گردش طرف حساب'}
    description={entry?.note || undefined}
    fields={entry ? [
      { label: 'تاریخ', value: formatPersianDate(entry.date) },
      { label: 'مرجع', value: entry.reference },
      { label: 'بدهکار', value: money(entry.debit) + ' ' + currency },
      { label: 'بستانکار', value: money(entry.credit) + ' ' + currency },
      { label: 'مانده', value: money(entry.balance) + ' ' + currency },
    ] : []}
  />;
}
