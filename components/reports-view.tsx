'use client';
import { CustomerOptions } from '@/components/ui/customer-options';
import { LedgerEntryDetails, StockMovementDetails } from '@/components/management/movement-details';
import { RecordAction, RecordRow } from '@/components/ui/record-row';
import { buildViewHref, invoiceViewHref, ledgerSourceHref, stockSourceHref, withInvoiceReturn } from '@/components/app-routes';
import { asOfInventory, before, customerReceiptEvents, daysAgoIso, inRange, invoiceAmountForProduct, movementLabel, movementSortKey, normalizedDate, productNames, returnAmountForProduct, returnLineNet } from '@/lib/domain/report-calculations';
import { recordsById } from '@/lib/domain/indexes';
import { useShallow } from 'zustand/react/shallow';

import { DataTable, EmptyRow } from '@/components/ui/data-table';
import { SalesReportMetrics } from '@/components/analytics/sales-report-metrics';

import { BalancesChart, CardexStockChart, DueChecksChart, InventoryValueChart, LedgerBalanceChart, SalesPurchaseTrendChart } from '@/components/analytics/charts';
import { AppNavbarContent } from '@/components/app-navbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FilterChoices, FilterDate, FilterDateRange, FilterSelect, TableToolbar } from '@/components/ui/table-toolbar';
import { Field } from '@/components/ui/field';
import { MetricCard } from '@/components/ui/metric-card';
import { buildTimeSeries } from '@/lib/chart-data';
import { downloadCsv, downloadExcel, type ExportCell } from '@/lib/report-export';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { CustomerLedgerEntry, InvoiceKind, StockMovement } from '@/lib/types';
import { buildCustomerLedger, invoiceLineNet, money } from '@/lib/utils';
import {
  Archive,
  BookOpen,
  Boxes,
  CalendarClock,
  FileDown,
  FileSpreadsheet,
  FileText,
  Package,
  Printer,
  ReceiptText,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useUrlValue } from '@/hooks/use-url-value';

const tabs = [
  { value: 'sales', label: 'فروش / خرید', icon: TrendingUp },
  { value: 'product-sales', label: 'فروش به تفکیک کالا و خدمت', icon: Package },
  { value: 'receipts', label: 'دریافتی مشتریان', icon: ReceiptText },
  { value: 'balances', label: 'بدهکار / بستانکار', icon: Users },
  { value: 'checks', label: 'چک‌ها', icon: CalendarClock },
  { value: 'inventory', label: 'موجودی', icon: Boxes },
  { value: 'ledger', label: 'دفتر طرف حساب', icon: BookOpen },
  { value: 'cardex', label: 'کاردکس کالا', icon: Archive },
] as const;
type ReportTab = typeof tabs[number]['value'];


export function ReportsView({ onOpenInvoice, onOpenCheck }: {
  onOpenInvoice?: (invoiceId: string, kind: InvoiceKind) => void;
  onOpenCheck?: (checkId: string) => void;
}) {
  const { customers,
    products,
    invoices,
    returns,
    payments,
    checks,
    adjustments,
    stockMovements,
    settings, } = useAccountingStore(useShallow((state) => ({ customers: state.customers, products: state.products, invoices: state.invoices, returns: state.returns, payments: state.payments, checks: state.checks, adjustments: state.adjustments, stockMovements: state.stockMovements, settings: state.settings })));

  const [tab, setTab] = useUrlValue<ReportTab>('tab', 'sales', (value) => tabs.find((entry) => entry.value === value)?.value ?? 'sales');
  const query = useSearchParams().toString();
  const sourceReport = '/reports' + (query ? '?' + query : '');
  const [entryDetail, setEntryDetail] = useState<CustomerLedgerEntry | null>(null);
  const [movementDetail, setMovementDetail] = useState<StockMovement | null>(null);
  const [reportFrom, setFromDate] = useUrlValue<string>('from', daysAgoIso(30));
  const [reportTo, setToDate] = useUrlValue<string>('to', todayIso());
  const [receiptFrom, setReceiptFrom] = useUrlValue<string>('receiptFrom', '');
  const [receiptTo, setReceiptTo] = useUrlValue<string>('receiptTo', todayIso());
  const [receiptDetailId, setReceiptDetailId] = useState('');
  const fromDate = tab === 'receipts' ? receiptFrom : reportFrom;
  const toDate = tab === 'receipts' ? receiptTo : reportTo;
  const [customerId, setCustomerId] = useUrlValue<string>('customerId', '');
  const [productId, setProductId] = useUrlValue<string>('productId', '');
  const [documentKind, setDocumentKind] = useUrlValue<'all' | 'sale' | 'purchase'>('kind', 'all', (value) => value === 'sale' || value === 'purchase' ? value : 'all');
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useUrlValue<string>('ledgerCustomerId', customers.find((item) => item.status !== 'archived')?.id ?? customers[0]?.id ?? '');
  const [selectedCardexProductId, setSelectedCardexProductId] = useUrlValue<string>('cardexProductId', products.find((item) => item.kind === 'product')?.id || '');

  const postedInvoices = useMemo(
    () => invoices.filter((invoice) => invoice.status !== 'draft' && invoice.status !== 'void'),
    [invoices]
  );
  const finalizedReturns = useMemo(
    () => returns.filter((document) => document.status === 'final'),
    [returns]
  );

  const filteredInvoices = useMemo(() => postedInvoices.filter((invoice) => {
    if (!inRange(invoice.date, fromDate, toDate)) return false;
    if (documentKind !== 'all' && invoice.kind !== documentKind) return false;
    if (customerId && invoice.customerId !== customerId) return false;
    if (productId && !invoice.items.some((item) => item.productId === productId)) return false;
    return true;
  }), [postedInvoices, fromDate, toDate, documentKind, customerId, productId]);

  const filteredReturns = useMemo(() => finalizedReturns.filter((document) => {
    if (!inRange(document.date, fromDate, toDate)) return false;
    if (documentKind === 'sale' && document.kind !== 'sale-return') return false;
    if (documentKind === 'purchase' && document.kind !== 'purchase-return') return false;
    if (customerId && document.customerId !== customerId) return false;
    if (productId && !document.items.some((item) => item.productId === productId)) return false;
    return true;
  }), [finalizedReturns, fromDate, toDate, documentKind, customerId, productId]);

  const invoiceById = useMemo(() => recordsById(invoices), [invoices]);
  const salesInvoices = filteredInvoices.filter((invoice) => invoice.kind === 'sale');
  const receiptEvents = useMemo(() => customerReceiptEvents(payments, checks, fromDate, toDate), [payments, checks, fromDate, toDate]);
  const received = [...receiptEvents].reduce((total, [id, events]) =>
    !customerId || id === customerId ? events.reduce((sum, event) => sum + event.amount, total) : total, 0);
  const purchaseInvoices = filteredInvoices.filter((invoice) => invoice.kind === 'purchase');
  const saleReturns = filteredReturns.filter((document) => document.kind === 'sale-return');
  const purchaseReturns = filteredReturns.filter((document) => document.kind === 'purchase-return');

  const grossSales = salesInvoices.reduce((sum, invoice) => sum + invoiceAmountForProduct(invoice, productId), 0);
  const grossPurchases = purchaseInvoices.reduce((sum, invoice) => sum + invoiceAmountForProduct(invoice, productId), 0);
  const saleReturnTotal = saleReturns.reduce((sum, document) => sum + returnAmountForProduct(document, productId, invoiceById.get(document.originalInvoiceId)), 0);
  const purchaseReturnTotal = purchaseReturns.reduce((sum, document) => sum + returnAmountForProduct(document, productId, invoiceById.get(document.originalInvoiceId)), 0);

  const selectedSaleIds = new Set(salesInvoices.map((invoice) => invoice.id));
  const selectedSaleReturnIds = new Set(saleReturns.map((document) => document.id));
  const saleCost = stockMovements
    .filter((movement) => movement.sourceType === 'invoice' && selectedSaleIds.has(movement.sourceId) && movement.quantity < 0)
    .filter((movement) => !productId || movement.productId === productId)
    .reduce((sum, movement) => sum + Math.abs(Number(movement.quantity || 0)) * Number(movement.unitCost || 0), 0);
  const returnedCost = stockMovements
    .filter((movement) => movement.sourceType === 'return' && selectedSaleReturnIds.has(movement.sourceId) && movement.quantity > 0)
    .filter((movement) => !productId || movement.productId === productId)
    .reduce((sum, movement) => sum + Number(movement.quantity || 0) * Number(movement.unitCost || 0), 0);
  const netCostOfSales = saleCost - returnedCost;

  const salesRows = useMemo(() => {
    const invoiceRows = filteredInvoices.map((invoice) => ({
      key: 'invoice-' + invoice.id,
      href: invoiceViewHref(invoice.id, invoice.kind),
      customerId: invoice.customerId,
      date: invoice.date,
      type: invoice.kind === 'sale' ? 'فروش' : 'خرید',
      number: invoice.number,
      sourceInvoiceId: invoice.id,
      sourceInvoiceKind: invoice.kind,
      customer: invoice.customerName,
      products: productNames(invoice, products, productId),
      amount: invoiceAmountForProduct(invoice, productId),
      sign: 1,
    }));
    const returnRows = filteredReturns.map((document) => ({
      key: 'return-' + document.id,
      href: buildViewHref('returns', { recordId: document.id }),
      customerId: document.customerId,
      date: document.date,
      type: document.kind === 'sale-return' ? 'مرجوعی فروش' : 'مرجوعی خرید',
      number: document.number,
      sourceInvoiceId: document.originalInvoiceId,
      sourceInvoiceKind: document.kind === 'sale-return' ? 'sale' as const : 'purchase' as const,
      customer: document.customerName,
      products: productId
        ? products.find((item) => item.id === productId)?.name || '—'
        : [...new Set(document.items.map((item) => products.find((p) => p.id === item.productId)?.name || item.description))].slice(0, 3).join('، '),
      amount: returnAmountForProduct(document, productId, invoiceById.get(document.originalInvoiceId)),
      sign: -1,
    }));
    return [...invoiceRows, ...returnRows].sort((a, b) => normalizedDate(b.date).localeCompare(normalizedDate(a.date)));
  }, [filteredInvoices, filteredReturns, productId, products, invoiceById]);

  const productSalesRows = useMemo(() => {
    const rows = new Map<string, { productId?: string; name: string; category: string; quantity: number; sales: number; returns: number }>();
    const productInfo = new Map(products.map((product) => [product.id, product]));
    const keyFor = (productId: string | undefined, description: string) => productId || `manual:${description.trim().toLowerCase()}`;
    for (const invoice of postedInvoices.filter((item) => item.kind === 'sale' && inRange(item.date, fromDate, toDate) && (!customerId || item.customerId === customerId))) {
      for (const item of invoice.items) {
        const key = keyFor(item.productId, item.description);
        const product = item.productId ? productInfo.get(item.productId) : undefined;
        const row = rows.get(key) || { productId: product?.id, name: product?.name || item.description || 'شرح دستی', category: product?.category || (product ? 'بدون دسته' : 'خدمات دستی'), quantity: 0, sales: 0, returns: 0 };
        row.quantity += Number(item.qty || 0);
        row.sales += invoiceLineNet(item);
        rows.set(key, row);
      }
    }
    for (const document of finalizedReturns.filter((item) => item.kind === 'sale-return' && inRange(item.date, fromDate, toDate) && (!customerId || item.customerId === customerId))) {
      for (const item of document.items) {
        const key = keyFor(item.productId, item.description);
        const product = item.productId ? productInfo.get(item.productId) : undefined;
        const row = rows.get(key) || { productId: product?.id, name: product?.name || item.description || 'شرح دستی', category: product?.category || (product ? 'بدون دسته' : 'خدمات دستی'), quantity: 0, sales: 0, returns: 0 };
        row.quantity -= Number(item.qty || 0);
        row.returns += returnLineNet(item, invoiceById.get(document.originalInvoiceId));
        rows.set(key, row);
      }
    }
    return [...rows.entries()].map(([key, row]) => ({ key, ...row, netSales: row.sales - row.returns })).sort((left, right) => right.netSales - left.netSales);
  }, [postedInvoices, finalizedReturns, products, fromDate, toDate, customerId, invoiceById]);

  const categorySalesRows = useMemo(() => {
    const categories = new Map<string, { quantity: number; sales: number; returns: number }>();
    for (const row of productSalesRows) {
      const category = categories.get(row.category) || { quantity: 0, sales: 0, returns: 0 };
      category.quantity += row.quantity; category.sales += row.sales; category.returns += row.returns;
      categories.set(row.category, category);
    }
    return [...categories.entries()].map(([category, value]) => ({ category, ...value, netSales: value.sales - value.returns })).sort((left, right) => right.netSales - left.netSales);
  }, [productSalesRows]);

  const balanceRows = useMemo(() => {
    return customers
      .filter((customer) => !customerId || customer.id === customerId)
      .map((customer) => {
        const ledger = buildCustomerLedger(customer, invoices, payments, checks, adjustments, returns)
          .filter((entry) => entry.effective);
        const opening = ledger
          .filter((entry) => before(entry.date, fromDate))
          .reduce((sum, entry) => sum + Number(entry.debit || 0) - Number(entry.credit || 0), 0);
        const range = ledger.filter((entry) => inRange(entry.date, fromDate, toDate));
        const debit = range.reduce((sum, entry) => sum + Number(entry.debit || 0), 0);
        const credit = range.reduce((sum, entry) => sum + Number(entry.credit || 0), 0);
        const closing = opening + debit - credit;
        return { customer, opening, debit, credit, closing };
      })
      .filter((row) => Math.abs(row.opening) > 0.0001 || Math.abs(row.debit) > 0.0001 || Math.abs(row.credit) > 0.0001 || Math.abs(row.closing) > 0.0001)
      .sort((a, b) => Math.abs(b.closing) - Math.abs(a.closing));
  }, [customers, customerId, invoices, payments, checks, adjustments, returns, fromDate, toDate]);

  const debtors = balanceRows.filter((row) => row.closing > 0).reduce((sum, row) => sum + row.closing, 0);
  const creditors = balanceRows.filter((row) => row.closing < 0).reduce((sum, row) => sum + Math.abs(row.closing), 0);
  const receiptRows = useMemo(() => {
    if (tab !== 'receipts') return [];
    const balancesByCustomer = new Map(balanceRows.map((row) => [row.customer.id, row.closing]));
    return customers.filter((customer) => (!customerId || customer.id === customerId) &&
      (customer.kind !== 'supplier' || receiptEvents.has(customer.id)))
      .map((customer) => ({
        customer,
        received: (receiptEvents.get(customer.id) ?? []).reduce((total, event) => total + event.amount, 0),
        balance: balancesByCustomer.get(customer.id) ?? 0,
      })).sort((a, b) => b.received - a.received || a.customer.code.localeCompare(b.customer.code));
  }, [tab, customers, customerId, balanceRows, receiptEvents]);
  const receiptDetail = receiptRows.find((row) => row.customer.id === receiptDetailId);
  const ledgerHref = (id: string) => buildViewHref('ledger', { customerId: id, from: fromDate, to: toDate });

  const checkRows = useMemo(() => checks
    .filter((check) => inRange(check.dueDate, fromDate, toDate))
    .filter((check) => !customerId || check.customerId === customerId)
    .map((check) => {
      const customer = customers.find((item) => item.id === check.customerId);
      const dueKey = normalizedDate(check.dueDate);
      const timing = check.status === 'pending'
        ? (dueKey < todayIso() ? 'سررسید گذشته' : 'آینده')
        : check.status === 'cleared' ? 'وصول / پاس شده' : 'برگشتی';
      return { check, customerName: customer?.name || '—', timing };
    })
    .sort((a, b) => normalizedDate(a.check.dueDate).localeCompare(normalizedDate(b.check.dueDate))),
  [checks, customers, customerId, fromDate, toDate]);

  const overdueChecks = checkRows.filter((row) => row.check.status === 'pending' && normalizedDate(row.check.dueDate) < todayIso()).reduce((sum, row) => sum + row.check.amount, 0);
  const futureChecks = checkRows.filter((row) => row.check.status === 'pending' && normalizedDate(row.check.dueDate) >= todayIso()).reduce((sum, row) => sum + row.check.amount, 0);

  const inventoryRows = useMemo(() => products
    .filter((product) => product.kind === 'product')
    .filter((product) => !productId || product.id === productId)
    .map((product) => {
      const rangeMovements = stockMovements.filter((movement) =>
        movement.productId === product.id && inRange(movement.date, fromDate, toDate)
      );
      const incoming = rangeMovements.filter((movement) => movement.quantity > 0).reduce((sum, movement) => sum + movement.quantity, 0);
      const outgoing = rangeMovements.filter((movement) => movement.quantity < 0).reduce((sum, movement) => sum + Math.abs(movement.quantity), 0);
      const asOf = asOfInventory(product, stockMovements, toDate);
      return {
        product,
        incoming,
        outgoing,
        stock: asOf.stock,
        averageCost: asOf.averageCost,
        value: asOf.stock * asOf.averageCost,
        belowMin: asOf.stock <= product.minStock,
      };
    })
    .sort((a, b) => a.product.code.localeCompare(b.product.code)),
  [products, productId, stockMovements, fromDate, toDate]);

  const inventoryValue = inventoryRows.reduce((sum, row) => sum + row.value, 0);
  const belowMinimumCount = inventoryRows.filter((row) => row.belowMin).length;

  const selectedLedgerCustomer = customers.find((customer) => customer.id === selectedLedgerCustomerId);
  const ledgerAll = useMemo(
    () => selectedLedgerCustomer
      ? buildCustomerLedger(selectedLedgerCustomer, invoices, payments, checks, adjustments, returns).filter((entry) => entry.effective)
      : [],
    [selectedLedgerCustomer, invoices, payments, checks, adjustments, returns]
  );
  const ledgerOpening = ledgerAll.filter((entry) => before(entry.date, fromDate)).reduce((sum, entry) => sum + entry.debit - entry.credit, 0);
  const ledgerRows = ledgerAll.filter((entry) => inRange(entry.date, fromDate, toDate));
  const ledgerDebit = ledgerRows.reduce((sum, entry) => sum + entry.debit, 0);
  const ledgerCredit = ledgerRows.reduce((sum, entry) => sum + entry.credit, 0);
  const ledgerClosing = ledgerOpening + ledgerDebit - ledgerCredit;

  const selectedCardexProduct = products.find((product) => product.id === selectedCardexProductId);
  const cardexRows = useMemo(() => stockMovements
    .filter((movement) => movement.productId === selectedCardexProductId)
    .filter((movement) => inRange(movement.date, fromDate, toDate))
    .sort((a, b) => movementSortKey(a).localeCompare(movementSortKey(b))),
  [stockMovements, selectedCardexProductId, fromDate, toDate]);

  const cardexIncoming = cardexRows.filter((movement) => movement.quantity > 0).reduce((sum, movement) => sum + movement.quantity, 0);
  const cardexOutgoing = cardexRows.filter((movement) => movement.quantity < 0).reduce((sum, movement) => sum + Math.abs(movement.quantity), 0);
  const cardexAsOf = selectedCardexProduct ? asOfInventory(selectedCardexProduct, stockMovements, toDate) : { stock: 0, averageCost: 0 };

  const salesPurchaseTrend = useMemo(() => buildTimeSeries(
    fromDate,
    toDate,
    salesRows,
    ['sales', 'purchases'],
    (row) => ({ [row.type.includes('فروش') ? 'sales' : 'purchases']: row.amount * row.sign }),
  ), [fromDate, toDate, salesRows]);

  const balanceChartRows = balanceRows
    .filter((row) => Math.abs(row.closing) > 0.0001)
    .slice(0, 6)
    .map((row) => ({
      name: row.customer.name,
      debtor: row.closing > 0 ? row.closing : 0,
      creditor: row.closing < 0 ? row.closing : 0,
    }));

  const checksTrend = useMemo(() => buildTimeSeries(
    fromDate,
    toDate,
    checkRows.filter((row) => row.check.status === 'pending').map((row) => ({
      date: row.check.dueDate,
      direction: row.check.direction,
      amount: Number(row.check.amount || 0),
    })),
    ['received', 'issued'],
    (row) => ({ [row.direction]: row.amount }),
  ), [fromDate, toDate, checkRows]);

  const inventoryChartRows = inventoryRows
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10)
    .map((row) => ({ name: row.product.name, value: row.value }));

  const ledgerChartRows = useMemo(() => {
    let balance = ledgerOpening;
    const byDate = new Map<string, number>();
    for (const entry of [...ledgerRows].sort((a, b) => a.sortKey.localeCompare(b.sortKey))) {
      balance += Number(entry.debit || 0) - Number(entry.credit || 0);
      byDate.set(normalizedDate(entry.date), balance);
    }
    const rows = [...byDate.entries()].map(([date, closing]) => ({ label: formatPersianDate(date).slice(-5), balance: closing }));
    if (!rows.length) return [{ label: 'شروع بازه', balance: ledgerOpening }, { label: 'پایان بازه', balance: ledgerClosing }];
    return [{ label: 'شروع بازه', balance: ledgerOpening }, ...rows];
  }, [ledgerRows, ledgerOpening, ledgerClosing]);

  const cardexChartRows = useMemo(() => {
    if (!selectedCardexProduct) return [];
    const opening = stockMovements
      .filter((movement) => movement.productId === selectedCardexProduct.id && before(movement.date, fromDate))
      .sort((a, b) => movementSortKey(a).localeCompare(movementSortKey(b)))
      .at(-1);
    const startingStock = Number(opening?.balanceAfter || 0);
    const rows = cardexRows.map((movement) => ({
      label: formatPersianDate(movement.date).slice(-5),
      stock: Number(movement.balanceAfter || 0),
      minimum: Number(selectedCardexProduct.minStock || 0),
    }));
    if (!rows.length) {
      return [
        { label: 'شروع بازه', stock: startingStock, minimum: Number(selectedCardexProduct.minStock || 0) },
        { label: 'پایان بازه', stock: startingStock, minimum: Number(selectedCardexProduct.minStock || 0) },
      ];
    }
    return [{ label: 'شروع بازه', stock: startingStock, minimum: Number(selectedCardexProduct.minStock || 0) }, ...rows];
  }, [selectedCardexProduct, stockMovements, fromDate, cardexRows]);

  const activeExport = useMemo((): { title: string; filename: string; headers: ExportCell[]; rows: ExportCell[][] } => {
    if (tab === 'sales') return {
      title: 'گزارش فروش و خرید',
      filename: 'sales-purchases-report',
      headers: ['تاریخ', 'نوع سند', 'شماره سند', 'طرف حساب', 'کالا / خدمت', 'مبلغ'],
      rows: salesRows.map((row) => [formatPersianDate(row.date), row.type, row.number, row.customer, row.products, row.sign * row.amount]),
    };
    if (tab === 'product-sales') return {
      title: 'فروش به تفکیک کالا و خدمت', filename: 'product-category-sales-report',
      headers: ['نوع گزارش', 'کالا / خدمت / دسته', 'دسته', 'تعداد خالص', 'فروش', 'مرجوعی', 'فروش خالص'],
      rows: [
        ...productSalesRows.map((row) => ['کالا / خدمت', row.name, row.category, row.quantity, row.sales, row.returns, row.netSales]),
        ...categorySalesRows.map((row) => ['دسته', row.category, row.category, row.quantity, row.sales, row.returns, row.netSales]),
      ],
    };
    if (tab === 'receipts') return {
      title: 'دریافتی مشتریان',
      filename: 'customer-receipts-report',
      headers: ['کد', 'مشتری', 'دریافتی وصول‌شده', 'مانده در پایان بازه', 'وضعیت مانده'],
      rows: receiptRows.map(({ customer, received, balance }) => [customer.code, customer.name, received, balance, balance > 0 ? 'بدهکار' : balance < 0 ? 'بستانکار' : 'تسویه']),
    };
    if (tab === 'balances') return {
      title: 'گزارش بدهکاران و بستانکاران',
      filename: 'customer-balances-report',
      headers: ['کد', 'طرف حساب', 'مانده ابتدای بازه', 'بدهکار بازه', 'بستانکار بازه', 'مانده پایان بازه', 'وضعیت'],
      rows: balanceRows.map((row) => [row.customer.code, row.customer.name, row.opening, row.debit, row.credit, row.closing, row.closing > 0 ? 'بدهکار' : row.closing < 0 ? 'بستانکار' : 'تسویه']),
    };
    if (tab === 'checks') return {
      title: 'گزارش چک‌ها',
      filename: 'checks-report',
      headers: ['شماره سند', 'شماره چک', 'طرف حساب', 'نوع', 'بانک', 'سررسید', 'مبلغ', 'وضعیت', 'زمان‌بندی'],
      rows: checkRows.map((row) => [row.check.documentNumber, row.check.number, row.customerName, row.check.direction === 'received' ? 'دریافتی' : 'پرداختی', row.check.bank, formatPersianDate(row.check.dueDate), row.check.amount, row.check.status, row.timing]),
    };
    if (tab === 'inventory') return {
      title: 'گزارش موجودی و گردش کالا',
      filename: 'inventory-report',
      headers: ['کد', 'کالا', 'واحد', 'ورود بازه', 'خروج بازه', 'موجودی پایان بازه', 'میانگین هزینه', 'ارزش موجودی', 'حداقل', 'وضعیت'],
      rows: inventoryRows.map((row) => [row.product.code, row.product.name, row.product.unit, row.incoming, row.outgoing, row.stock, row.averageCost, row.value, row.product.minStock, row.belowMin ? 'زیر حداقل' : 'مناسب']),
    };
    if (tab === 'ledger') return {
      title: 'دفتر طرف حساب - ' + (selectedLedgerCustomer?.name || ''),
      filename: 'customer-ledger-report',
      headers: ['تاریخ', 'شرح', 'مرجع', 'بدهکار', 'بستانکار', 'اثر'],
      rows: ledgerRows.map((entry) => [formatPersianDate(entry.date), entry.title, entry.reference || '', entry.debit, entry.credit, entry.effective ? 'موثر' : 'بدون اثر']),
    };
    return {
      title: 'کاردکس کالا - ' + (selectedCardexProduct?.name || ''),
      filename: 'product-cardex-report',
      headers: ['تاریخ', 'نوع حرکت', 'مرجع', 'ورود', 'خروج', 'مانده', 'میانگین هزینه', 'بهای واحد'],
      rows: cardexRows.map((movement) => [formatPersianDate(movement.date), movementLabel(movement), movement.sourceReference || '', movement.quantity > 0 ? movement.quantity : 0, movement.quantity < 0 ? Math.abs(movement.quantity) : 0, movement.balanceAfter, movement.averageCostAfter, movement.unitCost]),
    };
  }, [tab, salesRows, productSalesRows, categorySalesRows, receiptRows, balanceRows, checkRows, inventoryRows, ledgerRows, selectedLedgerCustomer, cardexRows, selectedCardexProduct]);

  const exportCsv = () => downloadCsv(activeExport.filename + '-' + fromDate + '-' + toDate, activeExport.headers, activeExport.rows);
  const exportExcel = () => downloadExcel(activeExport.filename + '-' + fromDate + '-' + toDate, activeExport.title, activeExport.headers, activeExport.rows);

  return <div className="space-y-5">
    <AppNavbarContent
      title="گزارش‌ها"
      subtitle="گزارش‌های عملیاتی با فیلتر تاریخ و خروجی CSV، Excel و چاپ/PDF"
      actions={<>
        <Button variant="outline" onClick={exportCsv}><FileDown className="h-4 w-4" /> CSV</Button>
        <Button variant="outline" onClick={exportExcel}><FileSpreadsheet className="h-4 w-4" /> Excel</Button>
        <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> چاپ / PDF</Button>
      </>}
    />

    <Card className="screen-only">
      <TableToolbar choices={<FilterChoices label="نوع گزارش" value={tab} onChange={setTab}
        options={tabs.map(({ value, label, icon: Icon }) => ({ value, label: <><Icon /> {label}</> }))} />}>
        {tab === 'receipts' ? <>
          <Field label="از تاریخ"><FilterDate clearable value={receiptFrom} onChange={setReceiptFrom} maxDate={receiptTo} placeholder="از ابتدا" /></Field>
          <Field label="تا تاریخ"><FilterDate value={receiptTo} onChange={setReceiptTo} minDate={receiptFrom} placeholder="تا تاریخ" /></Field>
          <Button type="button" variant="outline" className="self-end" disabled={!receiptFrom && receiptTo === todayIso()} onClick={() => { setReceiptFrom(''); setReceiptTo(todayIso()); }}>از ابتدا تا امروز</Button>
        </> : <label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">بازه تاریخ</span><FilterDateRange value={{ from: fromDate, to: toDate }} onChange={(range) => { setFromDate(range.from); setToDate(range.to); }} /></label>}
        {(tab === 'sales' || tab === 'product-sales' || tab === 'receipts' || tab === 'balances' || tab === 'checks') && <label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">طرف حساب</span><FilterSelect value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">همه طرف حساب‌ها</option><CustomerOptions customers={tab === 'receipts' ? customers.filter((customer) => customer.kind !== 'supplier' || receiptEvents.has(customer.id)) : customers} label={(customer) => customer.code + ' · ' + customer.name} /></FilterSelect></label>}
        {(tab === 'sales' || tab === 'inventory') && <label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">کالا / خدمت</span><FilterSelect value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">همه کالا و خدمات</option>{products.map((product) => <option key={product.id} value={product.id}>{product.code} — {product.name}</option>)}</FilterSelect></label>}
        {tab === 'sales' && <label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">نوع سند</span><FilterSelect value={documentKind} onChange={(event) => setDocumentKind(event.target.value as 'all' | 'sale' | 'purchase')}><option value="all">فروش و خرید</option><option value="sale">فقط فروش</option><option value="purchase">فقط خرید</option></FilterSelect></label>}
      </TableToolbar>
    </Card>

    <div className="print-surface space-y-5">
      <div className="hidden print-block border-b-2 border-slate-900 pb-3">
        <h1 className="text-xl font-black">{activeExport.title}</h1>
        <div className="mt-1 text-xs">بازه: {fromDate ? formatPersianDate(fromDate) : 'از ابتدا'} تا {formatPersianDate(toDate)} · واحد پول: {settings.currency}</div>
      </div>

      {tab === 'sales' && <>
        <SalesReportMetrics sales={grossSales} saleReturns={saleReturnTotal} purchases={grossPurchases} purchaseReturns={purchaseReturnTotal}
          cost={netCostOfSales} count={salesRows.length} currency={settings.currency}
          received={documentKind === 'purchase' || productId ? undefined : received}
          closures={documentKind === 'purchase' || productId ? [] : adjustments.filter((item) => item.closure && inRange(item.date, fromDate, toDate)
            && (!customerId || item.customerId === customerId))} />
        <SalesPurchaseTrendChart
          data={salesPurchaseTrend.map((point) => ({ ...point, sales: Number(point.sales || 0), purchases: Number(point.purchases || 0) }))}
          currency={settings.currency}
          series={documentKind === 'sale' ? ['sales'] : documentKind === 'purchase' ? ['purchases'] : ['sales', 'purchases']}
          description="فقط اسناد ثبت‌شده · مرجوعی قطعی از فروش یا خرید خالص کسر شده است"
        />
        <Card>
          <CardHeader><CardTitle>جزئیات فروش، خرید و مرجوعی</CardTitle></CardHeader>
          <DataTable minWidth={920}>
            <thead><tr><th>تاریخ</th><th>نوع</th><th>شماره</th><th>طرف حساب</th><th>کالا / خدمت</th><th>مبلغ</th></tr></thead>
            <tbody>{salesRows.map((row) => {
              const href = row.sign < 0 ? row.href : withInvoiceReturn(row.href, sourceReport);
              return <RecordRow key={row.key} href={href}><td>{formatPersianDate(row.date)}</td><td><Badge className={row.sign < 0 ? 'bg-rose-50 text-rose-700' : row.type === 'فروش' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}>{row.type}</Badge></td><td><RecordAction href={href}>{row.number}</RecordAction>{row.sign < 0 && onOpenInvoice && <div><RecordAction onOpen={() => onOpenInvoice(row.sourceInvoiceId, row.sourceInvoiceKind)}>فاکتور مبنا</RecordAction></div>}</td><td><RecordAction href={row.customerId ? buildViewHref('ledger', { customerId: row.customerId }) : undefined}>{row.customer}</RecordAction></td><td>{row.products || '—'}</td><td className={row.sign < 0 ? 'font-black text-rose-700' : 'font-black'}>{row.sign < 0 ? '− ' : ''}{money(row.amount)} {settings.currency}</td></RecordRow>;
            })}{!salesRows.length && <EmptyRow cols={6} text="سندی در این بازه و فیلتر وجود ندارد." />}</tbody>
          </DataTable>
        </Card>
      </>}

      {tab === 'receipts' && <Card>
        <DataTable minWidth={500}>
          <thead><tr><th>کد</th><th>مشتری</th><th>دریافتی وصول‌شده</th><th>مانده در پایان بازه</th></tr></thead>
          <tbody>
            {receiptRows.map(({ customer, received, balance }) => <tr key={customer.id}>
              <td>{customer.code}</td>
              <td><RecordAction href={ledgerHref(customer.id)}>{customer.name}</RecordAction></td>
              <td>{receiptEvents.has(customer.id)
                ? <RecordAction onOpen={() => setReceiptDetailId(customer.id)}>{money(received, 4)} {settings.currency}</RecordAction>
                : <>{money(received, 4)} {settings.currency}</>}</td>
              <td>{money(Math.abs(balance), 4)} {settings.currency}{balance > 0 ? ' بدهکار' : balance < 0 ? ' بستانکار' : ' · تسویه'}</td>
            </tr>)}
            {!receiptRows.length && <EmptyRow cols={4} text="مشتری مطابق فیلتر پیدا نشد." />}
          </tbody>
          {!!receiptRows.length && <tfoot><tr><th scope="row" colSpan={2}>جمع دریافتی</th><td>{money(received, 4)} {settings.currency}</td><td /></tr></tfoot>}
        </DataTable>
        {receiptDetail && <Dialog open onOpenChange={(open) => { if (!open) setReceiptDetailId(''); }}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>جزئیات دریافتی {receiptDetail.customer.name}</DialogTitle>
              <DialogDescription>جمع دریافتی در بازهٔ انتخابی {money(receiptDetail.received, 4)} {settings.currency}</DialogDescription>
            </DialogHeader>
            <DataTable minWidth={400}>
              <thead><tr><th>تاریخ اثر</th><th>شماره رسید</th><th>نوع</th><th>مبلغ</th></tr></thead>
              <tbody>{[...(receiptEvents.get(receiptDetailId) ?? [])].sort((a, b) => normalizedDate(b.date).localeCompare(normalizedDate(a.date)))
                .map(({ payment, date, amount }, index) => <tr key={payment.id + ':' + index}>
                  <td>{formatPersianDate(date)}</td>
                  <td><RecordAction href={buildViewHref('payments', { recordId: payment.id })}>{payment.documentNumber}</RecordAction></td>
                  <td>{payment.method === 'check' ? amount > 0 ? 'وصول چک' : 'برگشت اثر وصول' : 'دریافت'}</td>
                  <td>{money(amount, 4)} {settings.currency}</td>
                </tr>)}</tbody>
            </DataTable>
          </DialogContent>
        </Dialog>}
      </Card>}

      {tab === 'product-sales' && <>
        <div className="grid gap-4 sm:grid-cols-3"><MetricCard title="فروش خالص کالا و خدمات" value={money(productSalesRows.reduce((sum, row) => sum + row.netSales, 0)) + ' ' + settings.currency} /><MetricCard title="تعداد کالای/خدمت فروخته‌شده" value={money(productSalesRows.reduce((sum, row) => sum + row.quantity, 0))} /><MetricCard title="دسته‌های دارای فروش" value={String(categorySalesRows.length)} /></div>
        <Card><CardHeader><CardTitle>فروش و مرجوعی به تفکیک کالا و خدمت</CardTitle></CardHeader><DataTable><thead><tr><th>کالا / خدمت</th><th>دسته</th><th>تعداد خالص</th><th>فروش پس از تخفیف ردیف</th><th>مرجوعی</th><th>فروش خالص</th></tr></thead><tbody>{productSalesRows.map((row) => {
          const href = row.productId ? buildViewHref('products', { recordId: row.productId }) : undefined;
          return <RecordRow key={row.key} href={href}><td><RecordAction href={href}>{row.name}</RecordAction></td><td>{row.category}</td><td>{money(row.quantity)}</td><td>{money(row.sales)}</td><td className="text-rose-600">{money(row.returns)}</td><td className="font-black">{money(row.netSales)} {settings.currency}</td></RecordRow>; })}{!productSalesRows.length && <EmptyRow cols={6} text="فروشی در بازه انتخاب‌شده ثبت نشده است." />}</tbody></DataTable></Card>
        <Card><CardHeader><CardTitle>جمع فروش به تفکیک دسته</CardTitle></CardHeader><DataTable><thead><tr><th>دسته</th><th>تعداد خالص</th><th>فروش</th><th>مرجوعی</th><th>فروش خالص</th></tr></thead><tbody>{categorySalesRows.map((row) => <tr key={row.category}><td className="font-bold">{row.category}</td><td>{money(row.quantity)}</td><td>{money(row.sales)}</td><td className="text-rose-600">{money(row.returns)}</td><td className="font-black">{money(row.netSales)} {settings.currency}</td></tr>)}{!categorySalesRows.length && <EmptyRow cols={5} text="دسته فروشی ثبت نشده است." />}</tbody></DataTable></Card>
      </>}

      {tab === 'balances' && <>
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard title="جمع بدهکاران پایان بازه" value={money(debtors) + ' ' + settings.currency} />
          <MetricCard title="جمع بستانکاران پایان بازه" value={money(creditors) + ' ' + settings.currency} />
          <MetricCard title="تعداد طرف حساب دارای گردش/مانده" value={String(balanceRows.length)} />
        </div>
        <BalancesChart data={balanceChartRows} currency={settings.currency} />
        <Card><CardHeader><CardTitle>بدهکاران و بستانکاران</CardTitle></CardHeader><DataTable minWidth={900}>
          <thead><tr><th>کد</th><th>طرف حساب</th><th>مانده ابتدای بازه</th><th>بدهکار بازه</th><th>بستانکار بازه</th><th>مانده پایان بازه</th><th>وضعیت</th></tr></thead>
          <tbody>{balanceRows.map((row) => <RecordRow key={row.customer.id} href={ledgerHref(row.customer.id)}><td>{row.customer.code}</td><td><RecordAction href={ledgerHref(row.customer.id)}>{row.customer.name}</RecordAction></td><td>{money(Math.abs(row.opening))}{row.opening > 0 ? ' بدهکار' : row.opening < 0 ? ' بستانکار' : ''}</td><td className="text-rose-700">{money(row.debit)}</td><td className="text-emerald-700">{money(row.credit)}</td><td className="font-black">{money(Math.abs(row.closing))}</td><td>{row.closing > 0 ? <Badge className="bg-rose-50 text-rose-700">بدهکار</Badge> : row.closing < 0 ? <Badge className="bg-emerald-50 text-emerald-700">بستانکار</Badge> : <Badge>تسویه</Badge>}</td></RecordRow>)}{!balanceRows.length && <EmptyRow cols={7} text="گردش یا مانده‌ای در این بازه وجود ندارد." />}</tbody>
        </DataTable></Card>
      </>}

      {tab === 'checks' && <>
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard title="چک‌های سررسید گذشته" value={money(overdueChecks) + ' ' + settings.currency} />
          <MetricCard title="چک‌های آینده" value={money(futureChecks) + ' ' + settings.currency} />
          <MetricCard title="تعداد چک در بازه" value={String(checkRows.length)} />
        </div>
        <DueChecksChart
          data={checksTrend.map((point) => ({ ...point, received: Number(point.received || 0), issued: Number(point.issued || 0) }))}
          currency={settings.currency}
        />
        <Card><CardHeader><CardTitle>چک‌ها بر اساس سررسید</CardTitle></CardHeader><DataTable minWidth={960}>
          <thead><tr><th>سند</th><th>شماره چک</th><th>طرف حساب</th><th>نوع</th><th>بانک</th><th>سررسید</th><th>مبلغ</th><th>وضعیت</th><th>عملیات</th></tr></thead>
          <tbody>{checkRows.map(({ check, customerName, timing }) => <RecordRow key={check.id} href={buildViewHref('checks', { checkId: check.id })}><td><RecordAction href={buildViewHref('checks', { checkId: check.id })}>{check.documentNumber}</RecordAction></td><td>{check.number}</td><td>{customerName}</td><td>{check.direction === 'received' ? 'دریافتی' : 'پرداختی'}</td><td>{check.bank || '—'}</td><td>{formatPersianDate(check.dueDate)}</td><td className="font-black">{money(check.amount)} {settings.currency}</td><td><Badge className={timing === 'سررسید گذشته' ? 'bg-rose-50 text-rose-700' : timing === 'آینده' ? 'bg-amber-50 text-amber-700' : timing === 'برگشتی' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}>{timing}</Badge></td><td>{onOpenCheck && <Button variant="ghost" size="sm" onClick={() => onOpenCheck(check.id)}><FileText className="h-3.5 w-3.5" /> جزئیات</Button>}</td></RecordRow>)}{!checkRows.length && <EmptyRow cols={9} text="چکی در این بازه وجود ندارد." />}</tbody>
        </DataTable></Card>
      </>}

      {tab === 'inventory' && <>
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard title="ارزش موجودی پایان بازه" value={money(inventoryValue) + ' ' + settings.currency} />
          <MetricCard title="کالاهای زیر حداقل" value={String(belowMinimumCount)} />
          <MetricCard title="تعداد کالا" value={String(inventoryRows.length)} />
        </div>
        <InventoryValueChart data={inventoryChartRows} currency={settings.currency} />
        <Card><CardHeader><CardTitle>موجودی و گردش کالا</CardTitle></CardHeader><DataTable minWidth={980}>
          <thead><tr><th>کد</th><th>کالا</th><th>ورود</th><th>خروج</th><th>موجودی پایان بازه</th><th>میانگین هزینه</th><th>ارزش</th><th>حداقل</th><th>وضعیت</th></tr></thead>
          <tbody>{inventoryRows.map((row) => <RecordRow key={row.product.id} href={buildViewHref('inventory', { recordId: row.product.id })}><td><RecordAction href={buildViewHref('products', { recordId: row.product.id })}>{row.product.code}</RecordAction></td><td><RecordAction href={buildViewHref('inventory', { recordId: row.product.id })}>{row.product.name}</RecordAction></td><td className="text-emerald-700">{money(row.incoming)} {row.product.unit}</td><td className="text-rose-700">{money(row.outgoing)} {row.product.unit}</td><td className="font-black">{money(row.stock)} {row.product.unit}</td><td>{money(row.averageCost)} {settings.currency}</td><td>{money(row.value)} {settings.currency}</td><td>{money(row.product.minStock)}</td><td>{row.belowMin ? <Badge className="bg-rose-50 text-rose-700">زیر حداقل</Badge> : <Badge className="bg-emerald-50 text-emerald-700">مناسب</Badge>}</td></RecordRow>)}{!inventoryRows.length && <EmptyRow cols={9} text="کالایی مطابق فیلتر وجود ندارد." />}</tbody>
        </DataTable></Card>
      </>}

      {tab === 'ledger' && <>
        <Card className="screen-only"><TableToolbar><label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">طرف حساب دفتر</span><FilterSelect value={selectedLedgerCustomerId} onChange={(event) => setSelectedLedgerCustomerId(event.target.value)}><CustomerOptions customers={customers} label={(customer) => customer.code + ' — ' + customer.name} /></FilterSelect></label></TableToolbar></Card>
        <div className="grid gap-4 sm:grid-cols-4">
          <MetricCard title="مانده ابتدای بازه" value={money(Math.abs(ledgerOpening)) + (ledgerOpening > 0 ? ' بدهکار' : ledgerOpening < 0 ? ' بستانکار' : '')} />
          <MetricCard title="بدهکار بازه" value={money(ledgerDebit) + ' ' + settings.currency} />
          <MetricCard title="بستانکار بازه" value={money(ledgerCredit) + ' ' + settings.currency} />
          <MetricCard title="مانده پایان بازه" value={money(Math.abs(ledgerClosing)) + (ledgerClosing > 0 ? ' بدهکار' : ledgerClosing < 0 ? ' بستانکار' : '')} />
        </div>
        <LedgerBalanceChart data={ledgerChartRows} currency={settings.currency} />
        <Card><CardHeader><CardTitle>دفتر {selectedLedgerCustomer?.name || 'طرف حساب'}</CardTitle></CardHeader><DataTable minWidth={840}>
          <thead><tr><th>تاریخ</th><th>شرح</th><th>مرجع</th><th>بدهکار</th><th>بستانکار</th></tr></thead>
          <tbody>{ledgerRows.map((entry) => {
            const source = ledgerSourceHref(entry);
            const href = source?.startsWith('/sales/new?') || source?.startsWith('/purchases/new?') ? withInvoiceReturn(source, sourceReport) : source;
            const open = () => setEntryDetail(entry);
            return <RecordRow key={entry.id} href={href} onOpen={open}><td>{formatPersianDate(entry.date)}</td><td className="font-bold">{entry.title}</td><td><RecordAction href={href} onOpen={open}>{entry.reference || (href ? 'نمایش سند' : 'جزئیات')}</RecordAction></td><td className="text-rose-700">{entry.debit ? money(entry.debit) : '—'}</td><td className="text-emerald-700">{entry.credit ? money(entry.credit) : '—'}</td></RecordRow>;
          })}{!ledgerRows.length && <EmptyRow cols={5} text="گردشی در این بازه وجود ندارد." />}</tbody>
        </DataTable></Card>
      </>}

      {tab === 'cardex' && <>
        <Card className="screen-only"><TableToolbar><label className="space-y-1.5"><span className="block text-xs font-bold text-slate-600">کالای کاردکس</span><FilterSelect value={selectedCardexProductId} onChange={(event) => setSelectedCardexProductId(event.target.value)}>{products.filter((product) => product.kind === 'product').map((product) => <option key={product.id} value={product.id}>{product.code} — {product.name}</option>)}</FilterSelect></label></TableToolbar></Card>
        <div className="grid gap-4 sm:grid-cols-4">
          <MetricCard title="ورود بازه" value={money(cardexIncoming) + ' ' + (selectedCardexProduct?.unit || '')} />
          <MetricCard title="خروج بازه" value={money(cardexOutgoing) + ' ' + (selectedCardexProduct?.unit || '')} />
          <MetricCard title="موجودی پایان بازه" value={money(cardexAsOf.stock) + ' ' + (selectedCardexProduct?.unit || '')} />
          <MetricCard title="میانگین هزینه پایان بازه" value={money(cardexAsOf.averageCost) + ' ' + settings.currency} />
        </div>
        <CardexStockChart data={cardexChartRows} unit={selectedCardexProduct?.unit || ''} />
        <Card><CardHeader><CardTitle>کاردکس {selectedCardexProduct?.name || 'کالا'}</CardTitle></CardHeader><DataTable minWidth={940}>
          <thead><tr><th>تاریخ</th><th>نوع حرکت</th><th>مرجع</th><th>ورود</th><th>خروج</th><th>مانده</th><th>میانگین بعد حرکت</th><th>بهای واحد</th></tr></thead>
          <tbody>{cardexRows.map((movement) => {
            const source = stockSourceHref(movement);
            const href = movement.sourceType === 'invoice' && source ? withInvoiceReturn(source, sourceReport) : source;
            const open = () => setMovementDetail(movement);
            return <RecordRow key={movement.id} href={href} onOpen={open}><td>{formatPersianDate(movement.date)}</td><td className="font-bold">{movementLabel(movement)}</td><td><RecordAction href={href} onOpen={open}>{movement.sourceReference || (href ? 'نمایش سند' : 'جزئیات')}</RecordAction></td><td className="text-emerald-700">{movement.quantity > 0 ? money(movement.quantity) : '—'}</td><td className="text-rose-700">{movement.quantity < 0 ? money(Math.abs(movement.quantity)) : '—'}</td><td className="font-black">{money(movement.balanceAfter)} {selectedCardexProduct?.unit}</td><td>{money(movement.averageCostAfter)} {settings.currency}</td><td>{money(movement.unitCost)} {settings.currency}</td></RecordRow>;
          })}{!cardexRows.length && <EmptyRow cols={8} text="حرکتی در این بازه وجود ندارد." />}</tbody>
        </DataTable></Card>
      </>}
    </div>
    <LedgerEntryDetails entry={entryDetail} currency={settings.currency} onClose={() => setEntryDetail(null)} />
    <StockMovementDetails movement={movementDetail} currency={settings.currency} onClose={() => setMovementDetail(null)} />
  </div>;
}
