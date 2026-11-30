'use client';
import { DocumentProductPicker } from '@/components/forms/document-product-picker';
import { productLinePatch, patchDocumentLine } from '@/lib/domain/document-line';
import { AccountingRecoveryNotice } from '@/components/accounting-recovery-notice';
import { useAsyncSubmission } from '@/hooks/use-persisted-action';
import { createGuestCustomer } from '@/lib/domain/customer';
import { useShallow } from 'zustand/react/shallow';

import { DataTable } from '@/components/ui/data-table';

import { useReservationClock } from '@/hooks/use-reservation-clock';
import { quoteExpired, quoteReservationItems } from '@/lib/domain/quote-reservations';
import { AppNavbarContent } from '@/components/app-navbar';
import { buildViewHref, installmentHref, withInvoiceReturn } from '@/components/app-routes';
import { requestPageLeave, useLeaveConfirmation } from '@/hooks/use-leave-confirmation';
import { UnsavedChangesBadge } from '@/components/ui/unsaved-changes';
import { NumberEdit } from '@/components/forms/document-number-edit';
import { PartyPicker } from '@/components/forms/party-picker';
import { InvoicePaymentDialog } from '@/components/invoice-payment-dialog';
import { InvoicePaymentHistoryButton } from '@/components/invoice-payment-history';
import ElectricBorder from '@/components/react-bits/electric-border';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormattedInput, formatCardNumber, formatIranIban, formatPostalCode, type TextInputFormat } from '@/components/ui/formatted-input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { Panel } from '@/components/ui/panel';
import { confirmDialog, notify, promptDialog } from '@/lib/feedback';
import { INVOICE_PAPER_SIZES, INVOICE_TEMPLATES } from '@/lib/invoice-templates';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { flushAccountingPersistence, isAccountingPersistencePending } from '@/lib/storage';
import { useAccountingStore } from '@/lib/store';
import type { Customer, Invoice, InvoiceItem, InvoiceKind, InvoicePaperSize, InvoiceTemplateId, Project } from '@/lib/types';
import { buildCustomerLedger, invoiceLineDiscount, invoiceLineGross, invoiceLineNet, invoiceOutstandingAmount, invoiceTotal, money, numberToPersianWords, settledForInvoice, uid } from '@/lib/utils';
import { ArrowDownToLine, ArrowRight, Ban, CheckCircle2, Copy, Edit3, Eye, History, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import toolStyles from './invoice-tools.module.css';

function blankInvoice(kind: InvoiceKind, customerName = '', number = '', businessProfileId = '', templateId: InvoiceTemplateId = 'classic', paperSize: InvoicePaperSize = 'A4', project?: Project, projectCustomer?: Customer): Invoice {
  const now = new Date().toISOString();
  return {
    id: uid('inv'),
    number,
    businessProfileId,
    templateId,
    paperSize,
    kind,
    status: 'draft',
    date: todayIso(),
    customerId: kind === 'sale' ? projectCustomer?.id || '' : '', customerName: kind === 'sale' ? projectCustomer?.name || customerName : customerName, customerPhone: kind === 'sale' ? projectCustomer?.phone || '' : '', customerAddress: kind === 'sale' ? projectCustomer?.address || '' : '', customerNationalId: kind === 'sale' ? projectCustomer?.nationalId || '' : '', customerEconomicCode: kind === 'sale' ? projectCustomer?.economicCode || '' : '', customerPostalCode: kind === 'sale' ? projectCustomer?.postalCode || '' : '',
    items: [{ id: uid('row'), description: '', details: '', unit: 'عدد', qty: 1, unitPrice: 0, discount: 0 }],
    discount: 0, tax: 0, shipping: 0, notes: '', ...(project ? { projectId: project.id } : {}), createdAt: now, updatedAt: now,
  };
}

function InvoiceAmount({ value, empty = false }: { value: number; empty?: boolean }) {
  return <span className="invoice-violet-amount" dir="ltr">{empty ? '' : money(value)}</span>;
}

export function InvoiceEditor({ kind, invoiceId, projectId, mode, returnTo, backLabel = 'بازگشت', onRequestEdit, onBack }: { kind: InvoiceKind; invoiceId?: string | null; projectId?: string | null; mode: 'view' | 'edit'; returnTo?: string; backLabel?: string; onRequestEdit?: () => void; onBack?: () => void }) {
  const router = useRouter();
  const reservationNow = useReservationClock();
  const submission = useAsyncSubmission();
  const { invoices, quotes, customers, projects, products, payments, checks, adjustments, returns, settings, upsertCustomer, reserveDocumentNumber, saveInvoiceDraft, setInvoiceTemplate, setInvoicePaperSize, finalizeInvoice, reviseInvoice, voidInvoice } = useAccountingStore(useShallow((state) => ({ invoices: state.invoices, quotes: state.quotes, customers: state.customers, projects: state.projects, products: state.products, payments: state.payments, checks: state.checks, adjustments: state.adjustments, returns: state.returns, settings: state.settings, upsertCustomer: state.upsertCustomer, reserveDocumentNumber: state.reserveDocumentNumber, saveInvoiceDraft: state.saveInvoiceDraft, setInvoiceTemplate: state.setInvoiceTemplate, setInvoicePaperSize: state.setInvoicePaperSize, finalizeInvoice: state.finalizeInvoice, reviseInvoice: state.reviseInvoice, voidInvoice: state.voidInvoice })));
  const initialProject = projectId ? projects.find((item) => item.id === projectId) : undefined;
  const initialProjectCustomer = initialProject ? customers.find((item) => item.id === initialProject.customerId) : undefined;
  const selectedInvoice = useMemo(() => invoices.find((i) => i.id === invoiceId && i.kind === kind), [invoices, invoiceId, kind]);
  const [invoice, setInvoice] = useState<Invoice>(() => selectedInvoice ? structuredClone(selectedInvoice) : blankInvoice(kind, '', '', '', settings.defaultInvoiceTemplateId, settings.defaultInvoicePaperSize, initialProject, initialProjectCustomer));
  const draftBaseline = useRef(draftSignature(invoice));
  const linkedQuote = quotes.find((quote) => quote.linkedInvoiceId === invoice.id || quote.id === invoice.quoteId);
  const existing = useMemo(() => invoices.find((item) => item.id === invoice.id), [invoices, invoice.id]);
  const [savedFlash, setSavedFlash] = useState(false);
  const [paymentAction, setPaymentAction] = useState<{ documentNumber: string } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLayout, setPreviewLayout] = useState<{ templateId: InvoiceTemplateId; paperSize: InvoicePaperSize } | null>(null);
  const [showFields, setShowFields] = useState(mode === 'edit');
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setShowFields(mode === 'edit');
    setPreviewOpen(false);
    setHistoryOpen(false);
    setPaymentAction(null);
  }, [invoiceId, mode]);

  useEffect(() => {
    if (selectedInvoice) {
      setInvoice(structuredClone(selectedInvoice));
      return;
    }
    if (invoiceId) return;
    const blank = blankInvoice(kind, '', reserveDocumentNumber(kind), settings.defaultBusinessProfileId, settings.defaultInvoiceTemplateId, settings.defaultInvoicePaperSize, initialProject, initialProjectCustomer);
    draftBaseline.current = draftSignature(blank);
    setInvoice(blank);
  }, [selectedInvoice?.id, invoiceId, kind, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isAccountingPersistencePending() && mode !== 'view') return;
    if (selectedInvoice && invoice.id === selectedInvoice.id && (mode === 'view' || selectedInvoice.status === 'settled' || selectedInvoice.status === 'void' || selectedInvoice.status !== invoice.status)) {
      setInvoice(structuredClone(selectedInvoice));
    }
  }, [selectedInvoice, invoice.id, invoice.status, mode]);

  const grossSubtotal = invoice.items.reduce((sum, item) => sum + invoiceLineGross(item), 0);
  const lineDiscountTotal = invoice.items.reduce((sum, item) => sum + invoiceLineDiscount(item), 0);
  const subtotal = invoice.items.reduce((sum, item) => sum + invoiceLineNet(item), 0);
  const showLineSubtotals = grossSubtotal !== subtotal;
  const total = invoiceTotal(invoice);
  const customer = customers.find((c) => c.id === invoice.customerId);
  const templateId = (previewOpen ? previewLayout?.templateId : undefined) ?? invoice.templateId;
  const paperSize: InvoicePaperSize = (previewOpen ? previewLayout?.paperSize : undefined) ?? (invoice.paperSize === 'A5' ? 'A5' : 'A4');
  const isOfficialTemplate = templateId === 'official';
  const isStorefrontTemplate = templateId === 'storefront';
  const isGreenBrandTemplate = templateId === 'green-brand';
  const customerLedger = useMemo(
    () => customer ? buildCustomerLedger(customer, invoices, payments, checks, adjustments, returns) : [],
    [customer, invoices, payments, checks, adjustments, returns]
  );
  const invoiceLedgerIndex = customerLedger.findIndex((entry) => entry.invoiceId === invoice.id);
  const previousCustomerBalance = invoiceLedgerIndex >= 0
    ? customerLedger[invoiceLedgerIndex - 1]?.balance ?? 0
    : customerLedger[customerLedger.length - 1]?.balance ?? Number(customer?.openingBalance || 0);
  const businessProfile = settings.businessProfiles.find((profile) => profile.id === invoice.businessProfileId)
    || settings.businessProfiles.find((profile) => profile.id === settings.defaultBusinessProfileId)
    || settings.businessProfiles[0];
  const invoiceTitle = invoice.kind === 'sale' ? (businessProfile?.invoiceTitle || 'فاکتور فروش') : 'فاکتور خرید';
  const currentStatus = existing?.status || invoice.status;
  const isDraft = currentStatus === 'draft';
  const isVoid = currentStatus === 'void';
  const isSettled = currentStatus === 'settled';
  const isPartial = currentStatus === 'partial';
  const isPosted = !isDraft && !isVoid;
  const canEdit = mode === 'edit' && !isVoid && !isSettled;
  const isReadOnly = mode === 'view' || isVoid || isSettled;
  const fieldsVisible = showFields && !isVoid && !isSettled;
  const paperPrintView = previewOpen || !fieldsVisible;
  const financialActionsLocked = canEdit || submission.busy;
  const isDirty = !!existing && invoiceEditableSignature(existing) !== invoiceEditableSignature(invoice);
  const hasUnsavedChanges = canEdit && (existing ? isDirty : draftBaseline.current !== draftSignature(invoice));
  useLeaveConfirmation(hasUnsavedChanges);
  const listHref = buildViewHref(kind === 'sale' ? 'sales' : 'purchases');
  const goTo = (href: string) => requestPageLeave(() => router.push(href));
  const relatedProject = projects.find((project) => project.id === invoice.projectId);
  const relatedReturns = returns.filter((document) => document.originalInvoiceId === invoice.id);
  const outstanding = existing ? invoiceOutstandingAmount(existing, payments, checks, returns, adjustments) : 0;
  const settledAmount = existing ? settledForInvoice(existing, payments, checks) : 0;
  const greenInvoiceRemaining = isVoid ? 0 : existing ? outstanding : total;
  const greenBalanceToDate = previousCustomerBalance + (invoice.kind === 'sale' ? greenInvoiceRemaining : -greenInvoiceRemaining);
  const statusLabel = currentStatus === 'draft' ? 'پیش‌نویس' : currentStatus === 'partial' ? 'بخشی تسویه' : currentStatus === 'settled' ? 'تسویه‌شده' : currentStatus === 'void' ? 'باطل' : 'قطعی';
  const statusClass = currentStatus === 'draft' ? '' : currentStatus === 'void' ? 'bg-rose-50 text-rose-700' : currentStatus === 'partial' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700';
  const startPayment = () => {
    if (financialActionsLocked || isDirty) return;
    const direction = invoice.kind === 'sale' ? 'receipt' : 'payment';
    setPaymentAction({ documentNumber: reserveDocumentNumber(direction) });
  };

  const patch = <K extends keyof Invoice>(key: K, value: Invoice[K]) => {
    if (!canEdit || (isPartial && key !== 'notes')) return;
    setInvoice((x) => ({ ...x, [key]: value, updatedAt: new Date().toISOString() }));
  };
  const patchItem = (id: string, values: Partial<InvoiceItem>) => {
    if (!canEdit || isPartial) return;
    setInvoice((x) => ({ ...x, items: patchDocumentLine(x.items, id, values), updatedAt: new Date().toISOString() }));
  };
  const chooseTemplate = (templateId: InvoiceTemplateId) => {
    if (existing) {
      const result = setInvoiceTemplate(invoice.id, templateId);
      if (!result.ok) {
        notify(result.message || 'تغییر قالب فاکتور انجام نشد.', 'error');
        return;
      }
      setInvoice((current) => ({
        ...current,
        templateId,
        updatedAt: result.invoice?.updatedAt || new Date().toISOString(),
        auditTrail: result.invoice?.auditTrail || current.auditTrail,
      }));
      return;
    }
    setInvoice((current) => ({ ...current, templateId, updatedAt: new Date().toISOString() }));
  };

  const choosePaperSize = (paperSize: InvoicePaperSize) => {
    if (existing) {
      const result = setInvoicePaperSize(invoice.id, paperSize);
      if (!result.ok) {
        notify(result.message || 'تغییر اندازه کاغذ فاکتور انجام نشد.', 'error');
        return;
      }
      setInvoice((current) => ({
        ...current,
        paperSize,
        updatedAt: result.invoice?.updatedAt || new Date().toISOString(),
        auditTrail: result.invoice?.auditTrail || current.auditTrail,
      }));
      return;
    }
    setInvoice((current) => ({ ...current, paperSize, updatedAt: new Date().toISOString() }));
  };

  const chooseCustomer = (id: string) => {
    if (!canEdit || isPartial) return;
    const c = useAccountingStore.getState().customers.find((x) => x.id === id);
    if (!c) return patch('customerId', '');
    setInvoice((x) => ({ ...x, customerId: c.id, customerName: c.name, customerPhone: c.phone, customerAddress: c.address, customerNationalId: c.nationalId, customerEconomicCode: c.economicCode, customerPostalCode: c.postalCode }));
  };

  const chooseProject = (id: string) => {
    if (!canEdit || isPartial) return;
    if (!id) return patch('projectId', undefined);
    const project = projects.find((item) => item.id === id);
    if (!project) return;
    const projectCustomer = customers.find((item) => item.id === project.customerId);
    setInvoice((current) => ({
      ...current,
      projectId: project.id,
      ...(invoice.kind === 'sale' && projectCustomer ? {
        customerId: projectCustomer.id,
        customerName: projectCustomer.name,
        customerPhone: projectCustomer.phone,
        customerAddress: projectCustomer.address,
        customerNationalId: projectCustomer.nationalId,
        customerEconomicCode: projectCustomer.economicCode,
        customerPostalCode: projectCustomer.postalCode,
      } : {}),
      updatedAt: new Date().toISOString(),
    }));
  };

  const ensureInvoiceCustomer = (source: Invoice): Invoice | null => {
    if (source.customerId && customers.some((item) => item.id === source.customerId)) return source;
    if (!source.customerName.trim()) {
      notify('نام طرف حساب را وارد کنید یا یک طرف حساب انتخاب کنید.', 'error');
      return null;
    }
    const customer = createGuestCustomer({
      ...(source.customerId ? { id: source.customerId } : {}),
      name: source.customerName.trim(),
      kind: source.kind === 'sale' ? 'customer' : 'supplier',
      status: 'active',
      phone: source.customerPhone || '',
      address: source.customerAddress || '',
      nationalId: source.customerNationalId || '',
      economicCode: source.customerEconomicCode || '',
      postalCode: source.customerPostalCode || '',
      openingBalance: 0,
      notes: 'طرف حساب ساخته‌شده هنگام ثبت فاکتور',
    });
    upsertCustomer(customer);
    const updated = { ...source, customerId: customer.id, customerName: customer.name };
    setInvoice(updated);
    return updated;
  };

  const chooseProduct = (rowId: string, productId: string) => {
    if (!canEdit || isPartial) return;
    const p = products.find((x) => x.id === productId);
    patchItem(rowId, productLinePatch(p, invoice.kind));
  };

  const showSaved = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1200);
  };

  const persistRecord = async () => {
    if (!canEdit) return null;
    if (isVoid) return null;

    const invoiceWithCustomer = ensureInvoiceCustomer(invoice);
    if (!invoiceWithCustomer) return null;

    if (isDraft) {
      const result = saveInvoiceDraft(invoiceWithCustomer);
      if (!result.ok || !result.invoice) {
        notify(result.message || 'ذخیره فاکتور انجام نشد.', 'error');
        return null;
      }
      try { await flushAccountingPersistence(); } catch (error) { notify(error instanceof Error ? error.message : 'ذخیره انجام نشد؛ فرم حفظ شد.', 'error'); return null; }
      setInvoice(structuredClone(result.invoice));
      showSaved();
      return result.invoice;
    }

    if (!existing || invoiceEditableSignature(existing) === invoiceEditableSignature(invoiceWithCustomer)) {
      notify('تغییری برای ثبت Revision وجود ندارد.', 'info');
      return existing || invoice;
    }

    const reason = await promptDialog(
      isPartial ? 'فاکتور بخشی‌تسویه فقط از نظر توضیحات قابل ویرایش است. دلیل این تغییر را وارد و تأیید کنید:' : 'دلیل ویرایش سند قطعی را وارد کنید:',
      { title: 'ثبت Revision', confirmLabel: 'ثبت Revision', placeholder: 'دلیل ویرایش...' }
    );
    if (!reason?.trim()) return null;
    const result = reviseInvoice(invoiceWithCustomer, reason);
    if (!result.ok || !result.invoice) {
      notify(result.message || 'ثبت Revision انجام نشد.', 'error');
      return null;
    }
    try { await flushAccountingPersistence(); } catch (error) { notify(error instanceof Error ? error.message : 'ذخیره انجام نشد؛ فرم حفظ شد.', 'error'); return null; }
    setInvoice(structuredClone(result.invoice));
    showSaved();
    return result.invoice;
  };

  const persist = () => submission.run(persistRecord);

  const openInstallments = () => submission.run(async () => {
    if (submission.busy || !existing) return;
    if (hasUnsavedChanges) return;
    router.push(withInvoiceReturn(installmentHref(existing.id) + '&returnMode=' + mode, returnTo || ''));
  });

  const previewPrint = () => {
    setPreviewLayout({ templateId: invoice.templateId, paperSize });
    setPreviewOpen(true);
  };

  const print = () => submission.run(async () => {
    if (isReadOnly) {
      window.print();
      return;
    }
    if (isVoid) {
      window.print();
      return;
    }

    if (isDraft) {
      const invoiceWithCustomer = ensureInvoiceCustomer(invoice);
      if (!invoiceWithCustomer) return;
      const approved = await confirmDialog(
        `فاکتور ${invoiceWithCustomer.kind === 'sale' ? 'فروش' : 'خرید'} ${invoiceWithCustomer.number} به مبلغ ${money(invoiceTotal(invoiceWithCustomer))} ${settings.currency} قطعی می‌شود و اثر حسابداری و موجودی آن ثبت خواهد شد. بعد از ثبت، اصلاح سند از مسیر Revision انجام می‌شود. ادامه می‌دهید؟`,
        { title: 'تأیید ثبت نهایی فاکتور', confirmLabel: 'ثبت نهایی و چاپ' }
      );
      if (!approved) return;
      const result = finalizeInvoice(invoiceWithCustomer);
      if (!result.ok || !result.invoice) {
        notify(result.message || 'ثبت نهایی فاکتور انجام نشد.', 'error');
        return;
      }
      try {
        await flushAccountingPersistence();
      } catch (error) {
        notify(error instanceof Error ? error.message : 'ثبت قطعی روی سرور انجام نشد؛ پیش‌نویس را بررسی کنید.', 'error');
        return;
      }
      setInvoice(structuredClone(result.invoice));
      window.setTimeout(() => window.print(), 120);
      return;
    }

    if (isDirty && !(await persistRecord())) return;
    try {
      await flushAccountingPersistence();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'ذخیره فاکتور روی سرور انجام نشد؛ اطلاعات فرم حفظ شده است.', 'error');
      return;
    }
    window.setTimeout(() => window.print(), 80);
  });

  const voidCurrent = () => submission.run(async () => {
    if (!canEdit || !isPosted || isSettled || isDirty) return;
    const reason = await promptDialog('دلیل ابطال فاکتور را وارد کنید:', { title: 'ابطال فاکتور', confirmLabel: 'ابطال سند', danger: true, placeholder: 'دلیل ابطال...' });
    if (!reason?.trim()) return;
    const result = voidInvoice(invoice.id, reason);
    if (!result.ok || !result.invoice) {
      notify(result.message || 'ابطال فاکتور انجام نشد.', 'error');
      return;
    }
    try { await flushAccountingPersistence(); } catch (error) { notify(error instanceof Error ? error.message : 'ذخیره ابطال انجام نشد.', 'error'); return; }
    setInvoice(structuredClone(result.invoice));
  });

  const duplicate = () => {
    if (!canEdit || isPartial) return;
    const now = new Date().toISOString();
    setInvoice({
      ...invoice,
      id: uid('inv'),
      quoteId: undefined,
      number: reserveDocumentNumber(invoice.kind),
      status: 'draft',
      date: todayIso(),
      revision: 0,
      finalizedAt: undefined,
      voidedAt: undefined,
      voidReason: undefined,
      auditTrail: [],
      createdAt: now,
      updatedAt: now,
    });
  };

  const addRow = () => {
    if (!canEdit || isPartial) return;
    patch('items', [...invoice.items, { id: uid('row'), description: '', details: '', unit: 'عدد', qty: 1, unitPrice: 0, discount: 0 }]);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void persist();
        return;
      }
      if (modifier && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        void print();
        return;
      }
      if (modifier && event.key === 'Enter') {
        event.preventDefault();
        addRow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (invoiceId && !selectedInvoice) return <Panel className="mx-auto max-w-lg space-y-3">
    <AppNavbarContent title="فاکتور پیدا نشد" />
    <h2 className="font-black">فاکتور پیدا نشد</h2>
    <p className="text-sm text-slate-600">ممکن است سند حذف شده باشد یا لینک به دفتر دیگری تعلق داشته باشد.</p>
    <Button onClick={() => router.replace(listHref)}>بازگشت به فهرست فاکتورها</Button>
  </Panel>;

  const editor = <div dir="rtl" className={'invoice-editor-root invoice-editor-layout space-y-4' + (previewOpen ? ' invoice-preview-active' : '') + (paperPrintView ? ' invoice-print-view' : '')}>
    <div className="invoice-editor-alert screen-only empty:hidden"><AccountingRecoveryNotice /></div>
    <style>{`@media print { @page { size: ${paperSize} portrait; margin: ${paperSize === 'A5' ? '5mm' : '8mm 8mm 10mm'}; } }`}</style>
    {previewOpen ? <div className="invoice-preview-toolbar screen-only" data-paper-size={paperSize}>
      <Button variant="outline" onClick={() => setPreviewOpen(false)}><ArrowRight className="h-4 w-4" /> بازگشت به فاکتور</Button>
      <select className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-sm" value={templateId} aria-label="قالب پیش‌نمایش" onChange={(event) => setPreviewLayout({ templateId: event.target.value as InvoiceTemplateId, paperSize })}>
        {INVOICE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
      </select>
      <InvoicePaperSizeSelect value={paperSize} onChange={(size) => setPreviewLayout({ templateId, paperSize: size })} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={submission.busy} onClick={print}><Printer className="h-4 w-4" /> {canEdit && isDraft ? 'ثبت نهایی و چاپ' : 'چاپ'}</Button>
      </div>
    </div> : <AppNavbarContent
      title={`${isReadOnly ? 'نمایش' : isPartial ? 'ویرایش محدود' : existing ? 'ویرایش' : 'ثبت'} فاکتور ${invoice.kind === 'sale' ? 'فروش' : 'خرید'}`}
      subtitle={isReadOnly ? 'اطلاعات فاکتور فقط برای مشاهده باز شده است.' : existing ? 'همین فرم نسخه قابل چاپ فاکتور است.' : 'اطلاعات را تکمیل کنید؛ می‌توانید پیش‌نویس را ذخیره یا فاکتور را ثبت نهایی کنید.'}
      leading={<>
        {onBack && <Button variant="ghost" size="sm" onClick={() => requestPageLeave(onBack)}><ArrowRight className="h-4 w-4" />{backLabel}</Button>}
        <Badge className={statusClass}>{statusLabel}{(invoice.revision || 0) > 1 ? ` · R${invoice.revision}` : ''}</Badge>
        {canEdit && <Badge className="border border-sky-300 bg-sky-100 text-sky-800">{isPartial ? 'ویرایش محدود' : 'در حال ویرایش'}</Badge>}
      </>}
    />}

    {isPartial && mode === 'edit' && <Alert className="invoice-editor-alert screen-only mx-auto max-w-[210mm] rounded-xl border-amber-200 bg-amber-50 text-amber-900"><AlertDescription>این فاکتور بخشی‌تسویه است. فقط توضیحات قابل تغییر است و ثبت آن به وارد کردن دلیل و تأیید Revision نیاز دارد.</AlertDescription></Alert>}
    {isDraft && linkedQuote?.reserveStock && <Alert className="invoice-editor-alert screen-only mx-auto max-w-[210mm]"><AlertDescription>{quoteReservationItems({ products, quotes, invoices }, linkedQuote, reservationNow).length ? 'کالاهای این پیش‌نویس تا ' + formatPersianDate(linkedQuote.validUntil || '') + ' رزرو هستند؛ با قطعی‌شدن، رزرو به خروج کالا تبدیل می‌شود.' : quoteExpired(linkedQuote, reservationNow) ? 'اعتبار رزرو تمام شده است؛ ثبت قطعی به موجودی قابل فروش فعلی وابسته است.' : 'رزرو این پیش‌نویس لغو شده است؛ ثبت قطعی به موجودی قابل فروش فعلی وابسته است.'}</AlertDescription></Alert>}
    {isSettled && <Alert className="invoice-editor-alert screen-only mx-auto max-w-[210mm] rounded-xl border-emerald-200 bg-emerald-50 text-emerald-900"><AlertDescription>این فاکتور تسویه شده است و ویرایش آن غیرفعال است.</AlertDescription></Alert>}

    {!previewOpen && <Panel padding="sm" className="invoice-editor-tools screen-only mx-auto w-full max-w-[210mm]" spotlight={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div><div className="text-sm font-black text-slate-900">ابزارهای فاکتور</div><div className="text-xs text-slate-500">شماره {invoice.number || 'جدید'} · {statusLabel}</div></div>
        <UnsavedChangesBadge visible={hasUnsavedChanges} />
        {savedFlash && <span className="flex items-center gap-1 text-xs font-bold text-emerald-600"><CheckCircle2 className="h-4 w-4" /> ذخیره شد</span>}
      </div>
      <div className={'invoice-tool-actions mt-3 ' + toolStyles.groups}>
        <fieldset className={toolStyles.settings}>
          <legend>قالب و کاغذ</legend>
        <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
          <span>{existing ? 'قالب ذخیره‌شده' : 'قالب'}</span>
          <select className="h-9 min-w-[130px] rounded-xl border border-slate-200 bg-white px-2 text-sm" value={invoice.templateId} onChange={(event) => chooseTemplate(event.target.value as InvoiceTemplateId)} aria-label="قالب این فاکتور">
            {INVOICE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
        </label>
        <InvoicePaperSizeSelect value={paperSize} onChange={choosePaperSize} />
        <p className="text-xs text-slate-500">{existing ? 'قالب و کاغذ این بخش روی سند ذخیره می‌شوند. انتخاب‌ها در پیش‌نمایش موقت‌اند.' : 'قالب و کاغذ هنگام ذخیره یا ثبت نهایی روی سند ثبت می‌شوند.'}</p>
        </fieldset>
        {(canEdit || (mode === 'view' && existing && !isSettled && !isVoid)) && <fieldset className={toolStyles.group} data-tone="edit">
          <legend>ویرایش سند</legend>
        {mode === 'view' && existing && !isSettled && !isVoid && <Button variant="outline" size="sm" onClick={onRequestEdit}><Edit3 className="h-4 w-4" /> {isPartial ? 'ویرایش محدود' : 'ویرایش فاکتور'}</Button>}
        {canEdit && !isPartial && <Button variant="outline" size="sm" onClick={duplicate}><Copy className="h-4 w-4" /> کپی فاکتور</Button>}
        {canEdit && <Button variant="outline" size="sm" data-intent="primary" onClick={persist} title="Ctrl/Cmd + S"><Save className="h-4 w-4" /> {isDraft ? 'ذخیره پیش‌نویس' : 'ثبت Revision'}</Button>}
        {canEdit && isPosted && !isSettled && <Button variant="danger" size="sm" data-intent="danger" disabled={isDirty || submission.busy} title={isDirty ? 'ابتدا تغییرات را ثبت کنید.' : undefined} onClick={voidCurrent}><Ban className="h-4 w-4" /> ابطال</Button>}
        {canEdit && existing && <Button variant="outline" size="sm" disabled={isDirty || submission.busy} title={isDirty ? 'ابتدا تغییرات را ثبت کنید.' : undefined} onClick={() => router.replace(withInvoiceReturn(buildViewHref(invoice.kind === 'sale' ? 'sale-new' : 'purchase-new', { invoiceId: existing.id, invoiceMode: 'view' }), returnTo || ''))}><CheckCircle2 className="h-4 w-4" /> پایان ویرایش</Button>}
        </fieldset>}
        <fieldset className={toolStyles.group} data-tone="payment" disabled={financialActionsLocked} aria-describedby={canEdit ? 'invoice-financial-actions-hint' : undefined}>
          <legend>تسویه و سوابق</legend>
        {canEdit && <p id="invoice-financial-actions-hint" className={toolStyles.lockHint}>هنگام ویرایش غیرفعال است. پس از ثبت تغییرات، «پایان ویرایش» را بزنید.</p>}
        {existing && isPosted && outstanding > 0 && <Button variant="outline" size="sm" data-intent="primary" disabled={isDirty} title={isDirty ? 'ابتدا تغییرات را ثبت کنید.' : undefined} onClick={startPayment}><ArrowDownToLine className="h-4 w-4" />{invoice.kind === 'sale' ? 'دریافت / تسویه' : 'پرداخت / تسویه'}</Button>}
        {existing && currentStatus !== 'draft' && <InvoicePaymentHistoryButton invoiceId={existing.id} showLabel />}
        <Button variant="outline" size="sm" onClick={() => { if (!financialActionsLocked) setHistoryOpen(true); }}><History className="h-4 w-4" /> تاریخچه سند</Button>
        </fieldset>
        <fieldset className={toolStyles.group} data-tone="display">
          <legend>نمایش و چاپ</legend>
        <Button variant="outline" size="sm" onClick={previewPrint}><Eye className="h-4 w-4" /> پیش‌نمایش چاپ</Button>
        {!isSettled && !isVoid && <Button variant="outline" size="sm" aria-pressed={fieldsVisible} onClick={() => setShowFields((value) => !value)}>
          {fieldsVisible ? <Eye className="h-4 w-4" /> : <Edit3 className="h-4 w-4" />}{fieldsVisible ? 'نمای چاپی فاکتور' : 'نمای فرم فاکتور'}
        </Button>}
        <Button disabled={submission.busy} size="sm" data-intent="primary" onClick={print} title="Ctrl/Cmd + P"><Printer className="h-4 w-4" /> {canEdit && isDraft ? 'ثبت نهایی و چاپ' : isVoid ? 'چاپ نسخه باطل' : 'چاپ'}</Button>
        </fieldset>
      </div>
      <div className="mt-3 grid gap-2 border-t border-slate-200 pt-3">
        <h2 className="text-xs font-black text-slate-700">مرتبط با این سند</h2>
        {customer && <Button variant="outline" size="sm" onClick={() => goTo(buildViewHref('ledger', { customerId: customer.id }))}>دفتر حساب {customer.name}</Button>}
        {relatedProject && <Button variant="outline" size="sm" onClick={() => goTo(buildViewHref('projects', { projectId: relatedProject.id }))}>پروژه · {relatedProject.title}</Button>}
        {linkedQuote && <Button variant="outline" size="sm" onClick={() => goTo(buildViewHref('quotes', { quoteId: linkedQuote.id }))}>پیش‌فاکتور · {linkedQuote.number}</Button>}
        {relatedReturns.map((document) => <Button key={document.id} variant="outline" size="sm" onClick={() => goTo(buildViewHref('returns', { recordId: document.id }))}>مرجوعی · {document.number}</Button>)}
        {existing && invoice.kind === 'sale' && <Button disabled={submission.busy || hasUnsavedChanges} title={hasUnsavedChanges ? 'ابتدا تغییرات را ذخیره کنید.' : undefined} variant="outline" size="sm" onClick={openInstallments}>سررسید و اقساط{invoice.installments?.length ? ' (' + invoice.installments.length + ')' : ''}</Button>}
        {existing && isPosted && mode === 'view' && <Button variant="outline" size="sm" onClick={() => goTo('/returns?fromInvoiceId=' + encodeURIComponent(existing.id))}>ثبت مرجوعی</Button>}
        {businessProfile && <Button variant="ghost" size="sm" onClick={() => goTo(buildViewHref('business-profiles') + '?profileId=' + encodeURIComponent(businessProfile.id))}>مشخصات پروفایل صادرکننده</Button>}
        <Button variant="ghost" size="sm" onClick={() => goTo(listHref)}>فهرست فاکتورهای {kind === 'sale' ? 'فروش' : 'خرید'}</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
        <label className="min-w-48 flex-1 space-y-1 text-xs font-bold text-slate-600">پروژه مرتبط{canEdit && !isPartial ? <select className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm" value={invoice.projectId || ''} onChange={(event) => chooseProject(event.target.value)}><option value="">بدون پروژه</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select> : <span className="block py-2 text-sm font-medium text-slate-800">{projects.find((project) => project.id === invoice.projectId)?.title || 'بدون پروژه'}</span>}<span className="block text-[11px] font-normal text-slate-500">{invoice.kind === 'sale' ? 'در فاکتور فروش، طرف‌حساب همان پروژه انتخاب می‌شود.' : 'اتصال پروژه، طرف‌حساب تأمین‌کننده را تغییر نمی‌دهد.'}</span></label>
      </div>
    </Panel>}

    <div className="print-surface invoice-paper relative" data-template={templateId} data-paper-size={paperSize} data-editing={canEdit && !paperPrintView ? 'true' : undefined}>
      {canEdit && !paperPrintView && <>
        <ElectricBorder className="invoice-edit-border screen-only" color="#51c187" speed={0.6} chaos={0.02} borderRadius={5} />
        <span className="invoice-edit-label screen-only"><Edit3 className="h-3.5 w-3.5" /> {isPartial ? 'ویرایش محدود فاکتور' : 'در حال ویرایش فاکتور'}</span>
      </>}
      {isDraft && <div className="print-only print-watermark text-slate-500">پیش‌نویس</div>}
      {isVoid && <div className="print-only print-watermark text-rose-500">باطل</div>}
      {isVoid && <Alert variant="destructive" className="screen-only mb-4 rounded-xl border-rose-200 bg-rose-50 text-sm font-bold text-rose-700 [&>svg]:text-rose-700"><AlertDescription>این فاکتور باطل شده است.{invoice.voidReason ? ' دلیل: ' + invoice.voidReason : ''}</AlertDescription></Alert>}
      <fieldset disabled={isReadOnly || isPartial} className="contents">
      {templateId === 'violet-ledger' && <div className="invoice-violet-edge invoice-violet-edge-top" aria-hidden="true" />}
      <div className="invoice-parties-layout">
      <header className="invoice-party-block invoice-issuer-block mb-3">
        <Panel variant="subtle" padding="sm" className="screen-only mb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><div className="text-xs font-black text-sky-800">پروفایل صادرکننده</div><div className="text-[10px] text-slate-500">این انتخاب روی خود فاکتور ذخیره می‌شود.</div></div>
            <select className="h-9 min-w-[220px] rounded-xl border border-sky-200 bg-white px-3 text-sm font-bold" value={invoice.businessProfileId} onChange={(e) => patch('businessProfileId', e.target.value)}>
              {settings.businessProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}{profile.id === settings.defaultBusinessProfileId ? ' — پیش‌فرض' : ''}</option>)}
            </select>
          </div>
        </Panel>
        {isGreenBrandTemplate && <div className="invoice-green-masthead">
          <div className="invoice-green-titlebox invoice-type-title"><EditableText value={invoiceTitle} className="invoice-green-title" readOnly={invoice.kind === 'purchase'} /></div>
          <div className="invoice-green-brand">
            <div className="invoice-green-logo">{businessProfile?.logoImage ? <img src={businessProfile.logoImage} alt="لوگوی صادرکننده" /> : <span>{(businessProfile?.businessName || businessProfile?.label || 'ف').trim().slice(0, 1)}</span>}</div>
            <EditableText value={businessProfile?.businessName || businessProfile?.label || 'نام فروشگاه'} className="invoice-green-brand-name invoice-type-brand" />
          </div>
          <div className="invoice-green-seller-contact">
            <InfoLine label="تلفن" value={businessProfile?.phone || ''} valueDirection="rtl" />
            <InfoLine label="آدرس" value={businessProfile?.address || ''} />
          </div>
        </div>}
        {isStorefrontTemplate && <div className="invoice-storefront-masthead">
          <div className="invoice-storefront-brand">
            <EditableText value={businessProfile?.businessName || businessProfile?.label || 'نام فروشگاه'} className="invoice-storefront-store-name invoice-type-brand" />
            <EditableText value={invoiceTitle} className="invoice-storefront-title invoice-type-title" readOnly={invoice.kind === 'purchase'} />
          </div>
          <div className="invoice-storefront-seller-contact">
            <InfoLine label="تلفن" value={businessProfile?.phone || ''} valueDirection="rtl" />
            <InfoLine label="آدرس" value={businessProfile?.address || ''} />
          </div>
        </div>}
        {isOfficialTemplate && <div className="invoice-official-masthead invoice-type-title"><EditableText value={invoiceTitle} className="invoice-official-title" readOnly={invoice.kind === 'purchase'} /></div>}
        {templateId === 'violet-ledger' && <div className="invoice-violet-masthead">
          <div className="invoice-violet-title invoice-type-title"><EditableText value={invoiceTitle} className="invoice-violet-title-input" readOnly={invoice.kind === 'purchase'} /></div>
          <div className="invoice-violet-logo">{businessProfile?.logoImage ? <img src={businessProfile.logoImage} alt="لوگوی صادرکننده" /> : <span>محل لوگو</span>}</div>
          <div className="invoice-violet-document-meta">
            <InfoLine label="شماره فاکتور" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="invoice-violet-date"><span className="font-bold">تاریخ</span><span className="screen-only"><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></span><span className="print-only">{formatPersianDate(invoice.date)}</span></div>
          </div>
        </div>}
        {templateId === 'violet-ledger' && <div className="invoice-violet-divider" aria-hidden="true" />}
        {templateId === 'blue-ledger' && <div className="invoice-reference-masthead">
          <div className="invoice-reference-titlebar invoice-type-title"><EditableText value={invoiceTitle} className="invoice-reference-title" readOnly={invoice.kind === 'purchase'} /></div>
          <div className="invoice-reference-logo">
            {businessProfile?.logoImage ? <img src={businessProfile.logoImage} alt="لوگوی صادرکننده" /> : <span>لوگوی شرکت شما</span>}
          </div>
          <div className="invoice-reference-meta">
            <InfoLine label="شماره" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="invoice-reference-date">
              <div className="screen-only flex items-center gap-2"><span className="shrink-0 font-bold">تاریخ:</span><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></div>
              <div className="print-only"><b>تاریخ:</b> {formatPersianDate(invoice.date)}</div>
            </div>
          </div>
        </div>}
        <div className="invoice-reference-party-title">{invoice.kind === 'sale' ? 'مشخصات فروشنده' : 'مشخصات خریدار'}</div>
        {templateId !== 'blue-ledger' && templateId !== 'violet-ledger' && !isOfficialTemplate && !isStorefrontTemplate && !isGreenBrandTemplate && <EditableText value={invoiceTitle} className="invoice-type-title mx-auto max-w-[320px] text-center text-[22px] font-black" readOnly={invoice.kind === 'purchase'} />}
        {isGreenBrandTemplate ? null : isStorefrontTemplate ? null : isOfficialTemplate ? <div className="invoice-official-party-content invoice-official-seller-content">
          <div className="invoice-official-party-main">
            <InfoLine label={invoice.kind === 'sale' ? 'فروشنده' : 'خریدار'} value={businessProfile?.businessName || ''} hideWhenEmptyForPrint />
            <InfoLine label="تلفن" value={businessProfile?.phone || ''} valueDirection="rtl" hideWhenEmptyForPrint />
            <InfoLine label="آدرس" value={businessProfile?.address || ''} hideWhenEmptyForPrint />
          </div>
          <div className="invoice-official-party-codes">
            <InfoLine label="شناسه ملی" value={businessProfile?.nationalId || ''} format="nationalId" hideWhenEmptyForPrint />
            <InfoLine label="کد اقتصادی" value={businessProfile?.economicCode || ''} format="economicCode" hideWhenEmptyForPrint />
            <InfoLine label="کدپستی" value={businessProfile?.postalCode || ''} format="postalCode" hideWhenEmptyForPrint />
          </div>
        </div> : templateId === 'violet-ledger' ? <div className="invoice-violet-party-fields invoice-violet-issuer-fields">
          <InfoLine label={invoice.kind === 'sale' ? 'ارائه‌دهنده' : 'خریدار'} value={businessProfile?.businessName || ''} />
          <InfoLine label="شماره تماس" value={businessProfile?.phone || ''} valueDirection="rtl" />
          <InfoLine label="کد اقتصادی" value={businessProfile?.economicCode || ''} format="economicCode" />
          <div className="invoice-violet-party-address"><InfoLine label="آدرس" value={businessProfile?.address || ''} /></div>
        </div> : <div className="invoice-reference-party-content invoice-issuer-details mt-4 grid grid-cols-1 gap-x-6 gap-y-1 text-[12px] leading-7 sm:grid-cols-[.85fr_1.55fr]">
          <div className="order-2 sm:order-1">
            <div className="print-only print-block text-[10px] leading-6 text-slate-600">
              <div><b>شناسه ملی:</b> {businessProfile?.nationalId || '—'}</div>
              <div><b>کد اقتصادی:</b> {businessProfile?.economicCode || '—'}</div>
              <div><b>کدپستی:</b> {formatPostalCode(businessProfile?.postalCode) || '—'}</div>
            </div>
            <div className="screen-only grid gap-1">
              <MiniEdit placeholder="شناسه ملی فروشنده" value={businessProfile?.nationalId || ''} format="nationalId" />
              <MiniEdit placeholder="کد اقتصادی فروشنده" value={businessProfile?.economicCode || ''} format="economicCode" />
              <MiniEdit placeholder="کدپستی فروشنده" value={businessProfile?.postalCode || ''} format="postalCode" />
            </div>
          </div>
          <div className="order-1 sm:order-2">
            <InfoLine label="فروشنده" value={businessProfile?.businessName || ''} />
            <InfoLine label="تلفن" value={businessProfile?.phone || ''} valueDirection="rtl" />
            <InfoLine label="آدرس" value={businessProfile?.address || ''} />
          </div>
        </div>}
      </header>

      <div className="invoice-party-block invoice-customer-block mb-2 border-t-2 border-slate-700 pt-2">
        <div className="invoice-reference-party-title">{invoice.kind === 'sale' ? 'مشخصات خریدار' : 'مشخصات فروشنده'}</div>
        {isGreenBrandTemplate ? <div className="invoice-green-party-layout">
          <div className="invoice-green-buyer">
          <div className="invoice-green-customer-name"><span className="shrink-0 font-bold">{invoice.kind === 'sale' ? 'طرف حساب:' : 'فروشنده:'}</span><span className="screen-only min-w-[110px] flex-1"><PartyPicker value={invoice.customerId} onChange={chooseCustomer} kind={invoice.kind === 'sale' ? 'customer' : 'supplier'} manual disabled={!canEdit || isPartial} inputClassName="font-bold" /></span><span className="print-only font-bold">{invoice.customerName || '—'}</span>{!invoice.customerId && <input className="screen-editor invoice-inline-input font-bold" placeholder="نام طرف حساب" value={invoice.customerName} onChange={(e) => patch('customerName', e.target.value)} />}</div>
            <InfoLine label="تلفن" value={invoice.customerPhone} onChange={(v) => patch('customerPhone', v)} valueDirection="rtl" />
            <InfoLine label="آدرس" value={invoice.customerAddress} onChange={(v) => patch('customerAddress', v)} />
          </div>
          <div className="invoice-green-document-meta">
            <div><b>کد شخص:</b><span>{customer?.code || '—'}</span></div>
            <InfoLine label="شماره فاکتور" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="invoice-green-date"><span className="font-bold">تاریخ:</span><span className="screen-only"><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></span><span className="print-only">{formatPersianDate(invoice.date)}</span></div>
          </div>
        </div> : isStorefrontTemplate ? <div className="invoice-storefront-party-layout">
          <div className="invoice-storefront-buyer">
          <div className="invoice-storefront-customer-name"><span className="shrink-0 font-bold">{invoice.kind === 'sale' ? 'طرف حساب:' : 'فروشنده:'}</span><span className="screen-only min-w-[110px] flex-1"><PartyPicker value={invoice.customerId} onChange={chooseCustomer} kind={invoice.kind === 'sale' ? 'customer' : 'supplier'} manual disabled={!canEdit || isPartial} inputClassName="font-bold" /></span><span className="print-only font-bold">{invoice.customerName || '—'}</span>{!invoice.customerId && <input className="screen-editor invoice-inline-input font-bold" placeholder="نام طرف حساب" value={invoice.customerName} onChange={(e) => patch('customerName', e.target.value)} />}</div>
            <InfoLine label="تلفن" value={invoice.customerPhone} onChange={(v) => patch('customerPhone', v)} valueDirection="rtl" />
            <InfoLine label="آدرس" value={invoice.customerAddress} onChange={(v) => patch('customerAddress', v)} />
          </div>
          <div className="invoice-storefront-document-meta">
            <InfoLine label="شماره فاکتور" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="invoice-storefront-date"><span className="font-bold">تاریخ:</span><span className="screen-only"><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></span><span className="print-only">{formatPersianDate(invoice.date)}</span></div>
            <div><b>کد شخص:</b><span>{customer?.code || '—'}</span></div>
          </div>
        </div> : isOfficialTemplate ? <div className="invoice-official-party-content invoice-official-buyer-content">
          <div className="invoice-official-party-main">
            <div className="invoice-official-customer-name" data-print-empty={!hasText(invoice.customerName) ? 'true' : undefined}><span className="shrink-0 font-bold">{invoice.kind === 'sale' ? 'خریدار:' : 'فروشنده:'}</span><span className="screen-only min-w-[110px] flex-1"><PartyPicker value={invoice.customerId} onChange={chooseCustomer} kind={invoice.kind === 'sale' ? 'customer' : 'supplier'} manual disabled={!canEdit || isPartial} inputClassName="font-bold" /></span><span className="print-only font-bold">{invoice.customerName}</span>{!invoice.customerId && <input className="screen-editor invoice-inline-input font-bold" placeholder="نام طرف حساب" value={invoice.customerName} onChange={(e) => patch('customerName', e.target.value)} />}</div>
            <InfoLine label="تلفن" value={invoice.customerPhone} onChange={(v) => patch('customerPhone', v)} valueDirection="rtl" hideWhenEmptyForPrint />
            <InfoLine label="آدرس" value={invoice.customerAddress} onChange={(v) => patch('customerAddress', v)} hideWhenEmptyForPrint />
            <div className="invoice-official-party-codes">
              <InfoLine label="شناسه ملی" value={invoice.customerNationalId || ''} onChange={(v) => patch('customerNationalId', v)} format="nationalId" hideWhenEmptyForPrint />
              <InfoLine label="کد اقتصادی" value={invoice.customerEconomicCode || ''} onChange={(v) => patch('customerEconomicCode', v)} format="economicCode" hideWhenEmptyForPrint />
              <InfoLine label="کدپستی" value={invoice.customerPostalCode || ''} onChange={(v) => patch('customerPostalCode', v)} format="postalCode" hideWhenEmptyForPrint />
            </div>
          </div>
          <div className="invoice-official-buyer-meta">
            <div data-print-empty={!hasText(customer?.code) ? 'true' : undefined}><b>کد شخص:</b><span>{customer?.code}</span></div>
            <InfoLine label="شماره" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="invoice-official-date"><span className="font-bold">تاریخ:</span><span className="screen-only"><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></span><span className="print-only">{formatPersianDate(invoice.date)}</span></div>
          </div>
        </div> : templateId === 'violet-ledger' ? <div className="invoice-violet-party-fields invoice-violet-customer-fields">
          <div className="invoice-violet-fields-main">
            <div className="invoice-violet-customer-name"><span className="font-bold">{invoice.kind === 'sale' ? 'خریدار' : 'فروشنده'}:</span><span className="screen-only min-w-[110px] flex-1"><PartyPicker value={invoice.customerId} onChange={chooseCustomer} kind={invoice.kind === 'sale' ? 'customer' : 'supplier'} manual disabled={!canEdit || isPartial} inputClassName="font-bold" /></span><span className="print-only font-bold">{invoice.customerName || '—'}</span>{!invoice.customerId && <input className="screen-editor invoice-inline-input font-bold" placeholder="نام طرف حساب" value={invoice.customerName} onChange={(e) => patch('customerName', e.target.value)} />}</div>
            <InfoLine label="شماره تماس" value={invoice.customerPhone} onChange={(v) => patch('customerPhone', v)} valueDirection="rtl" />
            <InfoLine label="کد اقتصادی" value={invoice.customerEconomicCode || ''} onChange={(v) => patch('customerEconomicCode', v)} format="economicCode" />
          </div>
          <div className="invoice-violet-party-address"><InfoLine label="آدرس" value={invoice.customerAddress} onChange={(v) => patch('customerAddress', v)} /></div>
        </div> : <div className="invoice-reference-party-content invoice-customer-details grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-[1.35fr_.65fr]">
          <div className="space-y-1">
            <div className="flex items-center gap-2"><span className="shrink-0 font-bold">{templateId === 'blue-ledger' ? 'نام' : 'طرف حساب'}:</span>
              <div className="screen-only min-w-[210px] flex-1"><PartyPicker value={invoice.customerId} onChange={chooseCustomer} kind={invoice.kind === 'sale' ? 'customer' : 'supplier'} manual disabled={!canEdit || isPartial} inputClassName="font-bold" /></div><span className="print-only font-bold">{invoice.customerName || '—'}</span>
              {!invoice.customerId && <input className="screen-editor invoice-inline-input font-bold" placeholder="نام طرف حساب" value={invoice.customerName} onChange={(e) => patch('customerName', e.target.value)} />}
            </div>
            <InfoLine label="تلفن" value={invoice.customerPhone} onChange={(v) => patch('customerPhone', v)} valueDirection="rtl" />
            <InfoLine label="آدرس" value={invoice.customerAddress} onChange={(v) => patch('customerAddress', v)} />
            {(invoice.customerNationalId || invoice.customerEconomicCode || invoice.customerPostalCode) && <div className="print-block text-[10px] text-slate-500">شناسه ملی: {invoice.customerNationalId || '—'} &nbsp; کد اقتصادی: {invoice.customerEconomicCode || '—'} &nbsp; کدپستی: {formatPostalCode(invoice.customerPostalCode) || '—'}</div>}
            <div className="screen-only grid grid-cols-3 gap-1 pt-1">
              <MiniEdit placeholder="شناسه ملی" value={invoice.customerNationalId || ''} onChange={(v) => patch('customerNationalId', v)} format="nationalId" />
              <MiniEdit placeholder="کد اقتصادی" value={invoice.customerEconomicCode || ''} onChange={(v) => patch('customerEconomicCode', v)} format="economicCode" />
              <MiniEdit placeholder="کدپستی" value={invoice.customerPostalCode || ''} onChange={(v) => patch('customerPostalCode', v)} format="postalCode" />
            </div>
          </div>
          <div className="invoice-customer-document-meta space-y-1 sm:text-left">
            <InfoLine label="شماره" value={invoice.number} onChange={(v) => patch('number', v)} readOnly={!isDraft} />
            <div className="screen-only flex items-center gap-2 sm:justify-end"><span className="font-bold">تاریخ:</span><JalaliDatePicker value={invoice.date} onChange={(value) => patch('date', value)} disabled={isVoid} /></div>
            <div className="print-only print-block"><b>تاریخ:</b> {formatPersianDate(invoice.date)}</div>
            <div className="flex gap-1 text-[10px] text-slate-500 sm:justify-end"><span>{customer?.code ? `کد شخص: ${customer.code}` : ''}</span></div>
          </div>
        </div>}
      </div>
      </div>

      {isOfficialTemplate && <div className="invoice-official-table-title">مشخصات کالا و خدمات مورد معامله</div>}
      {isStorefrontTemplate && <div className="invoice-table-scroll mt-2"><DataTable className="invoice-grid-table invoice-storefront-grid">
        <colgroup><col style={{ width: '42%' }} /><col style={{ width: '12%' }} /><col style={{ width: '12%' }} /><col style={{ width: '17%' }} /><col style={{ width: '17%' }} /></colgroup>
        <thead><tr><th>شرح کالا</th><th>مقدار</th><th>واحد</th><th>قیمت واحد</th><th>مبلغ کل</th></tr></thead>
        <tbody>{invoice.items.map((item) => <tr key={item.id}>
          <td>
            <div className="screen-only"><DocumentProductPicker invoiceId={invoice.id} value={item.productId || ''} products={products} onChange={(value) => chooseProduct(item.id, value)} placeholder="انتخاب کالا / خدمت..." searchPlaceholder="جستجوی نام یا کد..." inputClassName="h-8 border-transparent bg-transparent font-bold hover:border-sky-200" /></div>
            <span className="print-only desc">{item.description || '—'}</span>
            {!item.productId && <input className="screen-editor invoice-inline-input desc" placeholder="شرح کالا یا خدمت" value={item.description} onChange={(e) => patchItem(item.id, { description: e.target.value })} />}
            <textarea className="screen-editor invoice-inline-textarea detail" placeholder="توضیحات ردیف..." value={item.details || ''} onChange={(e) => patchItem(item.id, { details: e.target.value })} />
            {!!item.details && <div className="print-only print-block detail">{item.details}</div>}
            <div className="screen-only invoice-storefront-line-discount"><span>تخفیف ردیف:</span><NumberEdit value={Number(item.discount || 0)} onChange={(v) => patchItem(item.id, { discount: Math.min(invoiceLineGross(item), v) })} formatted /></div>
            <button aria-label="حذف ردیف" className="screen-only invoice-storefront-remove-row rounded-lg p-1 text-rose-500 hover:bg-rose-50" onClick={() => patch('items', invoice.items.filter((x) => x.id !== item.id))}><Trash2 className="h-4 w-4" /></button>
          </td>
          <td><NumberEdit value={item.qty} onChange={(v) => patchItem(item.id, { qty: v })} /></td>
          <td><EditableText value={item.unit} onChange={(v) => patchItem(item.id, { unit: v })} className="text-center" /></td>
          <td><NumberEdit value={item.unitPrice} onChange={(v) => patchItem(item.id, { unitPrice: v })} formatted /></td>
          <td className="text-left font-bold" dir="ltr">{money(invoiceLineGross(item))}</td>
        </tr>)}</tbody>
      </DataTable></div>}
      {!isStorefrontTemplate && <div className="invoice-table-scroll mt-2"><DataTable className={'invoice-grid-table' + (isGreenBrandTemplate ? ' invoice-green-grid' : '')}>
        <colgroup><col style={{ width: '6%' }} /><col style={{ width: '30%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '14%' }} /><col style={{ width: '13%' }} /><col style={{ width: '15%' }} /><col className="screen-only" style={{ width: '4%' }} /></colgroup>
        <thead><tr>
          <th>{templateId === 'blue-ledger' ? 'R' : 'ردیف'}</th>
          <th>{templateId === 'violet-ledger' ? <><span>شرح کالا</span><small>description</small></> : templateId === 'blue-ledger' ? 'نام کالا' : 'شرح کالا / خدمت'}</th>
          <th>{templateId === 'violet-ledger' ? <><span>تعداد</span><small>QTY</small></> : 'تعداد'}</th>
          <th>واحد</th>
          <th>{templateId === 'violet-ledger' ? <><span>فی ({settings.currency})</span><small>unit price</small></> : 'قیمت واحد'}</th>
          <th>{templateId === 'violet-ledger' ? <><span>تخفیف</span><small>Discount</small></> : 'تخفیف'}</th>
          <th>{templateId === 'violet-ledger' ? <><span>مبلغ کل ({settings.currency})</span><small>final price</small></> : templateId === 'blue-ledger' ? 'قیمت کل' : isOfficialTemplate ? 'مبلغ کل' : 'مبلغ خالص'}</th>
          <th className="screen-only !w-8"></th>
        </tr></thead>
        <tbody>{invoice.items.map((item, index) => <tr key={item.id}>
          <td className="text-center font-bold">{index + 1}</td>
          <td>
            <div className="screen-only"><DocumentProductPicker invoiceId={invoice.id} value={item.productId || ''} products={products} onChange={(value) => chooseProduct(item.id, value)} placeholder="انتخاب کالا / خدمت..." searchPlaceholder="جستجوی نام یا کد..." inputClassName="h-8 border-transparent bg-transparent font-bold hover:border-sky-200" /></div>
            <span className="print-only desc">{item.description || (isOfficialTemplate ? '' : '—')}</span>
            {!item.productId && <input className="screen-editor invoice-inline-input desc" placeholder="شرح کالا یا خدمت" value={item.description} onChange={(e) => patchItem(item.id, { description: e.target.value })} />}
            <textarea className="screen-editor invoice-inline-textarea detail" placeholder="توضیحات ردیف..." value={item.details || ''} onChange={(e) => patchItem(item.id, { details: e.target.value })} />
            {!!item.details && <div className="print-only print-block detail">{item.details}</div>}
          </td>
          <td><NumberEdit value={item.qty} onChange={(v) => patchItem(item.id, { qty: v })} />{templateId === 'blue-ledger' && <span className="print-only invoice-reference-unit"> {item.unit}</span>}</td>
          <td><EditableText value={item.unit} onChange={(v) => patchItem(item.id, { unit: v })} className="text-center" /></td>
          <td><NumberEdit value={item.unitPrice} onChange={(v) => patchItem(item.id, { unitPrice: v })} formatted /></td>
          <td>{templateId === 'violet-ledger'
            ? <><span className="screen-only"><NumberEdit value={Number(item.discount || 0)} onChange={(v) => patchItem(item.id, { discount: Math.min(invoiceLineGross(item), v) })} formatted /></span><span className="print-only">{item.discountPercent ? `${money(item.discountPercent)}%` : invoiceLineDiscount(item) > 0 ? money(invoiceLineDiscount(item)) : '—'}</span></>
            : <><NumberEdit value={Number(item.discount || 0)} onChange={(v) => patchItem(item.id, { discount: Math.min(invoiceLineGross(item), v) })} formatted />{!!item.discountPercent && <div className="print-only text-[9px] text-slate-400">{item.discountPercent}%</div>}</>}
          </td>
          <td className="text-left font-bold" dir="ltr">
            {templateId === 'violet-ledger' ? <InvoiceAmount value={invoiceLineNet(item)} /> : <span>{money(invoiceLineNet(item))}</span>}
            {invoiceLineDiscount(item) > 0 && <div className="print-only text-[9px] font-normal text-slate-400">ناخالص {money(invoiceLineGross(item))}</div>}
          </td>
          <td className="screen-only"><button aria-label="حذف ردیف" className="rounded-lg p-1 text-rose-500 hover:bg-rose-50" onClick={() => patch('items', invoice.items.filter((x) => x.id !== item.id))}><Trash2 className="h-4 w-4" /></button></td>
        </tr>)}
        {templateId === 'violet-ledger' && Array.from({ length: Math.max(0, (paperSize === 'A5' ? 7 : 13) - invoice.items.length) }, (_, index) => <tr className="invoice-violet-blank-row" key={`blank-${index}`}>
          <td className="text-center">{invoice.items.length + index + 1}</td><td></td><td></td><td></td><td></td><td></td><td><InvoiceAmount value={0} empty /></td><td className="screen-only"></td>
        </tr>)}
        </tbody>
      </DataTable></div>}
      <div className="screen-only mt-2"><Button variant="outline" size="sm" onClick={addRow} title="Ctrl/Cmd + Enter"><Plus className="h-4 w-4" /> افزودن ردیف <kbd className="mr-1 hidden rounded bg-slate-100 px-1 text-[9px] text-slate-500 sm:inline">Ctrl↵</kbd></Button></div>

      <div className={'invoice-summary-block mt-4 grid grid-cols-1 gap-6 border-t border-blue-200 pt-3' + (templateId === 'blue-ledger' ? ' invoice-reference-summary' : isOfficialTemplate ? ' invoice-official-summary' : isStorefrontTemplate ? ' invoice-storefront-summary' : isGreenBrandTemplate ? ' invoice-green-summary' : ' sm:grid-cols-2')}>
        {templateId === 'blue-ledger' ? <div className="invoice-reference-totals">
          <div className="invoice-reference-total-row"><span>جمع کل قبل از مالیات:</span><span dir="ltr">{money(total - invoice.tax)} {settings.currency}</span></div>
          <div className="invoice-reference-total-row" data-zero-adjustment={Number(invoice.tax ?? 0) === 0 || undefined}><span>مالیات / عوارض:</span><NumberEdit value={invoice.tax} onChange={(v) => patch('tax', v)} formatted /></div>
          <div className="invoice-reference-grand-total invoice-type-total"><strong>جمع کل</strong><strong dir="ltr">{money(total)} {settings.currency}</strong></div>
        </div> : isGreenBrandTemplate ? <div className="invoice-green-totals">
          <div className="invoice-green-total-row invoice-green-total-highlight invoice-type-total"><b>مبلغ فاکتور:</b><strong dir="ltr">{money(total)} {settings.currency}</strong></div>
          <div className="invoice-green-total-row"><span>مبلغ پرداختی:</span><strong dir="ltr">{money(settledAmount)} {settings.currency}</strong></div>
          <div className="invoice-green-total-row"><span>مانده از قبل:</span><strong dir="ltr">{money(Math.abs(previousCustomerBalance))} {settings.currency} <small>({previousCustomerBalance < 0 ? 'بستانکار' : 'بدهکار'})</small></strong></div>
          <div className="invoice-green-total-row invoice-green-total-highlight invoice-type-total"><b>مانده تا این تاریخ:</b><strong dir="ltr">{money(Math.abs(greenBalanceToDate))} {settings.currency} <small>{greenBalanceToDate < 0 ? 'بستانکار' : 'بدهکار'}</small></strong></div>
        </div> : isOfficialTemplate ? <div className="invoice-official-total invoice-type-total"><b>مبلغ فاکتور:</b><strong dir="ltr">{money(total)} {settings.currency}</strong></div> : isStorefrontTemplate ? <div className="invoice-storefront-totals">
          <AmountLine label="جمع" value={grossSubtotal} fixed />
          {lineDiscountTotal > 0 && <AmountLine label="تخفیف کالاها" value={lineDiscountTotal} fixed />}
          <AmountLine label="تخفیفات" value={invoice.discount} onChange={(v) => patch('discount', v)} />
          <AmountLine label="هزینه پست" value={invoice.shipping} onChange={(v) => patch('shipping', v)} />
          <AmountLine label="مالیات بر ارزش افزوده" value={invoice.tax} onChange={(v) => patch('tax', v)} />
          <div className="invoice-storefront-grand-total invoice-type-total"><b>مبلغ فاکتور:</b><strong dir="ltr">{money(total)} {settings.currency}</strong></div>
        </div> : <>
          <div className="order-2 text-[12px] sm:order-1">
            {isPartial
              ? <div className="min-h-12 whitespace-pre-wrap leading-6">{invoice.notes || '—'}</div>
              : <EditableArea value={invoice.notes} onChange={(v) => patch('notes', v)} placeholder="توضیحات فاکتور..." />}
          </div>
          <div className="order-1 space-y-1 text-[12px] sm:order-2">
            {showLineSubtotals && <AmountLine label="جمع ناخالص ردیف‌ها" value={grossSubtotal} fixed />}
            {lineDiscountTotal > 0 && <AmountLine label="تخفیف ردیف‌ها" value={lineDiscountTotal} fixed />}
            {showLineSubtotals && <AmountLine label="جمع خالص ردیف‌ها" value={subtotal} fixed />}
            <AmountLine label="تخفیف کل فاکتور" value={invoice.discount} onChange={(v) => patch('discount', v)} />
            <AmountLine label="مالیات / عوارض" value={invoice.tax} onChange={(v) => patch('tax', v)} />
            <AmountLine label="هزینه حمل" value={invoice.shipping} onChange={(v) => patch('shipping', v)} />
            <div className="invoice-type-total mt-2 flex items-center justify-between border-t border-sky-200 pt-3 text-sky-700"><span className="text-[14px] font-black">مبلغ فاکتور:</span><span className="text-[16px] font-black" dir="ltr">{money(total)} <small className="text-[11px]">{settings.currency}</small></span></div>
          </div>
        </>}
      </div>

      {isGreenBrandTemplate && !!invoice.notes && <div className="invoice-green-notes"><b>توضیحات:</b><span className="whitespace-pre-wrap">{invoice.notes}</span></div>}

      {isOfficialTemplate && <div className="invoice-official-notes" data-print-empty={!hasText(invoice.notes) ? 'true' : undefined}>
        <div className="invoice-official-notes-heading">توضیحات:</div>
        {isPartial
          ? <div className="invoice-official-notes-value whitespace-pre-wrap">{invoice.notes}</div>
          : <EditableArea value={invoice.notes} onChange={(v) => patch('notes', v)} placeholder="توضیحات فاکتور..." />}
      </div>}

      {isStorefrontTemplate && (canEdit || invoice.notes) && <div className="invoice-storefront-notes">
        <b>توضیحات:</b>
        {isPartial
          ? <div className="invoice-storefront-notes-value whitespace-pre-wrap">{invoice.notes || '—'}</div>
          : <EditableArea value={invoice.notes} onChange={(v) => patch('notes', v)} placeholder="توضیحات فاکتور..." />}
      </div>}

      {templateId === 'violet-ledger' && <div className="invoice-violet-footer">
        <div className="invoice-violet-summary">
          <div className="invoice-violet-summary-row invoice-type-total"><b>قیمت کل</b><InvoiceAmount value={total} /></div>
          <div className="invoice-violet-summary-row invoice-type-total"><b>بیعانه</b><InvoiceAmount value={settledAmount} /></div>
          <div className="invoice-violet-summary-row invoice-type-total"><b>مانده</b><InvoiceAmount value={existing ? outstanding : total} /></div>
          <div className="invoice-violet-signature">مهر و امضاء فروشنده</div>
          <div className="invoice-violet-signature">مهر و امضاء خریدار</div>
        </div>
        <div className="invoice-violet-notes">
          <div className="invoice-violet-amount-words"><b>کل مبلغ به حروف:</b><span>{numberToPersianWords(total)} {settings.currency}</span></div>
          <div className="invoice-violet-notes-heading">توضیحات:</div>
          {isPartial
            ? <div className="invoice-violet-notes-value whitespace-pre-wrap">{invoice.notes || '—'}</div>
            : <EditableArea value={invoice.notes} onChange={(v) => patch('notes', v)} placeholder="توضیحات فاکتور..." />}
        </div>
      </div>}
      {templateId === 'violet-ledger' && <div className="invoice-violet-edge invoice-violet-edge-bottom" aria-hidden="true" />}

      {templateId === 'blue-ledger' && <div className="invoice-reference-notes">
        <div className="invoice-reference-notes-heading">نحوه پرداخت و سایر توضیحات:</div>
        {isPartial
          ? <div className="invoice-reference-notes-body whitespace-pre-wrap">{invoice.notes || '—'}</div>
          : <EditableArea value={invoice.notes} onChange={(v) => patch('notes', v)} placeholder="نحوه پرداخت و توضیحات فاکتور..." />}
      </div>}

      <div className={'invoice-payment-block mt-8 grid grid-cols-2 gap-8 text-[12px]' + (isStorefrontTemplate ? ' invoice-storefront-footer' : isGreenBrandTemplate ? ' invoice-green-footer' : '')}>
        <div className="leading-7" data-print-empty={isOfficialTemplate && !hasText(businessProfile?.cardNumber) && !hasText(businessProfile?.iban) && !hasText(businessProfile?.ownerName) ? 'true' : undefined}>
          <div className="font-bold">اطلاعات پرداخت:</div>
          <CardNumberLine value={businessProfile?.cardNumber || ''} hideWhenEmptyForPrint={isOfficialTemplate} />
          <InfoLine label="شبا" value={businessProfile?.iban || ''} format="iban" hideWhenEmptyForPrint={isOfficialTemplate} />
          <InfoLine label="به نام" value={businessProfile?.ownerName || ''} hideWhenEmptyForPrint={isOfficialTemplate} />
        </div>
        <div className="text-slate-500">{isStorefrontTemplate || isGreenBrandTemplate ? <>
          <textarea className="screen-editor invoice-inline-textarea" value={businessProfile?.footer || ''} readOnly placeholder="اجناس دریافتی را با فاکتور کنترل کنید. در قسمت تنظیمات فاکتور قابل تغییر" />
          <div className="print-only print-block whitespace-pre-wrap leading-6">{businessProfile?.footer || 'اجناس دریافتی را با فاکتور کنترل کنید. در قسمت تنظیمات فاکتور قابل تغییر'}</div>
        </> : <EditableArea value={businessProfile?.footer || ''} placeholder="پاورقی فاکتور..." />}</div>
      </div>

      <div className="invoice-signatures mt-16 grid grid-cols-2 text-center text-[12px]">
        <div className="flex min-h-24 flex-col items-center justify-end">
          {businessProfile?.signatureImage && businessProfile.showSignature !== false
            ? <img src={businessProfile.signatureImage} alt="امضای فروشنده" className="mb-2 max-h-16 max-w-40 object-contain" />
            : <div className="mb-12" />}
          <div className="mx-auto mb-2 h-px w-24 border-t border-dashed border-slate-300"></div>امضاء فروشنده
        </div>
        <div className="flex min-h-24 flex-col items-center justify-end"><div className="mb-12" /><div className="mx-auto mb-2 h-px w-24 border-t border-dashed border-slate-300"></div>امضاء خریدار</div>
      </div>
      </fieldset>
    </div>

    {isPartial && mode === 'edit' && <Panel padding="sm" className="invoice-editor-followup screen-only">
      <label className="grid gap-2 text-sm font-bold text-slate-700">ویرایش مجاز: توضیحات فاکتور
        <textarea className="min-h-24 rounded-xl border border-slate-200 bg-white p-3 text-sm font-normal" value={invoice.notes} onChange={(event) => patch('notes', event.target.value)} placeholder="توضیحات فاکتور..." />
      </label>
    </Panel>}

    <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
      <DialogContent className="screen-only w-[min(36rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle className="text-lg font-black">تاریخچه سند</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">فاکتور {invoice.number || 'جدید'} · رویدادهای ثبت و تغییر سند، از جدید به قدیم</DialogDescription>
        </DialogHeader>
        {invoice.auditTrail?.length ? <ol className="grid gap-3">
          {[...invoice.auditTrail].reverse().map((entry) => <li key={entry.id} className="grid gap-1 rounded-xl border border-slate-100 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold">{auditActionLabel(entry.action)}</span><Badge>{entry.action === 'template_changed' || entry.action === 'paper_size_changed' ? 'تغییر ظاهری' : `نسخه ${entry.revision}`}</Badge></div>
            <time className="text-xs text-slate-500" dateTime={entry.at}>{new Date(entry.at).toLocaleString('fa-IR')}</time>
            {entry.note && <p className="whitespace-pre-wrap text-slate-600">{entry.note}</p>}
          </li>)}
        </ol> : <p className="py-6 text-center text-sm text-slate-500">هنوز رویدادی برای این سند ثبت نشده است.</p>}
      </DialogContent>
    </Dialog>
    <InvoicePaymentDialog invoiceId={existing?.id} documentNumber={paymentAction?.documentNumber} open={!!paymentAction} onOpenChange={(open) => { if (!open) setPaymentAction(null); }} />
  </div>;
  return previewOpen ? createPortal(editor, document.body) : editor;
}

type IdentifierFormat = Exclude<TextInputFormat, 'card'>;

function formatIdentifierForPrint(value: string, format?: IdentifierFormat) {
  if (!value) return '—';
  if (format === 'postalCode') return formatPostalCode(value);
  if (format === 'iban') return formatIranIban(value);
  return value;
}

function hasText(value: string | null | undefined) {
  return Boolean(value?.trim());
}

function EditableText({ value, onChange, className = '', readOnly = false, valueDirection, format }: { value: string; onChange?: (v: string) => void; className?: string; readOnly?: boolean; valueDirection?: 'rtl'; format?: IdentifierFormat }) {
  return <>{format
    ? <FormattedInput format={format} dir="ltr" readOnly={readOnly || !onChange} unstyled className={`screen-editor invoice-inline-input ${className}`} value={value} onValueChange={(next) => onChange?.(next)} />
    : <input dir={valueDirection} readOnly={readOnly || !onChange} className={`screen-editor invoice-inline-input ${className}`} value={value} onChange={(e) => onChange?.(e.target.value)} />}
    <span className={`print-only ${className}`} dir={format ? 'ltr' : valueDirection}>{formatIdentifierForPrint(value, format)}</span></>;
}
function EditableArea({ value, onChange, placeholder }: { value: string; onChange?: (v: string) => void; placeholder?: string }) {
  return <><textarea readOnly={!onChange} className="screen-editor invoice-inline-textarea" value={value} placeholder={placeholder} onChange={(e) => onChange?.(e.target.value)} /><div className="print-only print-block whitespace-pre-wrap leading-6">{value}</div></>;
}
function MiniEdit({ value, onChange, placeholder, format }: { value: string; onChange?: (v: string) => void; placeholder: string; format?: IdentifierFormat }) {
  return format
    ? <FormattedInput readOnly={!onChange} format={format} dir="ltr" unstyled className="invoice-inline-input !border-slate-200 text-[10px]" value={value} onValueChange={(next) => onChange?.(next)} placeholder={placeholder} />
    : <input readOnly={!onChange} className="invoice-inline-input !border-slate-200 text-[10px]" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder={placeholder} />;
}

function InfoLine({ label, value, onChange, readOnly = false, valueDirection, format, hideWhenEmptyForPrint = false }: { label: string; value: string; onChange?: (v: string) => void; readOnly?: boolean; valueDirection?: 'rtl'; format?: IdentifierFormat; hideWhenEmptyForPrint?: boolean }) {
  return <div className="invoice-info-line flex min-h-7 items-center gap-1" data-print-empty={hideWhenEmptyForPrint && !hasText(value) ? 'true' : undefined}>
    <span className="invoice-info-line-label shrink-0 font-bold">{label}:</span>
    <EditableText value={value} onChange={onChange} readOnly={readOnly || !onChange} valueDirection={valueDirection} format={format} />
  </div>;
}
function CardNumberLine({ value, onChange, hideWhenEmptyForPrint = false }: { value: string; onChange?: (value: string) => void; hideWhenEmptyForPrint?: boolean }) {
  return <div className="invoice-info-line flex min-h-7 items-center gap-1" data-print-empty={hideWhenEmptyForPrint && !hasText(value) ? 'true' : undefined}>
    <span className="shrink-0 font-bold">شماره کارت:</span>
    <FormattedInput readOnly={!onChange} format="card" value={value} onValueChange={(next) => onChange?.(next)} unstyled className="screen-editor invoice-inline-input" />
    <span className="print-only" dir="ltr">{formatCardNumber(value) || '—'}</span>
  </div>;
}
function AmountLine({ label, value, onChange, fixed }: { label: string; value: number; onChange?: (v: number) => void; fixed?: boolean }) {
  return <div className="flex min-h-8 items-center justify-between gap-4" data-zero-adjustment={(!fixed && Number(value ?? 0) === 0) || undefined}>
    <span className="font-bold text-slate-600">{label}</span>
    {fixed ? <span className="font-bold" dir="ltr">{money(value)}</span> : <div className="w-36"><NumberEdit value={value} onChange={onChange!} formatted /></div>}
  </div>;
}
function invoiceEditableSignature(invoice: Invoice) {
  return JSON.stringify({
    number: invoice.number,
    businessProfileId: invoice.businessProfileId,
    date: invoice.date,
    customerId: invoice.customerId,
    customerName: invoice.customerName,
    customerPhone: invoice.customerPhone,
    customerAddress: invoice.customerAddress,
    customerNationalId: invoice.customerNationalId || '',
    customerEconomicCode: invoice.customerEconomicCode || '',
    customerPostalCode: invoice.customerPostalCode || '',
    items: invoice.items,
    projectId: invoice.projectId || '',
    discount: invoice.discount,
    tax: invoice.tax,
    shipping: invoice.shipping,
    notes: invoice.notes,
    dueDate: invoice.dueDate || '',
    installments: invoice.installments || [],
  });
}

function draftSignature(invoice: Invoice) {
  return JSON.stringify([invoiceEditableSignature(invoice), invoice.templateId, invoice.paperSize]);
}

function auditActionLabel(action: string) {
  const labels: Record<string, string> = {
    created: 'ایجاد پیش‌نویس',
    draft_saved: 'ذخیره پیش‌نویس',
    finalized: 'ثبت نهایی',
    revised: 'ویرایش سند قطعی',
    voided: 'ابطال سند',
    template_changed: 'تغییر قالب چاپ',
    paper_size_changed: 'تغییر اندازه کاغذ',
  };
  return labels[action] || action;
}

function InvoicePaperSizeSelect({ value, onChange, disabled }: { value: InvoicePaperSize; onChange: (paperSize: InvoicePaperSize) => void; disabled?: boolean }) {
  return <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
    <span>کاغذ</span>
    <select className="h-9 min-w-[145px] rounded-xl border border-slate-200 bg-white px-2 text-sm" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as InvoicePaperSize)} aria-label="اندازه کاغذ این فاکتور">
      {INVOICE_PAPER_SIZES.map((paper) => <option key={paper.id} value={paper.id}>{paper.label}</option>)}
    </select>
  </label>;
}
