import type { ViewKey } from '@/components/sidebar-config';
import type { CustomerLedgerEntry, InvoiceKind, StockMovement } from '@/lib/types';

export { VIEW_PATHS } from '@/lib/app-features';
import { VIEW_PATHS } from '@/lib/app-features';

export const PROJECT_DETAIL_PATH = '/projects/detail';

export function getViewForPathname(pathname: string, query = ''): ViewKey {
  const normalizedPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  if (normalizedPath === '/documents') return new URLSearchParams(query).get('kind') === 'purchase' ? 'purchases' : 'sales';
  if (normalizedPath === '/sales/installments') return 'sales';
  if (normalizedPath === PROJECT_DETAIL_PATH) return 'projects';
  return (Object.entries(VIEW_PATHS).find(([, path]) => path === normalizedPath)?.[0] as ViewKey | undefined)
    || 'dashboard';
}

export function buildViewHref(
  view: ViewKey,
  details: {
    invoiceId?: string | null;
    invoiceMode?: 'view' | 'edit';
    customerId?: string | null;
    checkId?: string | null;
    projectId?: string | null;
    milestoneId?: string;
    quoteId?: string | null;
    recordId?: string | null;
    allocateId?: string;
    newPayment?: 'receipt' | 'payment';
    tab?: 'sales';
    kind?: InvoiceKind;
    from?: string;
    to?: string;
    type?: string;
  } = {}
) {
  if (view === 'projects') return projectHref(details.projectId);
  const params = new URLSearchParams();
  if (view === 'sales' || view === 'purchases') params.set('kind', view === 'sales' ? 'sale' : 'purchase');

  if ((view === 'sale-new' || view === 'purchase-new') && details.invoiceId) {
    params.set('invoiceId', details.invoiceId);
    params.set('mode', details.invoiceMode || 'view');
  }
  if ((view === 'sale-new' || view === 'purchase-new' || view === 'quotes' || view === 'sales' || view === 'purchases' || view === 'payments') && details.projectId) params.set('projectId', details.projectId);
  if (view === 'sale-new' && details.milestoneId) params.set('milestoneId', details.milestoneId);
  if (view === 'quotes' && details.quoteId) params.set('quoteId', details.quoteId);
  if (['ledger', 'sale-new', 'purchase-new', 'payments'].includes(view) && details.customerId) params.set('customerId', details.customerId);
  if (view === 'checks' && details.checkId) params.set('checkId', details.checkId);
  if (details.recordId && ['products', 'inventory', 'payments', 'returns'].includes(view)) params.set('recordId', details.recordId);
  if (view === 'payments' && details.allocateId) params.set('allocateId', details.allocateId);
  if (view === 'payments' && details.newPayment) params.set('new', details.newPayment);
  if (view === 'ledger') {
    for (const key of ['from', 'to', 'type'] as const) {
      if (details[key]) params.set(key, details[key]);
    }
  }
  if (view === 'reports') {
    for (const key of ['tab', 'kind', 'from', 'to'] as const) {
      if (details[key]) params.set(key, details[key]);
    }
  }

  const query = params.toString();
  return `${view === 'sales' || view === 'purchases' ? '/documents' : VIEW_PATHS[view]}${query ? `?${query}` : ''}`;
}

export function projectHref(projectId?: string | null, filters?: { q?: string; status?: string }) {
  const params = new URLSearchParams();
  if (projectId) params.set('projectId', projectId);
  if (filters?.q) params.set('q', filters.q);
  if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
  const query = params.toString();
  return (projectId ? PROJECT_DETAIL_PATH : VIEW_PATHS.projects) + (query ? '?' + query : '');
}

export function invoiceViewHref(id: string, kind: InvoiceKind) {
  return buildViewHref(kind === 'sale' ? 'sale-new' : 'purchase-new', { invoiceId: id });
}

export function installmentHref(invoiceId: string, installmentId?: string) {
  const params = new URLSearchParams({ invoiceId });
  if (installmentId) params.set('installmentId', installmentId);
  return '/sales/installments?' + params;
}

const invoiceOrigins = new Set(['/','/documents','/reports','/ledger','/projects',PROJECT_DETAIL_PATH,'/quotes','/returns','/payments','/inventory','/receivables','/accounting']);

export function invoiceReturnHref(value: string | null) {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\')) return;
  const url = new URL(value, 'https://accounting.invalid');
  if (url.origin === 'https://accounting.invalid' && invoiceOrigins.has(url.pathname)) return url.pathname + url.search;
}

export function withInvoiceReturn(href: string, value: string) {
  const origin = invoiceReturnHref(value);
  if (!origin) return href;
  return href + (href.includes('?') ? '&' : '?') + 'returnTo=' + encodeURIComponent(origin);
}

export function invoiceBackLabel(origin?: string) {
  if (origin?.split('?')[0] === '/reports') return 'بازگشت به گزارش';
  if (origin?.split('?')[0] === '/receivables') return 'بازگشت به مطالبات';
  if (origin?.split('?')[0] === '/documents') return 'بازگشت به فهرست';
  if (origin?.split('?')[0] === PROJECT_DETAIL_PATH) return 'بازگشت به پروژه';
  return 'بازگشت';
}

export function canGoBackInBrowser() {
  return (window as Window & { navigation?: { canGoBack: boolean } }).navigation?.canGoBack === true;
}

export function ledgerSourceHref(entry: CustomerLedgerEntry) {
  if (entry.returnId) return buildViewHref('returns', { recordId: entry.returnId });
  if (entry.paymentId) return buildViewHref('payments', { recordId: entry.paymentId });
  if (entry.checkId) return buildViewHref('checks', { checkId: entry.checkId });
  if (entry.invoiceId && entry.invoiceKind) return invoiceViewHref(entry.invoiceId, entry.invoiceKind);
}

export function stockSourceHref(movement: StockMovement) {
  if (movement.projectId) return buildViewHref('projects', { projectId: movement.projectId });
  if (movement.sourceType === 'return') return buildViewHref('returns', { recordId: movement.sourceId });
  if (movement.sourceType === 'invoice') {
    const kind = movement.sourceKind ?? movement.type;
    if (kind === 'sale' || kind === 'purchase') return invoiceViewHref(movement.sourceId, kind);
  }
}
