'use client';

import { CustomerLedgerView } from '@/components/management-views';
import { useAccountingNavigation } from '@/components/accounting-app';

export default function LedgerPage() {
  const navigation = useAccountingNavigation();
  return (
    <CustomerLedgerView
      onOpenInvoice={navigation.viewInvoice}
    />
  );
}
