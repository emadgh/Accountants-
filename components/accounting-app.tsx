'use client';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';

import { createContext, Suspense, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useWorkspacePreferences } from '@/hooks/use-workspace-preferences';
import { Sidebar, type ViewKey } from '@/components/sidebar';
import { AppNavbar } from '@/components/app-navbar';
import type { TableDensity } from '@/components/ui/data-table';
import { TableDensityProvider } from '@/components/ui/table-density-context';
import { useAccountingStore } from '@/lib/store';
import { notify } from '@/lib/feedback';
import { pageTransitionVariants } from '@/lib/animation-config';
import { GlobalSearchDialog } from '@/components/global-search/global-search-dialog';
import { buildViewHref, getViewForPathname, invoiceViewHref, withInvoiceReturn } from '@/components/app-routes';
import { requestPageLeave } from '@/hooks/use-leave-confirmation';
import type { InvoiceKind } from '@/lib/types';

type AccountingNavigation = {
  navigate: (view: ViewKey, details?: { projectId?: string; quoteId?: string }) => void;
  viewInvoice: (id: string, kind: InvoiceKind) => void;
  editInvoice: (id: string, kind: InvoiceKind) => void;
  newInvoice: (kind: InvoiceKind, projectId?: string) => void;
  openCustomerLedger: (customerId: string) => void;
  openCheck: (checkId: string) => void;
};

const NavigationContext = createContext<AccountingNavigation | null>(null);

export function useAccountingNavigation() {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error('useAccountingNavigation must be used inside AccountingApp.');
  return navigation;
}

export function AccountingApp({ onLogout, children }: { onLogout?: () => void; children: ReactNode }) {
  const { preferences } = useWorkspacePreferences();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = getViewForPathname(pathname, searchParams.toString());
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [tableDensity, setTableDensity] = useState<TableDensity>('normal');
  const [isNavigationPending, startNavigation] = useTransition();
  const pendingHref = useRef<string | null>(null);
  const hydrated = useAccountingStore((s) => s.hydrated);
  const invoices = useAccountingStore((s) => s.invoices);

  useEffect(() => {
    try {
      const savedDensity = window.localStorage.getItem('accounting-table-density');
      if (savedDensity === 'condensed' || savedDensity === 'extra-condensed') setTableDensity(savedDensity);
    } catch {
      // Keep the default density when browser storage is unavailable.
    }
  }, []);

  useEffect(() => {
    if (!isNavigationPending) pendingHref.current = null;
  }, [isNavigationPending]);

  const pushHref = (href: string) => {
    const currentHref = `${pathname}${window.location.search}`;
    if (href === currentHref) {
      if (pendingHref.current && pendingHref.current !== currentHref) {
        pendingHref.current = currentHref;
        startNavigation(() => router.replace(currentHref));
      }
      return;
    }
    if (href === pendingHref.current) return;
    requestPageLeave(() => {
      pendingHref.current = href;
      startNavigation(() => router.push(href));
    });
  };

  useEffect(() => {
    if (hydrated) return;
    void useAccountingStore.persist.rehydrate();
  }, [hydrated, useAccountingStore]);

  useEffect(() => {
    const onPersistenceError = (event: Event) => {
      const detail = (event as CustomEvent<string | { message?: string; code?: string; status?: number }>).detail;
      const message = typeof detail === 'string' ? detail : detail?.message || 'خطای نامشخص دیتابیس';
      if (typeof detail === 'object' && detail?.code === 'CLIENT_UPDATE_REQUIRED') {
        notify('نسخهٔ باز برنامه با سرور سازگار نیست. صفحه را تازه کنید؛ تغییرات ثبت نشده و آخرین دادهٔ ذخیره‌شده حفظ است.', 'error');
      } else if (typeof detail === 'object' && detail?.status && detail.status < 500) {
        notify('ذخیره انجام نشد: ' + message + ' آخرین دادهٔ ثبت‌شده از سرور بارگذاری می‌شود.', 'error');
      } else {
        notify('ارتباط یا ذخیره‌سازی سرور در دسترس نیست؛ تغییرات ذخیره نشد. ' + message, 'error');
      }
      void Promise.resolve(useAccountingStore.persist.rehydrate()).catch(() => undefined);
    };
    window.addEventListener('accounting:persistence-error', onPersistenceError);
    return () => window.removeEventListener('accounting:persistence-error', onPersistenceError);
  }, []);

  useEffect(() => {
    const onGlobalSearchKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setMenuOpen(false);
      setSearchOpen(true);
    };
    window.addEventListener('keydown', onGlobalSearchKeyDown);
    return () => window.removeEventListener('keydown', onGlobalSearchKeyDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.key.toLowerCase() !== 'n') return;
      if (view === 'sale-new' || view === 'purchase-new') return;
      event.preventDefault();
      pushHref(buildViewHref('sale-new'));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pathname, router, view]);

  const navigate = (next: ViewKey, details?: { projectId?: string; quoteId?: string }) => {
    pushHref(buildViewHref(next, details));
    setMenuOpen(false);
  };

  const toggleTableDensity = () => {
    const nextDensity: TableDensity = tableDensity === 'normal'
      ? 'condensed'
      : tableDensity === 'condensed'
        ? 'extra-condensed'
        : 'normal';
    setTableDensity(nextDensity);
    try {
      window.localStorage.setItem('accounting-table-density', nextDensity);
    } catch {
      // The in-memory preference still applies for this session.
    }
  };

  const viewInvoice = (id: string, kind: InvoiceKind) => {
    pushHref(withInvoiceReturn(invoiceViewHref(id, kind), pathname + window.location.search));
  };

  const editInvoice = (id: string, kind: InvoiceKind) => {
    const invoice = invoices.find((item) => item.id === id);
    if (invoice?.status === 'settled' || invoice?.status === 'void') {
      notify(invoice.status === 'settled' ? 'فاکتور تسویه‌شده قابل ویرایش نیست.' : 'فاکتور باطل‌شده قابل ویرایش نیست.', 'info');
      viewInvoice(id, kind);
      return;
    }
    pushHref(withInvoiceReturn(buildViewHref(kind === 'sale' ? 'sale-new' : 'purchase-new', { invoiceId: id, invoiceMode: 'edit' }), searchParams.get('returnTo') || pathname + window.location.search));
  };

  const newInvoice = (kind: InvoiceKind, projectId?: string) => {
    pushHref(buildViewHref(kind === 'sale' ? 'sale-new' : 'purchase-new', { projectId }));
  };

  const openCustomerLedger = (customerId: string) => {
    pushHref(buildViewHref('ledger', { customerId }));
  };

  const openCheck = (checkId: string) => {
    pushHref(buildViewHref('checks', { checkId }));
  };

  const navigation: AccountingNavigation = {
    navigate,
    viewInvoice,
    editInvoice,
    newInvoice,
    openCustomerLedger,
    openCheck,
  };
  const isInvoiceEditor = view === 'sale-new' || view === 'purchase-new';
  const contentKey = pathname;

  return (
    <MotionConfig reducedMotion={preferences.reducedEffects ? 'always' : 'user'}><NavigationContext.Provider value={navigation}>
      <div className="app-shell" data-table-density={tableDensity}>
        <Sidebar active={view} onChange={navigate} open={menuOpen} onOpenChange={setMenuOpen} />
        <AnimatePresence>
          {isNavigationPending && (
            <motion.div
              key="route-progress"
              role="status"
              aria-label="در حال بارگذاری صفحه"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.18 } }}
              className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-1 overflow-hidden bg-sky-100/80"
            >
              <motion.div
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1/3 bg-sky-500"
                animate={{ x: ['-100%', '400%'] }}
                transition={{ duration: 1.1, ease: 'easeInOut', repeat: Infinity }}
              />
              <span className="sr-only">در حال بارگذاری صفحه...</span>
            </motion.div>
          )}
        </AnimatePresence>
        <main className="min-h-screen lg:mr-[275px]">
          <div className="mx-4"><AccountingRecoveryNotice /></div>
          <AppNavbar
            onSearch={() => { setMenuOpen(false); setSearchOpen(true); }}
            onLogout={onLogout ? () => requestPageLeave(onLogout) : undefined}
            onMenuToggle={() => setMenuOpen(true)}
            tableDensity={tableDensity}
            onTableDensityToggle={toggleTableDensity}
          >
            {hydrated ? (
              <Suspense fallback={null}>
                <TableDensityProvider value={tableDensity}>
                  <motion.div
                    key={contentKey}
                    variants={pageTransitionVariants}
                    initial="initial"
                    animate="animate"
                    className={isInvoiceEditor ? 'p-3 sm:p-5' : 'mx-auto max-w-[1500px] p-4 sm:p-6 lg:p-8'}
                  >
                    {children}
                  </motion.div>
                </TableDensityProvider>
              </Suspense>
            ) : (
              <div className="grid min-h-[calc(100dvh-4rem)] place-items-center bg-slate-50">
                <div className="text-center"><div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-slate-200 border-t-sky-600" /><div className="mt-4 text-sm font-bold text-slate-500">در حال بارگذاری اطلاعات حسابداری...</div></div>
              </div>
            )}
          </AppNavbar>
        </main>
        <GlobalSearchDialog
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onNavigate={navigate}
          onOpenHref={pushHref}
          onOpenCustomer={(customerId) => { openCustomerLedger(customerId); setMenuOpen(false); }}
          onOpenInvoice={(invoiceId, kind) => { viewInvoice(invoiceId, kind); setMenuOpen(false); }}
        />
      </div>
    </NavigationContext.Provider></MotionConfig>
  );
}
